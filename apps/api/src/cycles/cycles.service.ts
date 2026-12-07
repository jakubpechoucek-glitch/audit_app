import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Env } from '@audit/config';
import { AuditService } from '../audit/audit.service';
import { ApprovalService } from '../approvals/approval.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, conflict, notFound, unprocessable } from '../common/errors';
import { ENV } from '../common/env';
import { RuleSetService } from '../config/rule-set.service';
import { DbService } from '../db/db.service';
import { NotificationService } from '../notifications/notification.service';
import { WorkflowService } from '../workflow/workflow.service';

export const OPEN_CYCLE_STATUSES = ['DATA_COLLECTION', 'CALIBRATION'];

@Injectable()
export class CyclesService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(RuleSetService) private readonly ruleSets: RuleSetService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    this.approvals.register('CYCLE', {
      workflow: 'CYCLE',
      currentVersion: async (id) =>
        (await this.db.one('SELECT version FROM audit_cycles WHERE id=$1', [id])).version,
      sodActors: async (_id, requester) => ({ requester }),
      assertApprovable: async (id) => {
        const b = await this.blockers(id);
        if (b.length) throw unprocessable(b[0]!.code, b[0]!.message, b);
      },
      onApproved: async (id, actor) => this.finishApproval(id, actor),
      onRejected: async (id, actor, comment) =>
        this.setStatus(id, 'CALIBRATION', 'reject', actor.id, comment),
      link: (id) => `/cycles/${id}`,
    });
  }

  list() {
    return this.db
      .query(`SELECT c.id, c.year, c.name, c.revision, c.status, c.is_production, c.version, c.created_at, c.approved_at, c.supersedes_cycle_id, c.scoring_rule_set_id,
        r.name AS rule_set_name, r.version AS rule_set_version, r.is_demo AS rule_set_is_demo
      FROM audit_cycles c JOIN scoring_rule_sets r ON r.id = c.scoring_rule_set_id ORDER BY c.year DESC, c.revision DESC`);
  }

  async get(user: AuthUser, id: string) {
    const c = await this.db.maybeOne(
      `SELECT c.*, r.name AS rule_set_name, r.version AS rule_set_version, r.is_demo AS rule_set_is_demo FROM audit_cycles c JOIN scoring_rule_sets r ON r.id=c.scoring_rule_set_id WHERE c.id=$1`,
      [id],
    );
    if (!c) throw notFound('Audit cycle');
    const counts = await this.db.query(
      `SELECT status, count(*)::int AS n FROM risk_assessments WHERE cycle_id=$1 GROUP BY status`,
      [id],
    );
    const history = await this.workflow.history('CYCLE', id);
    return {
      ...c,
      assessmentCounts: Object.fromEntries(counts.map((r) => [r.status, r.n])),
      blockers: await this.blockers(id),
      history,
      actions: await this.workflow.availableActions('CYCLE', c.status, user, {}),
      approvals: await this.approvals.forSubject('CYCLE', id),
      demoRulesWarning: c.rule_set_is_demo ? 'DEMO – NOT APPROVED FOR PRODUCTION' : null,
    };
  }

  async create(
    user: AuthUser,
    input: { year: number; name: string; scoringRuleSetId: string; isProduction: boolean },
  ) {
    const rs = await this.db.maybeOne('SELECT status FROM scoring_rule_sets WHERE id=$1', [
      input.scoringRuleSetId,
    ]);
    if (!rs) throw notFound('Scoring rule set');
    if (rs.status !== 'ACTIVE')
      throw unprocessable('RULE_SET_NOT_ACTIVE', 'A cycle can only use an ACTIVE scoring rule set');
    const isProduction = this.env.APP_ENV === 'production' ? true : input.isProduction;
    return this.db.tx(async () => {
      if (await this.db.maybeOne('SELECT 1 FROM audit_cycles WHERE year=$1', [input.year]))
        throw conflict(
          'CYCLE_EXISTS',
          `An audit cycle for ${input.year} already exists; create a revision instead`,
        );
      const c = await this.db.one(
        'INSERT INTO audit_cycles (year, name, scoring_rule_set_id, is_production, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [input.year, input.name, input.scoringRuleSetId, isProduction, user.id],
      );
      await this.workflow.recordStatus('CYCLE', c.id, null, 'DRAFT', 'create', user.id);
      await this.audit.record({
        action: 'CYCLE_CREATED',
        entityType: 'audit_cycle',
        entityId: c.id,
        entityVersion: 1,
        after: c,
      });
      return c;
    });
  }

  async assertOpen(cycleId: string) {
    const c = await this.db.maybeOne('SELECT * FROM audit_cycles WHERE id=$1', [cycleId]);
    if (!c) throw notFound('Audit cycle');
    if (!OPEN_CYCLE_STATUSES.includes(c.status)) {
      throw new AppError(
        409,
        'CYCLE_NOT_OPEN',
        `Audit cycle is ${c.status}; approved or locked cycles cannot be edited in place – create a revision instead`,
      );
    }
    return c;
  }

  /** Conditions that currently prevent approval of the cycle (also reused by assessment / plan approval for the demo-rules gate). */
  async blockers(cycleId: string): Promise<Array<{ code: string; message: string }>> {
    const c = await this.db.one('SELECT scoring_rule_set_id, is_production FROM audit_cycles WHERE id=$1', [
      cycleId,
    ]);
    const out: Array<{ code: string; message: string }> = [];
    if (c.is_production && (await this.ruleSets.isDemo(c.scoring_rule_set_id)))
      out.push({
        code: 'DEMO_RULES_ACTIVE',
        message:
          'DEMO scoring rules are active: a production audit cycle cannot be approved until approved production rules are configured',
      });
    const open = await this.db.one(
      `SELECT count(*)::int AS n FROM risk_assessments WHERE cycle_id=$1 AND status NOT IN ('CALIBRATED','PENDING_APPROVAL','APPROVED','LOCKED','SUPERSEDED')`,
      [cycleId],
    );
    if (open.n)
      out.push({
        code: 'ASSESSMENTS_INCOMPLETE',
        message: `${open.n} assessment(s) have not completed review and calibration`,
      });
    return out;
  }

  /** Demo-rules gate shared with assessments & plans. */
  async assertNotDemoInProduction(cycleId: string) {
    const c = await this.db.one('SELECT scoring_rule_set_id, is_production FROM audit_cycles WHERE id=$1', [
      cycleId,
    ]);
    if (c.is_production && (await this.ruleSets.isDemo(c.scoring_rule_set_id))) {
      await this.audit.record({
        action: 'APPROVAL_BLOCKED_DEMO_RULES',
        entityType: 'audit_cycle',
        entityId: cycleId,
        detached: true,
      });
      throw unprocessable(
        'DEMO_RULES_ACTIVE',
        'DEMO – NOT APPROVED FOR PRODUCTION: approval is blocked while demo scoring rules are active in a production audit cycle',
      );
    }
  }

  private async setStatus(id: string, to: string, action: string, actorId: string, comment?: string | null) {
    const c = await this.db.one(
      'UPDATE audit_cycles SET status=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *',
      [id, to],
    );
    return c;
  }

  private async finishApproval(id: string, actor: AuthUser) {
    const before = await this.db.one('SELECT status FROM audit_cycles WHERE id=$1', [id]);
    const c = await this.db.one(
      `UPDATE audit_cycles SET status='APPROVED', approved_at=now(), version=version+1, updated_at=now() WHERE id=$1 RETURNING *`,
      [id],
    );
    await this.workflow.recordStatus('CYCLE', id, before.status, 'APPROVED', 'approve', actor.id);
    await this.audit.record({
      action: 'CYCLE_APPROVED',
      entityType: 'audit_cycle',
      entityId: id,
      entityVersion: c.version,
      before: { status: before.status },
      after: { status: 'APPROVED' },
    });
    if (c.supersedes_cycle_id) {
      await this.db.query(
        `UPDATE audit_cycles SET status='SUPERSEDED', version=version+1, updated_at=now() WHERE id=$1`,
        [c.supersedes_cycle_id],
      );
      await this.workflow.recordStatus(
        'CYCLE',
        c.supersedes_cycle_id,
        'APPROVED',
        'SUPERSEDED',
        'supersede',
        actor.id,
        `Superseded by revision ${c.revision}`,
      );
      await this.audit.record({
        action: 'CYCLE_SUPERSEDED',
        entityType: 'audit_cycle',
        entityId: c.supersedes_cycle_id,
        metadata: { supersededBy: id },
      });
    }
  }

  async transition(
    user: AuthUser,
    id: string,
    d: { action: string; comment?: string; expectedVersion: number },
  ) {
    return this.db.tx(async () => {
      const c = await this.db.maybeOne('SELECT * FROM audit_cycles WHERE id=$1 FOR UPDATE', [id]);
      if (!c) throw notFound('Audit cycle');
      if (c.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The cycle changed; reload and retry', { currentVersion: c.version });
      const t = await this.workflow.evaluate({
        code: 'CYCLE',
        action: d.action,
        from: c.status,
        user,
        comment: d.comment,
      });
      if (t.creates_approval) {
        const b = await this.blockers(id);
        if (b.length) throw unprocessable(b[0]!.code, b[0]!.message, b);
      }
      const upd = await this.db.one(
        `UPDATE audit_cycles SET status=$2, version=version+1, updated_at=now(), locked_at = CASE WHEN $2='LOCKED' THEN now() ELSE locked_at END WHERE id=$1 RETURNING *`,
        [id, t.to_state],
      );
      await this.workflow.recordStatus('CYCLE', id, c.status, t.to_state, t.action, user.id, d.comment);
      if (t.creates_approval) {
        const steps = await this.approvals.stepsFor('CYCLE', 'CYCLE');
        await this.approvals.request({
          type: 'CYCLE',
          subjectId: id,
          subjectVersion: upd.version,
          summary: `Approve audit cycle ${c.year} (revision ${c.revision})`,
          requestedBy: user.id,
          steps,
        });
      }
      await this.audit.record({
        action: 'CYCLE_TRANSITIONED',
        entityType: 'audit_cycle',
        entityId: id,
        entityVersion: upd.version,
        before: { status: c.status },
        after: { status: t.to_state },
        reason: d.comment ?? null,
        metadata: { transition: t.action },
      });
      return this.get(user, id);
    });
  }

  /** A change to an approved/locked cycle is a NEW revision with a reason; approved assessments are carried forward. */
  async revise(user: AuthUser, id: string, reason: string) {
    return this.db.tx(async () => {
      const src = await this.db.maybeOne('SELECT * FROM audit_cycles WHERE id=$1 FOR UPDATE', [id]);
      if (!src) throw notFound('Audit cycle');
      if (!['APPROVED', 'LOCKED'].includes(src.status))
        throw new AppError(
          409,
          'CYCLE_NOT_APPROVED',
          'Only an approved or locked cycle needs a revision; other cycles are edited through their normal workflow',
        );
      if (
        await this.db.maybeOne(
          `SELECT 1 FROM audit_cycles WHERE supersedes_cycle_id=$1 AND status <> 'SUPERSEDED'`,
          [id],
        )
      )
        throw conflict('REVISION_IN_PROGRESS', 'A revision of this cycle is already in progress');
      const max = await this.db.one('SELECT max(revision)::int AS r FROM audit_cycles WHERE year=$1', [
        src.year,
      ]);
      const rev = await this.db.one(
        `INSERT INTO audit_cycles (year, name, revision, status, scoring_rule_set_id, is_production, supersedes_cycle_id, revision_reason, created_by) VALUES ($1,$2,$3,'DRAFT',$4,$5,$6,$7,$8) RETURNING *`,
        [
          src.year,
          src.name.replace(/ \(rev \d+\)$/, '') + ` (rev ${max.r + 1})`,
          max.r + 1,
          src.scoring_rule_set_id,
          src.is_production,
          id,
          reason,
          user.id,
        ],
      );
      const carried = await this.db.query(
        `SELECT * FROM risk_assessments WHERE cycle_id=$1 AND status IN ('APPROVED','LOCKED')`,
        [id],
      );
      for (const a of carried) {
        const n = await this.db.one(
          `INSERT INTO risk_assessments (cycle_id, entity_id, entity_version_no, revision, carried_from_id, status, scoring_rule_set_id, assessor_id, reviewer_id, calibrated_by, submitted_by, submitted_at, reviewed_at, calibrated_at, approved_at,
              count_high, count_moderate_high, count_moderate, count_low, applicable_count, composite_score, calculated_composite_code, final_composite_code)
           SELECT $2, entity_id, entity_version_no, 1, id, 'APPROVED', scoring_rule_set_id, assessor_id, reviewer_id, calibrated_by, submitted_by, submitted_at, reviewed_at, calibrated_at, approved_at,
              count_high, count_moderate_high, count_moderate, count_low, applicable_count, composite_score, calculated_composite_code, final_composite_code FROM risk_assessments WHERE id=$1 RETURNING id`,
          [a.id, rev.id],
        );
        const items = await this.db.query('SELECT * FROM risk_assessment_items WHERE assessment_id=$1', [
          a.id,
        ]);
        for (const it of items) {
          const ni = await this.db.one(
            `INSERT INTO risk_assessment_items (assessment_id, category_version_id, applicable, inherent_code, inherent_rationale, control_code, control_rationale, calculated_residual_code, residual_rationale, source_references, version, updated_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
            [
              n.id,
              it.category_version_id,
              it.applicable,
              it.inherent_code,
              it.inherent_rationale,
              it.control_code,
              it.control_rationale,
              it.calculated_residual_code,
              it.residual_rationale,
              it.source_references,
              it.version,
              it.updated_by,
            ],
          );
          await this.db.query(
            'INSERT INTO identified_controls (item_id, reference, description, owner) SELECT $2, reference, description, owner FROM identified_controls WHERE item_id=$1',
            [it.id, ni.id],
          );
        }
        await this.db.query(
          `INSERT INTO composite_overrides (assessment_id, old_rating, new_rating, reason, status, requested_by, requested_at, decided_by, decided_at, decision_comment)
          SELECT $2, old_rating, new_rating, reason, status, requested_by, requested_at, decided_by, decided_at, decision_comment FROM composite_overrides WHERE assessment_id=$1 AND status='APPROVED'`,
          [a.id, n.id],
        );
        await this.workflow.recordStatus(
          'ASSESSMENT',
          n.id,
          null,
          'APPROVED',
          'carry_forward',
          user.id,
          `Carried forward from cycle revision ${src.revision}`,
        );
      }
      await this.workflow.recordStatus('CYCLE', rev.id, null, 'DRAFT', 'revise', user.id, reason);
      await this.audit.record({
        action: 'CYCLE_REVISION_CREATED',
        entityType: 'audit_cycle',
        entityId: rev.id,
        entityVersion: 1,
        reason,
        after: { year: rev.year, revision: rev.revision, supersedes: id, carriedAssessments: carried.length },
      });
      await this.notifications.notifyPermission(
        'cycle.approve',
        {
          kind: 'CYCLE_REVISION',
          title: `Revision ${rev.revision} of cycle ${rev.year} created`,
          body: reason,
          link: `/cycles/${rev.id}`,
        },
        [user.id],
      );
      return rev;
    });
  }
}
