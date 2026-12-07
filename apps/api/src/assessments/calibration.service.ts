import { Inject, Injectable } from '@nestjs/common';
import { hasPermission } from '@audit/authorization';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, forbidden, notFound, unprocessable } from '../common/errors';
import { SettingsService } from '../common/settings.service';
import { RuleSetService } from '../config/rule-set.service';
import { CyclesService } from '../cycles/cycles.service';
import { DbService } from '../db/db.service';
import { calculateResidual, valuesOf } from '../domain/scoring';
import { AssessmentsService } from './assessments.service';

@Injectable()
export class CalibrationService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(CyclesService) private readonly cycles: CyclesService,
    @Inject(RuleSetService) private readonly ruleSets: RuleSetService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AssessmentsService) private readonly assessments: AssessmentsService,
  ) {}

  async createSession(user: AuthUser, i: { cycleId: string; name: string; scheduledAt?: string }) {
    await this.cycles.assertOpen(i.cycleId);
    return this.db.tx(async () => {
      const s = await this.db.one(
        'INSERT INTO calibration_sessions (cycle_id, name, scheduled_at, facilitator_id) VALUES ($1,$2,$3,$4) RETURNING *',
        [i.cycleId, i.name, i.scheduledAt ?? null, user.id],
      );
      await this.audit.record({
        action: 'CALIBRATION_SESSION_CREATED',
        entityType: 'calibration_session',
        entityId: s.id,
        after: s,
      });
      return s;
    });
  }

  listSessions(cycleId?: string) {
    return this.db.query(
      `SELECT s.*, u.display_name AS facilitator_name, (SELECT count(*)::int FROM calibration_changes c WHERE c.session_id=s.id) AS changes, (SELECT count(*)::int FROM calibration_changes c WHERE c.session_id=s.id AND c.status='PROPOSED') AS open_changes
         FROM calibration_sessions s JOIN users u ON u.id=s.facilitator_id WHERE ($1::uuid IS NULL OR s.cycle_id=$1) ORDER BY s.created_at DESC LIMIT 100`,
      [cycleId ?? null],
    );
  }

  async getSession(user: AuthUser, id: string) {
    const s = await this.db.maybeOne(
      'SELECT s.*, u.display_name AS facilitator_name FROM calibration_sessions s JOIN users u ON u.id=s.facilitator_id WHERE s.id=$1',
      [id],
    );
    if (!s) throw notFound('Calibration session');
    const params: unknown[] = [];
    const vis = this.access.entityVisibilitySql(user, params);
    params.push(s.cycle_id);
    const rows = await this.db.query(
      `SELECT a.id, a.status, a.version, a.revision, e.code AS entity_code, ev.name AS entity_name, ev.classification, a.assessor_id, au.display_name AS assessor_name,
              a.count_high, a.count_moderate_high, a.count_moderate, a.count_low, a.applicable_count, a.composite_score::text AS composite_score, a.calculated_composite_code, a.final_composite_code
         FROM risk_assessments a JOIN auditable_entities e ON e.id=a.entity_id JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no JOIN users au ON au.id=a.assessor_id
        WHERE a.cycle_id=$${params.length} AND a.status IN ('SUBMITTED','IN_REVIEW','CALIBRATED','PENDING_APPROVAL') AND ${vis} ORDER BY ev.name`,
      params,
    );
    const changes = await this.db.query(
      `SELECT c.*, u.display_name AS proposed_by_name, d.display_name AS decided_by_name, cv.name AS category_name
         FROM calibration_changes c JOIN users u ON u.id=c.proposed_by LEFT JOIN users d ON d.id=c.decided_by
         JOIN risk_assessment_items i ON i.id=c.item_id JOIN risk_category_versions cv ON cv.id=i.category_version_id
        WHERE c.session_id=$1 AND c.assessment_id = ANY($2::uuid[]) ORDER BY c.proposed_at`,
      [id, rows.map((r) => r.id)],
    );
    return { ...s, assessments: rows, changes };
  }

  async propose(
    user: AuthUser,
    sessionId: string,
    i: {
      assessmentId: string;
      itemId: string;
      field: 'inherent' | 'control' | 'applicable';
      proposedValue: string;
      rationale: string;
    },
  ) {
    const a0 = await this.access.assertAssessmentVisible(user, i.assessmentId);
    return this.db.tx(async () => {
      const s = await this.db.maybeOne('SELECT * FROM calibration_sessions WHERE id=$1', [sessionId]);
      if (!s) throw notFound('Calibration session');
      if (s.status !== 'OPEN') throw new AppError(409, 'SESSION_CLOSED', 'Calibration session is closed');
      if (a0.cycle_id !== s.cycle_id)
        throw unprocessable('WRONG_CYCLE', 'The assessment belongs to a different cycle');
      if (a0.status !== 'IN_REVIEW')
        throw new AppError(
          409,
          'NOT_CALIBRATABLE',
          'Changes can only be proposed for assessments that are In Review',
        );
      const item = await this.db.maybeOne(
        'SELECT * FROM risk_assessment_items WHERE id=$1 AND assessment_id=$2',
        [i.itemId, i.assessmentId],
      );
      if (!item) throw notFound('Assessment item');
      const cfg = await this.ruleSets.load(a0.scoring_rule_set_id);
      if (i.field === 'applicable' && !['true', 'false'].includes(i.proposedValue))
        throw unprocessable('INVALID_VALUE', 'applicable must be "true" or "false"');
      if (i.field === 'inherent' && !valuesOf(cfg, 'INHERENT').some((v) => v.code === i.proposedValue))
        throw unprocessable('INVALID_RATING', 'Unknown inherent rating');
      if (i.field === 'control' && !valuesOf(cfg, 'CONTROL').some((v) => v.code === i.proposedValue))
        throw unprocessable('INVALID_RATING', 'Unknown control rating');
      const old =
        i.field === 'applicable'
          ? String(item.applicable)
          : i.field === 'inherent'
            ? item.inherent_code
            : item.control_code;
      const c = await this.db.one(
        `INSERT INTO calibration_changes (session_id, assessment_id, item_id, field, old_value, proposed_value, rationale, proposed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [sessionId, i.assessmentId, i.itemId, i.field, old, i.proposedValue, i.rationale, user.id],
      );
      await this.audit.record({
        action: 'CALIBRATION_CHANGE_PROPOSED',
        entityType: 'calibration_change',
        entityId: c.id,
        reason: i.rationale,
        after: { field: i.field, from: old, to: i.proposedValue, assessmentId: i.assessmentId },
      });
      return c;
    });
  }

  async decide(user: AuthUser, changeId: string, d: { decision: 'ACCEPT' | 'REJECT'; comment?: string }) {
    return this.db.tx(async () => {
      const c = await this.db.maybeOne('SELECT * FROM calibration_changes WHERE id=$1 FOR UPDATE', [
        changeId,
      ]);
      if (!c) throw notFound('Calibration change');
      const a = await this.access.assertAssessmentVisible(user, c.assessment_id);
      if (c.status !== 'PROPOSED')
        throw new AppError(409, 'ALREADY_DECIDED', `Change is already ${c.status}`);
      const policy = await this.settings.get('sod.policy');
      if (policy.enabled && a.assessor_id === user.id)
        throw new AppError(
          403,
          'SOD_VIOLATION',
          'Segregation of duties: the assessor cannot decide calibration changes on their own assessment',
        );
      if (!hasPermission(user, 'assessment.calibrate')) throw forbidden();
      if (d.decision === 'ACCEPT') {
        await this.cycles.assertOpen(a.cycle_id);
        const locked = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [
          c.assessment_id,
        ]);
        if (locked.status !== 'IN_REVIEW')
          throw new AppError(409, 'NOT_CALIBRATABLE', 'The assessment is no longer In Review');
        const item = await this.db.one('SELECT * FROM risk_assessment_items WHERE id=$1 FOR UPDATE', [
          c.item_id,
        ]);
        const cfg = await this.ruleSets.load(locked.scoring_rule_set_id);
        const n = { applicable: item.applicable, inherent: item.inherent_code, control: item.control_code };
        if (c.field === 'applicable') {
          n.applicable = c.proposed_value === 'true';
          const naI = valuesOf(cfg, 'INHERENT').find((v) => v.isNotApplicable)!.code,
            naC = valuesOf(cfg, 'CONTROL').find((v) => v.isNotApplicable)!.code;
          if (!n.applicable) {
            n.inherent = naI;
            n.control = naC;
          } else {
            n.inherent = null;
            n.control = null;
          }
        } else if (c.field === 'inherent') n.inherent = c.proposed_value;
        else n.control = c.proposed_value;
        const residual = calculateResidual(cfg, n.inherent, n.control);
        await this.db.query(
          'UPDATE risk_assessment_items SET applicable=$2, inherent_code=$3, control_code=$4, calculated_residual_code=$5, version=version+1, updated_by=$6, updated_at=now() WHERE id=$1',
          [c.item_id, n.applicable, n.inherent, n.control, residual, user.id],
        );
        await this.db.query('UPDATE risk_assessments SET version=version+1, updated_at=now() WHERE id=$1', [
          c.assessment_id,
        ]);
        await this.assessments.recompute(c.assessment_id, cfg);
      }
      const upd = await this.db.one(
        `UPDATE calibration_changes SET status=$2, decided_by=$3, decided_at=now(), decision_comment=$4 WHERE id=$1 RETURNING *`,
        [changeId, d.decision === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED', user.id, d.comment ?? null],
      );
      await this.audit.record({
        action: d.decision === 'ACCEPT' ? 'CALIBRATION_CHANGE_ACCEPTED' : 'CALIBRATION_CHANGE_REJECTED',
        entityType: 'calibration_change',
        entityId: changeId,
        reason: d.comment ?? c.rationale,
        before: { [c.field]: c.old_value },
        after: { [c.field]: d.decision === 'ACCEPT' ? c.proposed_value : c.old_value },
        metadata: { assessmentId: c.assessment_id, itemId: c.item_id },
      });
      return upd;
    });
  }

  async close(user: AuthUser, id: string) {
    return this.db.tx(async () => {
      const s = await this.db.maybeOne('SELECT * FROM calibration_sessions WHERE id=$1 FOR UPDATE', [id]);
      if (!s) throw notFound('Calibration session');
      if (s.status === 'CLOSED') throw new AppError(409, 'SESSION_CLOSED', 'Already closed');
      const open = await this.db.one(
        `SELECT count(*)::int AS n FROM calibration_changes WHERE session_id=$1 AND status='PROPOSED'`,
        [id],
      );
      if (open.n)
        throw new AppError(409, 'OPEN_CHANGES', `${open.n} proposed change(s) still need a decision`);
      const upd = await this.db.one(
        `UPDATE calibration_sessions SET status='CLOSED', closed_at=now() WHERE id=$1 RETURNING *`,
        [id],
      );
      await this.audit.record({
        action: 'CALIBRATION_SESSION_CLOSED',
        entityType: 'calibration_session',
        entityId: id,
      });
      return upd;
    });
  }
}
