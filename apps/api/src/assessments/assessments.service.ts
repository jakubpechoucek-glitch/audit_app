import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { hasPermission } from '@audit/authorization';
import { AccessService } from '../access/access.service';
import { ApprovalService } from '../approvals/approval.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, conflict, forbidden, notFound, unprocessable } from '../common/errors';
import { SettingsService } from '../common/settings.service';
import { RuleSetService } from '../config/rule-set.service';
import { CyclesService } from '../cycles/cycles.service';
import { DbService } from '../db/db.service';
import {
  RuleSetConfig,
  ScoringError,
  calculateComposite,
  calculateResidual,
  valuesOf,
} from '../domain/scoring';
import { NotificationService } from '../notifications/notification.service';
import { WorkflowService } from '../workflow/workflow.service';

const EDITABLE = ['DRAFT', 'RETURNED'];
export const FINAL_STATUSES = ['APPROVED', 'LOCKED'];

export interface ValidationIssue {
  itemId: string;
  category: string;
  field: string;
  message: string;
}

@Injectable()
export class AssessmentsService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(CyclesService) private readonly cycles: CyclesService,
    @Inject(RuleSetService) private readonly ruleSets: RuleSetService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  onModuleInit() {
    this.approvals.register('ASSESSMENT', {
      workflow: 'ASSESSMENT',
      currentVersion: async (id) =>
        (await this.db.one('SELECT version FROM risk_assessments WHERE id=$1', [id])).version,
      sodActors: async (id, requester) => {
        const a = await this.db.one('SELECT assessor_id, reviewer_id FROM risk_assessments WHERE id=$1', [
          id,
        ]);
        return { assessor: a.assessor_id, reviewer: a.reviewer_id, requester };
      },
      assertApprovable: async (id) => {
        await this.cycles.assertNotDemoInProduction(
          (await this.db.one('SELECT cycle_id FROM risk_assessments WHERE id=$1', [id])).cycle_id,
        );
      },
      onApproved: (id, actor) => this.finishApproval(id, actor),
      onRejected: async (id, actor, comment) => this.returnAfterRejection(id, actor, comment),
      link: (id) => `/assessments/${id}`,
    });
    this.approvals.register('COMPOSITE_OVERRIDE', {
      workflow: 'ASSESSMENT',
      currentVersion: async (id) =>
        (
          await this.db.one(
            'SELECT a.version FROM composite_overrides o JOIN risk_assessments a ON a.id=o.assessment_id WHERE o.id=$1',
            [id],
          )
        ).version,
      sodActors: async (id, requester) => {
        const o = await this.db.one(
          'SELECT a.assessor_id, a.reviewer_id, o.requested_by FROM composite_overrides o JOIN risk_assessments a ON a.id=o.assessment_id WHERE o.id=$1',
          [id],
        );
        return { assessor: o.assessor_id, requester: o.requested_by ?? requester };
      },
      assertApprovable: async (id) => {
        await this.cycles.assertNotDemoInProduction(
          (
            await this.db.one(
              'SELECT a.cycle_id FROM composite_overrides o JOIN risk_assessments a ON a.id=o.assessment_id WHERE o.id=$1',
              [id],
            )
          ).cycle_id,
        );
      },
      onApproved: (id, actor) => this.applyOverride(id, actor, 'APPROVED'),
      onRejected: (id, actor, comment) => this.applyOverride(id, actor, 'REJECTED', comment),
      link: (id) => `/assessments/${id}`,
    });
  }

  // ----------------------------------------------------------------------------------------------- queries
  async list(
    user: AuthUser,
    q: {
      cycleId?: string;
      entityId?: string;
      status?: string;
      mine?: boolean;
      page: number;
      pageSize: number;
    },
  ) {
    const params: unknown[] = [];
    const w: string[] = [
      this.access.entityVisibilitySql(user, params),
      this.access.assessmentStatusSql(user),
    ];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      w.push(sql.replace('?', `$${params.length}`));
    };
    if (q.cycleId) add('a.cycle_id = ?', q.cycleId);
    if (q.entityId) add('a.entity_id = ?', q.entityId);
    if (q.status) add('a.status = ?', q.status);
    if (q.mine) add('a.assessor_id = ?', user.id);
    const from = `FROM risk_assessments a JOIN auditable_entities e ON e.id=a.entity_id JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no
        JOIN audit_cycles c ON c.id=a.cycle_id JOIN users u ON u.id=a.assessor_id WHERE ${w.join(' AND ')}`;
    const total = (await this.db.one(`SELECT count(*)::int AS n ${from}`, params)).n;
    const items = await this.db.query(
      `SELECT a.id, a.cycle_id, c.year AS cycle_year, a.entity_id, e.code AS entity_code, ev.name AS entity_name, ev.classification, a.status, a.revision, a.version, a.assessor_id, u.display_name AS assessor_name,
              a.reviewer_id, a.count_high, a.count_moderate_high, a.count_moderate, a.count_low, a.applicable_count, a.composite_score::text AS composite_score,
              a.calculated_composite_code, a.final_composite_code, a.updated_at,
              (SELECT count(*)::int FROM risk_assessment_items i WHERE i.assessment_id=a.id AND i.calculated_residual_code IS NOT NULL) AS completed_items,
              (SELECT count(*)::int FROM risk_assessment_items i WHERE i.assessment_id=a.id) AS total_items
         ${from} ORDER BY ev.name, a.revision DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      params,
    );
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  private async itemsOf(assessmentId: string) {
    const items = await this.db.query(
      `SELECT i.id, i.applicable, i.inherent_code, i.inherent_rationale, i.control_code, i.control_rationale, i.calculated_residual_code, i.residual_rationale, i.source_references, i.version, i.updated_at,
              cv.id AS category_version_id, cv.version_no AS category_version_no, cv.name AS category_name, cv.sort_order, c.code AS category_code,
              (SELECT count(*)::int FROM assessment_comments m WHERE m.item_id = i.id) AS comment_count
         FROM risk_assessment_items i JOIN risk_category_versions cv ON cv.id=i.category_version_id JOIN risk_categories c ON c.id=cv.category_id
        WHERE i.assessment_id=$1 ORDER BY cv.sort_order, c.code`,
      [assessmentId],
    );
    const controls = await this.db.query(
      'SELECT id, item_id, reference, description, owner FROM identified_controls WHERE item_id = ANY($1::uuid[]) ORDER BY created_at, id',
      [items.map((i) => i.id)],
    );
    return items.map((i) => ({ ...i, controls: controls.filter((c) => c.item_id === i.id) }));
  }

  async get(user: AuthUser, id: string) {
    const a = await this.access.assertAssessmentVisible(user, id, { logRead: true });
    const cycle = await this.db.one(
      'SELECT id, year, status, is_production, name, revision FROM audit_cycles WHERE id=$1',
      [a.cycle_id],
    );
    const cfg = await this.ruleSets.load(a.scoring_rule_set_id);
    const entity = await this.db.one(
      `SELECT e.id, e.code, ev.name, ev.owner_name, ev.classification, ev.description, ev.key_it_applications, ev.key_products_services, ev.key_regulations, ev.key_strategies_projects, dd.name AS department_name, sd.name AS segment_name, ev.previous_audit_date
         FROM auditable_entities e JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=$2 LEFT JOIN departments dd ON dd.id=ev.department_id LEFT JOIN departments sd ON sd.id=ev.segment_id WHERE e.id=$1`,
      [a.entity_id, a.entity_version_no],
    );
    const items = await this.itemsOf(id);
    const actors = { assessor: a.assessor_id, reviewer: a.reviewer_id };
    const open = ['DATA_COLLECTION', 'CALIBRATION'].includes(cycle.status);
    const userObj = (uid: string | null) =>
      uid ? this.db.maybeOne('SELECT id, display_name FROM users WHERE id=$1', [uid]) : Promise.resolve(null);
    const overrides = await this.db.query(
      `SELECT o.*, ru.display_name AS requested_by_name, du.display_name AS decided_by_name FROM composite_overrides o JOIN users ru ON ru.id=o.requested_by LEFT JOIN users du ON du.id=o.decided_by WHERE o.assessment_id=$1 ORDER BY o.requested_at`,
      [id],
    );
    const canEdit =
      open &&
      EDITABLE.includes(a.status) &&
      hasPermission(user, 'assessment.edit') &&
      (a.assessor_id === user.id || hasPermission(user, 'assessment.review'));
    return {
      ...a,
      composite_score: a.composite_score,
      entity,
      cycle,
      items,
      assessor: await userObj(a.assessor_id),
      reviewer: await userObj(a.reviewer_id),
      ruleSet: {
        id: cfg.id,
        name: cfg.name,
        version: cfg.version,
        isDemo: cfg.isDemo,
        calculationRuleVersion: cfg.calculationRuleVersion,
        strategy: cfg.compositeStrategy,
        warning: cfg.isDemo ? 'DEMO – NOT APPROVED FOR PRODUCTION' : null,
        scales: {
          INHERENT: valuesOf(cfg, 'INHERENT'),
          CONTROL: valuesOf(cfg, 'CONTROL'),
          RESIDUAL: valuesOf(cfg, 'RESIDUAL'),
          COMPOSITE: valuesOf(cfg, 'COMPOSITE'),
        },
      },
      validation: this.validate(items, cfg),
      canEdit,
      actions: open ? await this.workflow.availableActions('ASSESSMENT', a.status, user, actors) : [],
      overrides,
      approvals: [
        ...(await this.approvals.forSubject('ASSESSMENT', id)),
        ...(
          await Promise.all(overrides.map((o: any) => this.approvals.forSubject('COMPOSITE_OVERRIDE', o.id)))
        ).flat(),
      ],
      history: await this.workflow.history('ASSESSMENT', id),
      comments: await this.db.query(
        `SELECT m.id, m.item_id, m.kind, m.body, m.created_at, m.author_id, u.display_name AS author_name FROM assessment_comments m JOIN users u ON u.id=m.author_id WHERE m.assessment_id=$1 ORDER BY m.created_at`,
        [id],
      ),
      revisions: await this.db.query(
        `SELECT id, revision, status, created_at, revision_reason, final_composite_code FROM risk_assessments WHERE cycle_id=$1 AND entity_id=$2 ORDER BY revision`,
        [a.cycle_id, a.entity_id],
      ),
    };
  }

  // ----------------------------------------------------------------------------------------------- scoring helpers
  validate(items: any[], cfg: RuleSetConfig): ValidationIssue[] {
    const out: ValidationIssue[] = [];
    const na = new Set(
      valuesOf(cfg, 'INHERENT')
        .filter((v) => v.isNotApplicable)
        .map((v) => v.code),
    );
    const blank = (s: string | null) => !s || !s.trim();
    for (const i of items) {
      const add = (field: string, message: string) =>
        out.push({ itemId: i.id, category: i.category_name, field, message });
      if (i.applicable) {
        if (!i.inherent_code || na.has(i.inherent_code))
          add('inherentCode', 'Select an inherent risk rating');
        if (
          !i.control_code ||
          valuesOf(cfg, 'CONTROL').find((v) => v.code === i.control_code)?.isNotApplicable
        )
          add('controlCode', 'Select a control effectiveness rating');
        if (blank(i.inherent_rationale)) add('inherentRationale', 'Inherent risk rationale is required');
        if (blank(i.control_rationale)) add('controlRationale', 'Control rationale is required');
      } else if (blank(i.inherent_rationale))
        add('inherentRationale', 'Explain why this category is not applicable');
    }
    return out;
  }

  /** Recomputes composite columns for an assessment; supersedes overrides when the calculated rating changed. */
  async recompute(assessmentId: string, cfg?: RuleSetConfig) {
    const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1', [assessmentId]);
    cfg ??= await this.ruleSets.load(a.scoring_rule_set_id);
    const items = await this.db.query(
      'SELECT calculated_residual_code FROM risk_assessment_items WHERE assessment_id=$1',
      [assessmentId],
    );
    const complete = items.every((i) => i.calculated_residual_code);
    const res = calculateComposite(
      cfg,
      items.map((i) => i.calculated_residual_code),
    );
    const calc = complete ? res.rating : null;
    let final: string | null = calc;
    const ov = await this.db.maybeOne(
      `SELECT * FROM composite_overrides WHERE assessment_id=$1 AND status='APPROVED' ORDER BY decided_at DESC LIMIT 1`,
      [assessmentId],
    );
    if (ov) {
      if (a.calculated_composite_code && calc !== a.calculated_composite_code) {
        await this.db.query(
          `UPDATE composite_overrides SET status='SUPERSEDED' WHERE assessment_id=$1 AND status IN ('APPROVED','PENDING')`,
          [assessmentId],
        );
        await this.audit.record({
          action: 'OVERRIDE_SUPERSEDED',
          entityType: 'risk_assessment',
          entityId: assessmentId,
          metadata: {
            reason: 'Calculated composite rating changed',
            from: a.calculated_composite_code,
            to: calc,
          },
        });
      } else final = ov.new_rating;
    }
    await this.db.query(
      `UPDATE risk_assessments SET count_high=$2, count_moderate_high=$3, count_moderate=$4, count_low=$5, applicable_count=$6, composite_score=$7, calculated_composite_code=$8, final_composite_code=$9 WHERE id=$1`,
      [
        assessmentId,
        res.countHigh,
        res.countModerateHigh,
        res.countModerate,
        res.countLow,
        res.applicable,
        complete ? res.score : null,
        calc,
        final,
      ],
    );
  }

  // ----------------------------------------------------------------------------------------------- commands
  async create(user: AuthUser, input: { cycleId: string; entityId: string }) {
    const entity = await this.access.assertEntityVisible(user, input.entityId);
    if (entity.is_archived)
      throw new AppError(409, 'ENTITY_ARCHIVED', 'Archived entities cannot be assessed');
    return this.db.tx(async () => {
      const cycle = await this.cycles.assertOpen(input.cycleId);
      if (cycle.status !== 'DATA_COLLECTION')
        throw new AppError(
          409,
          'CYCLE_NOT_COLLECTING',
          'Assessments can only be created while the cycle is in Data Collection',
        );
      if (
        await this.db.maybeOne('SELECT 1 FROM risk_assessments WHERE cycle_id=$1 AND entity_id=$2', [
          input.cycleId,
          input.entityId,
        ])
      )
        throw conflict('ASSESSMENT_EXISTS', 'An assessment for this entity already exists in the cycle');
      const a = await this.db.one(
        `INSERT INTO risk_assessments (cycle_id, entity_id, entity_version_no, scoring_rule_set_id, assessor_id) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [input.cycleId, input.entityId, entity.current_version_no, cycle.scoring_rule_set_id, user.id],
      );
      // One item per ACTIVE category, pinned to the category version that is current NOW.
      const cats = await this.db.query(
        `SELECT v.id FROM risk_category_versions v WHERE v.version_no = (SELECT max(version_no) FROM risk_category_versions WHERE category_id=v.category_id) AND v.is_active`,
      );
      if (!cats.length)
        throw unprocessable('NO_ACTIVE_CATEGORIES', 'No active risk categories are configured');
      for (const c of cats)
        await this.db.query(
          'INSERT INTO risk_assessment_items (assessment_id, category_version_id, updated_by) VALUES ($1,$2,$3)',
          [a.id, c.id, user.id],
        );
      await this.recompute(a.id);
      await this.workflow.recordStatus('ASSESSMENT', a.id, null, 'DRAFT', 'create', user.id);
      await this.audit.record({
        action: 'ASSESSMENT_CREATED',
        entityType: 'risk_assessment',
        entityId: a.id,
        entityVersion: 1,
        after: {
          cycleId: input.cycleId,
          entityId: input.entityId,
          items: cats.length,
          ruleSetId: cycle.scoring_rule_set_id,
        },
      });
      return this.get(user, a.id);
    });
  }

  private async canEditAssessment(user: AuthUser, a: any) {
    await this.cycles.assertOpen(a.cycle_id);
    if (!EDITABLE.includes(a.status))
      throw new AppError(
        409,
        'ASSESSMENT_LOCKED',
        `Assessment is ${a.status}; approved or submitted data cannot be edited in place${FINAL_STATUSES.includes(a.status) ? ' – create a revision' : ''}`,
      );
    if (
      !hasPermission(user, 'assessment.edit') ||
      !(a.assessor_id === user.id || hasPermission(user, 'assessment.review'))
    )
      throw forbidden('Only the assessor (or a reviewer) can edit this assessment');
  }

  async updateItem(user: AuthUser, assessmentId: string, itemId: string, p: any) {
    const a0 = await this.access.assertAssessmentVisible(user, assessmentId);
    return this.db.tx(async () => {
      const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [assessmentId]);
      void a0;
      await this.canEditAssessment(user, a);
      const item = await this.db.maybeOne(
        'SELECT * FROM risk_assessment_items WHERE id=$1 AND assessment_id=$2 FOR UPDATE',
        [itemId, assessmentId],
      );
      if (!item) throw notFound('Assessment item');
      if (item.version !== p.expectedVersion)
        throw conflict('STALE_VERSION', 'This category was changed elsewhere; reload before continuing', {
          currentVersion: item.version,
          current: item,
        });
      const cfg = await this.ruleSets.load(a.scoring_rule_set_id);
      const n = {
        applicable: item.applicable,
        inherent: item.inherent_code,
        control: item.control_code,
        iRat: item.inherent_rationale,
        cRat: item.control_rationale,
        rRat: item.residual_rationale,
        refs: item.source_references,
      };
      if (p.applicable !== undefined) n.applicable = p.applicable;
      if (p.inherentCode !== undefined) n.inherent = p.inherentCode;
      if (p.controlCode !== undefined) n.control = p.controlCode;
      if (p.inherentRationale !== undefined) n.iRat = p.inherentRationale;
      if (p.controlRationale !== undefined) n.cRat = p.controlRationale;
      if (p.residualRationale !== undefined) n.rRat = p.residualRationale;
      if (p.sourceReferences !== undefined) n.refs = p.sourceReferences;
      const naInh = valuesOf(cfg, 'INHERENT').find((v) => v.isNotApplicable)?.code ?? 'NA';
      const naCtl = valuesOf(cfg, 'CONTROL').find((v) => v.isNotApplicable)?.code ?? 'NA';
      if (p.applicable === false) {
        n.inherent = naInh;
        n.control = naCtl;
      } else if (
        p.applicable === true &&
        item.applicable === false &&
        p.inherentCode === undefined &&
        p.controlCode === undefined
      ) {
        n.inherent = null;
        n.control = null;
      }
      for (const [code, scale] of [
        [n.inherent, 'INHERENT'],
        [n.control, 'CONTROL'],
      ] as const)
        if (code && !valuesOf(cfg, scale).some((v) => v.code === code))
          throw unprocessable(
            'INVALID_RATING',
            `"${code}" is not a valid ${scale.toLowerCase()} rating in rule set ${cfg.name} v${cfg.version}`,
          );
      let residual: string | null;
      try {
        residual = calculateResidual(cfg, n.inherent, n.control);
      } catch (e) {
        if (e instanceof ScoringError) throw unprocessable(e.code, e.message);
        throw e;
      }
      const before = this.snapshot(item);
      const upd = await this.db.one(
        `UPDATE risk_assessment_items SET applicable=$2, inherent_code=$3, inherent_rationale=$4, control_code=$5, control_rationale=$6, calculated_residual_code=$7, residual_rationale=$8, source_references=$9,
                version=version+1, updated_by=$10, updated_at=now() WHERE id=$1 RETURNING *`,
        [itemId, n.applicable, n.inherent, n.iRat, n.control, n.cRat, residual, n.rRat, n.refs, user.id],
      );
      await this.db.query('UPDATE risk_assessments SET version=version+1, updated_at=now() WHERE id=$1', [
        assessmentId,
      ]);
      await this.recompute(assessmentId, cfg);
      await this.audit.record({
        action: 'ASSESSMENT_ITEM_UPDATED',
        entityType: 'risk_assessment_item',
        entityId: itemId,
        entityVersion: upd.version,
        before,
        after: this.snapshot(upd),
        metadata: { assessmentId, category: item.category_version_id },
      });
      const items = await this.itemsOf(assessmentId);
      const fresh = await this.db.one(
        'SELECT version, count_high, count_moderate_high, count_moderate, count_low, applicable_count, composite_score::text AS composite_score, calculated_composite_code, final_composite_code FROM risk_assessments WHERE id=$1',
        [assessmentId],
      );
      return {
        item: items.find((i) => i.id === itemId),
        assessment: fresh,
        validation: this.validate(items, cfg),
        savedAt: new Date().toISOString(),
      };
    });
  }

  private snapshot = (i: any) => ({
    applicable: i.applicable,
    inherent: i.inherent_code,
    inherentRationale: i.inherent_rationale,
    control: i.control_code,
    controlRationale: i.control_rationale,
    residual: i.calculated_residual_code,
    residualRationale: i.residual_rationale,
    sourceReferences: i.source_references,
  });

  async replaceControls(
    user: AuthUser,
    assessmentId: string,
    itemId: string,
    controls: Array<{ reference?: string | null; description: string; owner?: string | null }>,
  ) {
    await this.access.assertAssessmentVisible(user, assessmentId);
    return this.db.tx(async () => {
      const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [assessmentId]);
      await this.canEditAssessment(user, a);
      if (
        !(await this.db.maybeOne('SELECT 1 FROM risk_assessment_items WHERE id=$1 AND assessment_id=$2', [
          itemId,
          assessmentId,
        ]))
      )
        throw notFound('Assessment item');
      const before = await this.db.query(
        'SELECT reference, description, owner FROM identified_controls WHERE item_id=$1 ORDER BY created_at',
        [itemId],
      );
      await this.db.query('DELETE FROM identified_controls WHERE item_id=$1', [itemId]);
      for (const c of controls)
        await this.db.query(
          'INSERT INTO identified_controls (item_id, reference, description, owner) VALUES ($1,$2,$3,$4)',
          [itemId, c.reference ?? null, c.description, c.owner ?? null],
        );
      await this.db.query('UPDATE risk_assessments SET version=version+1, updated_at=now() WHERE id=$1', [
        assessmentId,
      ]);
      await this.audit.record({
        action: 'ASSESSMENT_CONTROLS_UPDATED',
        entityType: 'risk_assessment_item',
        entityId: itemId,
        before: { controls: before },
        after: { controls },
        metadata: { assessmentId },
      });
      return (await this.itemsOf(assessmentId)).find((i) => i.id === itemId);
    });
  }

  async addComment(
    user: AuthUser,
    id: string,
    c: { itemId?: string | null; kind: 'REVIEW' | 'GENERAL'; body: string },
  ) {
    const a = await this.access.assertAssessmentVisible(user, id);
    if (!(
      a.assessor_id === user.id ||
      hasPermission(user, 'assessment.review') ||
      hasPermission(user, 'assessment.calibrate')
    ))
      throw forbidden();
    return this.db.tx(async () => {
      const row = await this.db.one(
        'INSERT INTO assessment_comments (assessment_id, item_id, author_id, kind, body) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [id, c.itemId ?? null, user.id, c.kind, c.body],
      );
      await this.audit.record({
        action: 'ASSESSMENT_COMMENT_ADDED',
        entityType: 'risk_assessment',
        entityId: id,
        entityVersion: a.version,
        after: { kind: c.kind, itemId: c.itemId, length: c.body.length },
      });
      if (a.assessor_id !== user.id)
        await this.notifications.notify([a.assessor_id], {
          kind: 'REVIEW_COMMENT',
          title: 'New review comment',
          body: c.body.slice(0, 200),
          link: `/assessments/${id}`,
        });
      return row;
    });
  }

  async transition(
    user: AuthUser,
    id: string,
    d: { action: string; comment?: string; expectedVersion: number },
  ) {
    await this.access.assertAssessmentVisible(user, id);
    return this.db.tx(async () => {
      const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [id]);
      const cycle = await this.cycles.assertOpen(a.cycle_id);
      if (a.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The assessment changed since you loaded it; reload and retry', {
          currentVersion: a.version,
        });
      const t = await this.workflow.evaluate({
        code: 'ASSESSMENT',
        action: d.action,
        from: a.status,
        user,
        comment: d.comment,
        actors: { assessor: a.assessor_id, reviewer: a.reviewer_id },
      });
      const cfg = await this.ruleSets.load(a.scoring_rule_set_id);
      if (t.action === 'submit') {
        const issues = this.validate(await this.itemsOf(id), cfg);
        if (issues.length)
          throw unprocessable(
            'ASSESSMENT_INCOMPLETE',
            `${issues.length} validation issue(s) must be resolved before submission`,
            issues,
          );
        if (a.assessor_id !== user.id) throw forbidden('Only the assessor can submit this assessment');
      }
      if (t.creates_approval) await this.cycles.assertNotDemoInProduction(a.cycle_id);
      const sets: string[] = ['status=$2', 'version=version+1', 'updated_at=now()'];
      const params: unknown[] = [id, t.to_state];
      const col = (name: string, v: unknown) => {
        params.push(v);
        sets.push(`${name}=$${params.length}`);
      };
      if (t.action === 'submit') {
        col('submitted_by', user.id);
        sets.push('submitted_at=now()');
      }
      if (t.action === 'start_review') {
        col('reviewer_id', user.id);
        sets.push('reviewed_at=now()');
      }
      if (t.action === 'calibrate') {
        col('calibrated_by', user.id);
        sets.push('calibrated_at=now()');
      }
      if (t.action === 'lock') sets.push('locked_at=now()');
      const upd = await this.db.one(
        `UPDATE risk_assessments SET ${sets.join(', ')} WHERE id=$1 RETURNING *`,
        params,
      );
      await this.workflow.recordStatus('ASSESSMENT', id, a.status, t.to_state, t.action, user.id, d.comment);
      if (t.to_state === 'RETURNED' && d.comment)
        await this.db.query(
          `INSERT INTO assessment_comments (assessment_id, author_id, kind, body) VALUES ($1,$2,'RETURN',$3)`,
          [id, user.id, d.comment],
        );
      if (t.creates_approval) {
        const steps = await this.approvals.stepsFor('ASSESSMENT', 'ASSESSMENT');
        const ent = await this.db.one(
          'SELECT ev.name FROM auditable_entity_versions ev WHERE ev.entity_id=$1 AND ev.version_no=$2',
          [a.entity_id, a.entity_version_no],
        );
        await this.approvals.request({
          type: 'ASSESSMENT',
          subjectId: id,
          subjectVersion: upd.version,
          entityId: a.entity_id,
          summary: `Approve risk assessment: ${ent.name} (${cycle.year})`,
          requestedBy: user.id,
          steps,
        });
      }
      if (t.action === 'submit')
        await this.notifications.notifyPermission(
          'assessment.review',
          {
            kind: 'ASSESSMENT_SUBMITTED',
            title: 'Assessment submitted for review',
            link: `/assessments/${id}`,
          },
          [user.id],
        );
      if (t.action === 'return')
        await this.notifications.notify([a.assessor_id], {
          kind: 'ASSESSMENT_RETURNED',
          title: 'Assessment returned with comments',
          body: d.comment,
          link: `/assessments/${id}`,
        });
      await this.audit.record({
        action: 'ASSESSMENT_TRANSITIONED',
        entityType: 'risk_assessment',
        entityId: id,
        entityVersion: upd.version,
        before: { status: a.status },
        after: { status: t.to_state },
        reason: d.comment ?? null,
        metadata: { transition: t.action },
      });
      return this.get(user, id);
    });
  }

  private async finishApproval(id: string, actor: AuthUser) {
    const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1', [id]);
    await this.db.query(
      `UPDATE risk_assessments SET status='APPROVED', approved_at=now(), version=version+1, updated_at=now() WHERE id=$1`,
      [id],
    );
    await this.workflow.recordStatus('ASSESSMENT', id, a.status, 'APPROVED', 'approve', actor.id);
    // A revision supersedes the approved/locked assessment it was created from.
    if (a.supersedes_id) {
      await this.db.query(
        `UPDATE risk_assessments SET status='SUPERSEDED', version=version+1, updated_at=now() WHERE id=$1 AND status IN ('APPROVED','LOCKED')`,
        [a.supersedes_id],
      );
      await this.workflow.recordStatus(
        'ASSESSMENT',
        a.supersedes_id,
        'APPROVED',
        'SUPERSEDED',
        'supersede',
        actor.id,
        `Superseded by revision ${a.revision}`,
      );
    }
    await this.audit.record({
      action: 'ASSESSMENT_APPROVED',
      entityType: 'risk_assessment',
      entityId: id,
      entityVersion: a.version + 1,
      before: { status: a.status },
      after: {
        status: 'APPROVED',
        finalComposite: a.final_composite_code,
        calculatedComposite: a.calculated_composite_code,
        ruleSetId: a.scoring_rule_set_id,
      },
    });
  }

  private async returnAfterRejection(id: string, actor: AuthUser, comment: string) {
    const a = await this.db.one('SELECT status, assessor_id FROM risk_assessments WHERE id=$1', [id]);
    await this.db.query(
      `UPDATE risk_assessments SET status='RETURNED', version=version+1, updated_at=now() WHERE id=$1`,
      [id],
    );
    await this.workflow.recordStatus('ASSESSMENT', id, a.status, 'RETURNED', 'reject', actor.id, comment);
    await this.db.query(
      `INSERT INTO assessment_comments (assessment_id, author_id, kind, body) VALUES ($1,$2,'RETURN',$3)`,
      [id, actor.id, comment],
    );
    await this.audit.record({
      action: 'ASSESSMENT_APPROVAL_REJECTED',
      entityType: 'risk_assessment',
      entityId: id,
      reason: comment,
      before: { status: a.status },
      after: { status: 'RETURNED' },
    });
    await this.notifications.notify([a.assessor_id], {
      kind: 'ASSESSMENT_RETURNED',
      title: 'Approval rejected – assessment returned',
      body: comment,
      link: `/assessments/${id}`,
    });
  }

  /** New revision of an approved/locked assessment (never edits it in place). */
  async revise(user: AuthUser, id: string, reason: string) {
    const src0 = await this.access.assertAssessmentVisible(user, id);
    if (!hasPermission(user, 'assessment.create')) throw forbidden();
    return this.db.tx(async () => {
      const src = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [id]);
      void src0;
      await this.cycles.assertOpen(src.cycle_id);
      if (!FINAL_STATUSES.includes(src.status))
        throw new AppError(
          409,
          'NOT_REVISABLE',
          'Only approved or locked assessments are revised; others are edited through the workflow',
        );
      if (
        await this.db.maybeOne(
          `SELECT 1 FROM risk_assessments WHERE supersedes_id=$1 AND status <> 'SUPERSEDED'`,
          [id],
        )
      )
        throw conflict('REVISION_IN_PROGRESS', 'A revision of this assessment is already in progress');
      const max = await this.db.one(
        'SELECT max(revision)::int AS r FROM risk_assessments WHERE cycle_id=$1 AND entity_id=$2',
        [src.cycle_id, src.entity_id],
      );
      const entityHead = await this.db.one('SELECT current_version_no FROM auditable_entities WHERE id=$1', [
        src.entity_id,
      ]);
      const rev = await this.db.one(
        `INSERT INTO risk_assessments (cycle_id, entity_id, entity_version_no, revision, supersedes_id, revision_reason, scoring_rule_set_id, assessor_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          src.cycle_id,
          src.entity_id,
          entityHead.current_version_no,
          max.r + 1,
          id,
          reason,
          src.scoring_rule_set_id,
          user.id,
        ],
      );
      const items = await this.db.query('SELECT * FROM risk_assessment_items WHERE assessment_id=$1', [id]);
      for (const it of items) {
        const ni = await this.db.one(
          `INSERT INTO risk_assessment_items (assessment_id, category_version_id, applicable, inherent_code, inherent_rationale, control_code, control_rationale, calculated_residual_code, residual_rationale, source_references, updated_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            rev.id,
            it.category_version_id,
            it.applicable,
            it.inherent_code,
            it.inherent_rationale,
            it.control_code,
            it.control_rationale,
            it.calculated_residual_code,
            it.residual_rationale,
            it.source_references,
            user.id,
          ],
        );
        await this.db.query(
          'INSERT INTO identified_controls (item_id, reference, description, owner) SELECT $2, reference, description, owner FROM identified_controls WHERE item_id=$1',
          [it.id, ni.id],
        );
      }
      await this.recompute(rev.id);
      await this.workflow.recordStatus('ASSESSMENT', rev.id, null, 'DRAFT', 'revise', user.id, reason);
      await this.audit.record({
        action: 'ASSESSMENT_REVISION_CREATED',
        entityType: 'risk_assessment',
        entityId: rev.id,
        entityVersion: 1,
        reason,
        after: { supersedes: id, revision: rev.revision },
      });
      return this.get(user, rev.id);
    });
  }

  // ----------------------------------------------------------------------------------------------- overrides
  async requestOverride(
    user: AuthUser,
    id: string,
    d: { newRating: string; reason: string; expectedVersion: number },
  ) {
    await this.access.assertAssessmentVisible(user, id);
    return this.db.tx(async () => {
      const a = await this.db.one('SELECT * FROM risk_assessments WHERE id=$1 FOR UPDATE', [id]);
      await this.cycles.assertOpen(a.cycle_id);
      if (a.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The assessment changed; reload and retry', {
          currentVersion: a.version,
        });
      if (!['IN_REVIEW', 'CALIBRATED', 'APPROVED'].includes(a.status))
        throw new AppError(
          409,
          'OVERRIDE_NOT_ALLOWED',
          `Overrides are not allowed while the assessment is ${a.status}`,
        );
      if (!a.calculated_composite_code)
        throw unprocessable('NO_CALCULATED_RATING', 'There is no calculated composite rating to override');
      const cfg = await this.ruleSets.load(a.scoring_rule_set_id);
      const valid = valuesOf(cfg, 'COMPOSITE').find((v) => v.code === d.newRating && !v.isNotApplicable);
      if (!valid) throw unprocessable('INVALID_RATING', `"${d.newRating}" is not a valid composite rating`);
      if (d.newRating === a.final_composite_code)
        throw unprocessable('NO_CHANGE', 'The override must differ from the current final rating');
      if (
        await this.db.maybeOne(
          `SELECT 1 FROM composite_overrides WHERE assessment_id=$1 AND status='PENDING'`,
          [id],
        )
      )
        throw conflict('OVERRIDE_PENDING', 'An override is already awaiting approval');
      const needs = await this.settings.get('override.requires_approval');
      const o = await this.db.one(
        `INSERT INTO composite_overrides (assessment_id, old_rating, new_rating, reason, requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [id, a.final_composite_code, d.newRating, d.reason, user.id],
      );
      await this.db.query('UPDATE risk_assessments SET version=version+1, updated_at=now() WHERE id=$1', [
        id,
      ]);
      await this.audit.record({
        action: 'OVERRIDE_REQUESTED',
        entityType: 'risk_assessment',
        entityId: id,
        entityVersion: a.version + 1,
        reason: d.reason,
        before: { finalComposite: a.final_composite_code, calculatedComposite: a.calculated_composite_code },
        after: { requestedRating: d.newRating, requiresApproval: needs },
      });
      if (needs) {
        const steps = await this.approvals.stepsFor('ASSESSMENT', 'COMPOSITE_OVERRIDE');
        await this.approvals.request({
          type: 'COMPOSITE_OVERRIDE',
          subjectId: o.id,
          subjectVersion: a.version + 1,
          entityId: a.entity_id,
          summary: `Approve composite rating override ${a.final_composite_code} → ${d.newRating}`,
          requestedBy: user.id,
          steps,
        });
      } else await this.applyOverride(o.id, user, 'APPROVED');
      return this.get(user, id);
    });
  }

  private async applyOverride(
    overrideId: string,
    actor: AuthUser,
    outcome: 'APPROVED' | 'REJECTED',
    comment?: string,
  ) {
    const o = await this.db.one('SELECT * FROM composite_overrides WHERE id=$1 FOR UPDATE', [overrideId]);
    await this.db.query(
      `UPDATE composite_overrides SET status=$2, decided_by=$3, decided_at=now(), decision_comment=$4 WHERE id=$1`,
      [overrideId, outcome, actor.id, comment ?? null],
    );
    if (outcome === 'APPROVED') {
      await this.db.query(
        `UPDATE composite_overrides SET status='SUPERSEDED' WHERE assessment_id=$1 AND status='APPROVED' AND id <> $2`,
        [o.assessment_id, overrideId],
      );
      await this.db.query(
        `UPDATE risk_assessments SET final_composite_code=$2, version=version+1, updated_at=now() WHERE id=$1`,
        [o.assessment_id, o.new_rating],
      );
    } else
      await this.db.query('UPDATE risk_assessments SET version=version+1, updated_at=now() WHERE id=$1', [
        o.assessment_id,
      ]);
    await this.audit.record({
      action: outcome === 'APPROVED' ? 'OVERRIDE_APPROVED' : 'OVERRIDE_REJECTED',
      entityType: 'risk_assessment',
      entityId: o.assessment_id,
      reason: comment ?? o.reason,
      before: { finalComposite: o.old_rating },
      after: { finalComposite: outcome === 'APPROVED' ? o.new_rating : o.old_rating },
      metadata: { overrideId, requestedBy: o.requested_by },
    });
  }

  // ----------------------------------------------------------------------------------------------- comparison / history
  async compare(user: AuthUser, id: string, otherId: string) {
    const [a, b] = await Promise.all([this.get(user, id), this.get(user, otherId)]);
    if (a.entity_id !== b.entity_id)
      throw unprocessable('DIFFERENT_ENTITIES', 'Only assessments of the same entity can be compared');
    const byCat = (x: any) => new Map(x.items.map((i: any) => [i.category_code, i]));
    const A = byCat(a),
      B = byCat(b);
    const codes = [...new Set([...A.keys(), ...B.keys()])];
    const rows = codes.map((code) => {
      const l: any = A.get(code),
        r: any = B.get(code);
      const pick = (i: any) =>
        i && {
          applicable: i.applicable,
          inherent: i.inherent_code,
          control: i.control_code,
          residual: i.calculated_residual_code,
          inherentRationale: i.inherent_rationale,
          controlRationale: i.control_rationale,
        };
      const left = pick(l),
        right = pick(r);
      return {
        category: (l ?? r).category_name,
        left,
        right,
        changed: JSON.stringify(left) !== JSON.stringify(right),
      };
    });
    const head = (x: any) => ({
      id: x.id,
      revision: x.revision,
      status: x.status,
      cycleYear: x.cycle.year,
      finalComposite: x.final_composite_code,
      calculatedComposite: x.calculated_composite_code,
      score: x.composite_score,
      ruleSet: `${x.ruleSet.name} v${x.ruleSet.version}`,
    });
    return { left: head(a), right: head(b), rows };
  }
}
