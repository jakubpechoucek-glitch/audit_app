import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { hasPermission } from '@audit/authorization';
import { AuditService } from '../audit/audit.service';
import { ApprovalService } from '../approvals/approval.service';
import { AccessService } from '../access/access.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, conflict, notFound, unprocessable } from '../common/errors';
import { safeCell } from '../common/csv';
import { SettingsService } from '../common/settings.service';
import { CyclesService } from '../cycles/cycles.service';
import { DbService } from '../db/db.service';
import { WorkflowService } from '../workflow/workflow.service';

const EDITABLE = ['DRAFT', 'REVISED'];
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
const GENERATABLE_CYCLE_STATUSES = ['CALIBRATION', 'PENDING_APPROVAL', 'APPROVED', 'LOCKED'];
const esc = (v: unknown) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

@Injectable()
export class PlansService implements OnModuleInit {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(CyclesService) private readonly cycles: CyclesService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  onModuleInit() {
    this.approvals.register('PLAN_VERSION', {
      workflow: 'PLAN',
      currentVersion: async (id) =>
        (await this.db.one('SELECT version FROM annual_audit_plan_versions WHERE id=$1', [id])).version,
      sodActors: async (_id, requester) => ({ requester }),
      assertApprovable: async (id) => {
        await this.cycles.assertNotDemoInProduction(await this.cycleIdOf(id));
      },
      onApproved: (id, actor) => this.finishApproval(id, actor),
      onRejected: async (id, actor, comment) => {
        await this.db.query(
          `UPDATE annual_audit_plan_versions SET status='REVIEW', version=version+1, updated_at=now() WHERE id=$1`,
          [id],
        );
        await this.workflow.recordStatus(
          'PLAN',
          id,
          'PENDING_APPROVAL',
          'REVIEW',
          'reject',
          actor.id,
          comment,
        );
        await this.audit.record({
          action: 'PLAN_REJECTED',
          entityType: 'plan_version',
          entityId: id,
          reason: comment,
        });
      },
      link: (id) => `/plans/${id}`,
    });
  }

  private async cycleIdOf(versionId: string): Promise<string> {
    return (
      await this.db.one(
        'SELECT p.cycle_id FROM annual_audit_plan_versions v JOIN annual_audit_plans p ON p.id=v.plan_id WHERE v.id=$1',
        [versionId],
      )
    ).cycle_id;
  }

  private canSeeDrafts(user: AuthUser) {
    return hasPermission(user, 'plan.view.draft');
  }

  /** Loads a plan version the user may see (drafts need plan.view.draft); 404 otherwise. */
  private async loadVersion(user: AuthUser, id: string, lock = false) {
    const v = /^[0-9a-f-]{36}$/i.test(id)
      ? await this.db.maybeOne(
          `SELECT v.*, p.cycle_id, p.name FROM annual_audit_plan_versions v JOIN annual_audit_plans p ON p.id=v.plan_id WHERE v.id=$1${lock ? ' FOR UPDATE OF v' : ''}`,
          [id],
        )
      : null;
    if (!v || !hasPermission(user, 'plan.view')) throw notFound('Plan');
    if (!this.canSeeDrafts(user) && !['APPROVED', 'SUPERSEDED'].includes(v.status)) throw notFound('Plan');
    return v;
  }

  // ------------------------------------------------------------------------------------------------ queries
  async forCycle(user: AuthUser, cycleId: string) {
    const plan = await this.db.maybeOne('SELECT * FROM annual_audit_plans WHERE cycle_id=$1', [cycleId]);
    if (!plan) return null;
    const vis = this.canSeeDrafts(user) ? 'TRUE' : `status IN ('APPROVED','SUPERSEDED')`;
    const versions = await this.db.query(
      `SELECT id, version_no, status, reason, version, created_at, approved_at FROM annual_audit_plan_versions WHERE plan_id=$1 AND ${vis} ORDER BY version_no DESC`,
      [plan.id],
    );
    return { ...plan, versions };
  }

  private itemSelect(user: AuthUser, params: unknown[]) {
    const vis = this.access.entityVisibilitySql(user, params);
    return `SELECT i.*, e.code AS entity_code, ev.name AS entity_name, ev.classification AS entity_classification, dd.name AS department_name, sd.name AS segment_name,
                   ev.previous_audit_date AS entity_previous_audit_date, mu.display_name AS assigned_manager_name, du.display_name AS decided_by_name
              FROM annual_audit_plan_items i JOIN auditable_entities e ON e.id=i.entity_id JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no
              LEFT JOIN departments dd ON dd.id=ev.department_id LEFT JOIN departments sd ON sd.id=ev.segment_id
              LEFT JOIN users mu ON mu.id=i.assigned_manager_id LEFT JOIN users du ON du.id=i.decided_by
             WHERE i.plan_version_id=$1 AND ${vis}`;
  }

  async getVersion(user: AuthUser, id: string) {
    const v = await this.loadVersion(user, id);
    const params: unknown[] = [id];
    const items = await this.db.query(
      `${this.itemSelect(user, params)} ORDER BY coalesce(i.priority, 9), ev.name`,
      params,
    );
    const total = (
      await this.db.one('SELECT count(*)::int AS n FROM annual_audit_plan_items WHERE plan_version_id=$1', [
        id,
      ])
    ).n;
    const cycle = await this.db.one(
      'SELECT c.id, c.year, c.name, c.status, c.is_production, rule.is_demo AS rule_set_is_demo FROM audit_cycles c JOIN scoring_rule_sets rule ON rule.id=c.scoring_rule_set_id WHERE c.id=$1',
      [v.cycle_id],
    );
    return {
      ...v,
      cycle,
      items,
      hiddenItemCount: total - items.length,
      canEdit: EDITABLE.includes(v.status) && hasPermission(user, 'plan.edit'),
      actions: await this.workflow.availableActions('PLAN', v.status, user, {}),
      history: await this.workflow.history('PLAN', id),
      approvals: await this.approvals.forSubject('PLAN_VERSION', id),
      demoRulesWarning: cycle.rule_set_is_demo ? 'DEMO – NOT APPROVED FOR PRODUCTION' : null,
      summary: this.summarise(items, v.capacity_days_by_quarter),
    };
  }

  /** Capacity and coverage figures, computed from the (visible) items. */
  summarise(items: any[], capacity: Record<string, number>) {
    const included = items.filter((i) => i.decision === 'INCLUDED');
    const byQuarter = QUARTERS.map((q) => {
      const rows = included.filter((i) => i.planned_quarter === q);
      const planned = rows.reduce((s, i) => s + Number(i.est_effort_days ?? 0), 0);
      const cap = Number(capacity?.[q] ?? 0);
      return {
        quarter: q,
        audits: rows.length,
        plannedDays: planned,
        capacityDays: cap,
        remainingDays: cap - planned,
        overCapacity: planned > cap,
      };
    });
    const count = (rows: any[], key: (r: any) => string | null | undefined) => {
      const m: Record<string, number> = {};
      for (const r of rows) {
        const k = key(r) ?? 'UNSPECIFIED';
        m[k] = (m[k] ?? 0) + 1;
      }
      return m;
    };
    const rated = items.filter((i) => i.final_composite_code);
    const highRisk = rated.filter((i) => ['HIGH', 'MOD_HIGH'].includes(i.final_composite_code));
    return {
      totalCandidates: items.length,
      included: included.length,
      excluded: items.filter((i) => i.decision === 'EXCLUDED').length,
      pending: items.filter((i) => i.decision === 'PENDING').length,
      unscheduledIncluded: included.filter((i) => !i.planned_quarter).length,
      byQuarter,
      totalPlannedDays: byQuarter.reduce((s, q) => s + q.plannedDays, 0),
      totalCapacityDays: byQuarter.reduce((s, q) => s + q.capacityDays, 0),
      coverageByRating: Object.fromEntries(
        Object.entries(count(rated, (r) => r.final_composite_code)).map(([k, n]) => [
          k,
          { candidates: n, included: included.filter((i) => i.final_composite_code === k).length },
        ]),
      ),
      highRiskCoverage: {
        highRiskCandidates: highRisk.length,
        highRiskIncluded: highRisk.filter((i) => i.decision === 'INCLUDED').length,
        highRiskExcluded: highRisk.filter((i) => i.decision === 'EXCLUDED').length,
      },
      includedByDepartment: count(included, (r) => r.department_name),
      includedByClassification: count(included, (r) => r.classification),
      includedByAuditType: count(included, (r) => r.audit_type),
    };
  }

  coverage(user: AuthUser, id: string) {
    return this.getVersion(user, id).then((v) => ({
      id: v.id,
      status: v.status,
      summary: v.summary,
      hiddenItemCount: v.hiddenItemCount,
    }));
  }

  // ------------------------------------------------------------------------------------------------ commands
  async generate(
    user: AuthUser,
    d: { cycleId: string; name: string; capacityDaysByQuarter?: Record<string, number> },
  ) {
    return this.db.tx(async () => {
      const cycle = await this.db.maybeOne('SELECT * FROM audit_cycles WHERE id=$1', [d.cycleId]);
      if (!cycle) throw notFound('Audit cycle');
      if (!GENERATABLE_CYCLE_STATUSES.includes(cycle.status))
        throw new AppError(
          409,
          'CYCLE_NOT_READY',
          `A plan can be generated once the cycle is in calibration or later (cycle is ${cycle.status})`,
        );
      if (await this.db.maybeOne('SELECT 1 FROM annual_audit_plans WHERE cycle_id=$1', [d.cycleId]))
        throw conflict('PLAN_EXISTS', 'This cycle already has an annual audit plan; revise it instead');
      const approved = await this.db.query(
        `SELECT a.id, a.entity_id, a.entity_version_no, a.final_composite_code, ev.previous_audit_date, ev.audit_frequency_months
           FROM risk_assessments a JOIN auditable_entities e ON e.id=a.entity_id JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no
          WHERE a.cycle_id=$1 AND a.status IN ('APPROVED','LOCKED') AND NOT e.is_archived ORDER BY ev.name`,
        [d.cycleId],
      );
      if (!approved.length)
        throw unprocessable(
          'NO_APPROVED_ASSESSMENTS',
          'The cycle has no approved risk assessments to plan from',
        );
      const rules = await this.settings.get('plan.recommendation_rules');
      const plan = await this.db.one(
        'INSERT INTO annual_audit_plans (cycle_id, name, created_by) VALUES ($1,$2,$3) RETURNING *',
        [d.cycleId, d.name, user.id],
      );
      const ver = await this.db.one(
        `INSERT INTO annual_audit_plan_versions (plan_id, version_no, capacity_days_by_quarter, created_by) VALUES ($1,1,$2,$3) RETURNING *`,
        [plan.id, JSON.stringify(d.capacityDaysByQuarter ?? {}), user.id],
      );
      let recommended = 0;
      for (const a of approved) {
        const reasons: string[] = [];
        if (a.final_composite_code && rules.includeRatings.includes(a.final_composite_code))
          reasons.push(`Final composite rating ${a.final_composite_code}`);
        const months = a.audit_frequency_months ?? rules.cyclicalDefaultMonths;
        const prev = a.previous_audit_date ? new Date(a.previous_audit_date) : null;
        const cutoff = new Date();
        cutoff.setMonth(cutoff.getMonth() - months);
        if (!prev) reasons.push('No previous audit recorded');
        else if (prev < cutoff) reasons.push(`Last audited more than ${months} months ago`);
        if (reasons.length) recommended++;
        await this.db.query(
          `INSERT INTO annual_audit_plan_items (plan_version_id, entity_id, entity_version_no, assessment_id, final_composite_code, recommended, recommendation_reason, previous_audit_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            ver.id,
            a.entity_id,
            a.entity_version_no,
            a.id,
            a.final_composite_code,
            reasons.length > 0,
            reasons.join('; ') || null,
            a.previous_audit_date,
          ],
        );
      }
      await this.workflow.recordStatus('PLAN', ver.id, null, 'DRAFT', 'generate', user.id);
      await this.audit.record({
        action: 'PLAN_GENERATED',
        entityType: 'plan_version',
        entityId: ver.id,
        entityVersion: 1,
        after: { cycleId: d.cycleId, candidates: approved.length, recommended, rules },
      });
      return this.getVersion(user, ver.id);
    });
  }

  async updateItem(user: AuthUser, itemId: string, d: any) {
    return this.db.tx(async () => {
      const it = /^[0-9a-f-]{36}$/i.test(itemId)
        ? await this.db.maybeOne('SELECT * FROM annual_audit_plan_items WHERE id=$1 FOR UPDATE', [itemId])
        : null;
      if (!it) throw notFound('Plan item');
      const v = await this.loadVersion(user, it.plan_version_id);
      if (!(await this.access.canViewEntity(user, it.entity_id))) throw notFound('Plan item');
      if (!EDITABLE.includes(v.status))
        throw new AppError(
          409,
          'PLAN_LOCKED',
          `The plan is ${v.status}; approved or submitted plans cannot be edited in place – create a revision`,
        );
      if (it.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The plan item changed; reload and retry', {
          currentVersion: it.version,
        });
      const map: Record<string, string> = {
        auditType: 'audit_type',
        classification: 'classification',
        priority: 'priority',
        plannedQuarter: 'planned_quarter',
        estStart: 'est_start',
        estEnd: 'est_end',
        estEffortDays: 'est_effort_days',
        assignedManagerId: 'assigned_manager_id',
        assignedTeam: 'assigned_team',
        rationale: 'rationale',
        dependencies: 'dependencies',
        exclusionJustification: 'exclusion_justification',
      };
      const set: string[] = [];
      const vals: unknown[] = [it.id];
      const add = (col: string, val: unknown) => {
        vals.push(val);
        set.push(`${col}=$${vals.length}`);
      };
      for (const [k, col] of Object.entries(map)) if (d[k] !== undefined) add(col, d[k]);
      if (d.requiredSkills !== undefined) add('required_skills', d.requiredSkills);
      if (d.decision !== undefined) {
        add('decision', d.decision);
        add('decided_by', d.decision === 'PENDING' ? null : user.id);
        set.push(d.decision === 'PENDING' ? 'decided_at=NULL' : 'decided_at=now()');
      }
      const newDecision = d.decision ?? it.decision;
      const justification =
        d.exclusionJustification !== undefined ? d.exclusionJustification : it.exclusion_justification;
      if (newDecision === 'EXCLUDED' && !String(justification ?? '').trim())
        throw unprocessable(
          'JUSTIFICATION_REQUIRED',
          'Excluding an entity from the plan requires a justification',
        );
      const start = d.estStart !== undefined ? d.estStart : it.est_start;
      const end = d.estEnd !== undefined ? d.estEnd : it.est_end;
      if (start && end && String(end) < String(start))
        throw unprocessable('INVALID_DATES', 'The planned end date is before the start date');
      if (!set.length) return this.db.one('SELECT * FROM annual_audit_plan_items WHERE id=$1', [it.id]);
      const upd = await this.db.one(
        `UPDATE annual_audit_plan_items SET ${set.join(', ')}, version=version+1, updated_at=now() WHERE id=$1 RETURNING *`,
        vals,
      );
      await this.db.query(
        'UPDATE annual_audit_plan_versions SET version=version+1, updated_at=now() WHERE id=$1',
        [v.id],
      );
      const pick = (r: any) => ({
        decision: r.decision,
        exclusionJustification: r.exclusion_justification,
        plannedQuarter: r.planned_quarter,
        priority: r.priority,
        estEffortDays: r.est_effort_days,
        auditType: r.audit_type,
        classification: r.classification,
      });
      await this.audit.record({
        action:
          d.decision !== undefined && d.decision !== it.decision ? 'PLAN_ITEM_DECISION' : 'PLAN_ITEM_UPDATED',
        entityType: 'plan_item',
        entityId: it.id,
        entityVersion: upd.version,
        reason: d.exclusionJustification ?? d.rationale ?? null,
        before: pick(it),
        after: pick(upd),
        metadata: { planVersionId: v.id, entityId: it.entity_id },
      });
      return upd;
    });
  }

  async updateCapacity(
    user: AuthUser,
    id: string,
    d: { expectedVersion: number; capacityDaysByQuarter: Record<string, number> },
  ) {
    return this.db.tx(async () => {
      const v = await this.loadVersion(user, id, true);
      if (!EDITABLE.includes(v.status))
        throw new AppError(
          409,
          'PLAN_LOCKED',
          `The plan is ${v.status}; capacity can only change in a draft or revision`,
        );
      if (v.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The plan changed; reload and retry', { currentVersion: v.version });
      await this.db.query(
        'UPDATE annual_audit_plan_versions SET capacity_days_by_quarter=$2, version=version+1, updated_at=now() WHERE id=$1',
        [id, JSON.stringify(d.capacityDaysByQuarter)],
      );
      await this.audit.record({
        action: 'PLAN_CAPACITY_UPDATED',
        entityType: 'plan_version',
        entityId: id,
        before: v.capacity_days_by_quarter,
        after: d.capacityDaysByQuarter,
      });
      return this.getVersion(user, id);
    });
  }

  async transition(
    user: AuthUser,
    id: string,
    d: { action: string; comment?: string; expectedVersion: number },
  ) {
    return this.db.tx(async () => {
      const v = await this.loadVersion(user, id, true);
      if (v.version !== d.expectedVersion)
        throw conflict('STALE_VERSION', 'The plan changed; reload and retry', { currentVersion: v.version });
      const t = await this.workflow.evaluate({
        code: 'PLAN',
        action: d.action,
        from: v.status,
        user,
        comment: d.comment,
        actors: { requester: v.submitted_by },
      });
      if (t.to_state === 'REVIEW' || t.creates_approval) {
        const pending = (
          await this.db.one(
            `SELECT count(*)::int AS n FROM annual_audit_plan_items WHERE plan_version_id=$1 AND decision='PENDING'`,
            [id],
          )
        ).n;
        if (pending)
          throw unprocessable(
            'UNDECIDED_ITEMS',
            `${pending} candidate(s) still need an include/exclude decision`,
          );
        const bad = await this.db.query(
          `SELECT e.code FROM annual_audit_plan_items i JOIN auditable_entities e ON e.id=i.entity_id WHERE i.plan_version_id=$1 AND i.decision='INCLUDED' AND (i.planned_quarter IS NULL OR i.est_effort_days IS NULL)`,
          [id],
        );
        if (bad.length)
          throw unprocessable(
            'INCOMPLETE_ITEMS',
            'Included audits need a planned quarter and an effort estimate',
            { entities: bad.map((r) => r.code) },
          );
      }
      const upd = await this.db.one(
        `UPDATE annual_audit_plan_versions SET status=$2, version=version+1, updated_at=now(), submitted_by = CASE WHEN $3 THEN $4::uuid ELSE submitted_by END WHERE id=$1 RETURNING *`,
        [id, t.to_state, t.creates_approval, user.id],
      );
      await this.workflow.recordStatus('PLAN', id, v.status, t.to_state, t.action, user.id, d.comment);
      await this.audit.record({
        action: 'PLAN_TRANSITIONED',
        entityType: 'plan_version',
        entityId: id,
        entityVersion: upd.version,
        reason: d.comment,
        before: { status: v.status },
        after: { status: t.to_state },
        metadata: { action: t.action },
      });
      if (t.creates_approval) {
        const steps = await this.approvals.stepsFor('PLAN', 'PLAN_VERSION');
        await this.approvals.request({
          type: 'PLAN_VERSION',
          subjectId: id,
          subjectVersion: upd.version,
          summary: `Approve annual audit plan "${v.name}" v${v.version_no}`,
          requestedBy: user.id,
          steps,
        });
      }
      return this.getVersion(user, id);
    });
  }

  private async finishApproval(id: string, actor: AuthUser) {
    const v = await this.db.one('SELECT * FROM annual_audit_plan_versions WHERE id=$1', [id]);
    const upd = await this.db.one(
      `UPDATE annual_audit_plan_versions SET status='APPROVED', approved_at=now(), version=version+1, updated_at=now() WHERE id=$1 RETURNING *`,
      [id],
    );
    await this.workflow.recordStatus('PLAN', id, v.status, 'APPROVED', 'approve', actor.id);
    await this.audit.record({
      action: 'PLAN_APPROVED',
      entityType: 'plan_version',
      entityId: id,
      entityVersion: upd.version,
      before: { status: v.status },
      after: { status: 'APPROVED' },
    });
    const old = await this.db.query(
      `UPDATE annual_audit_plan_versions SET status='SUPERSEDED', version=version+1, updated_at=now() WHERE plan_id=$1 AND id<>$2 AND status='APPROVED' RETURNING id`,
      [v.plan_id, id],
    );
    for (const o of old) {
      await this.workflow.recordStatus(
        'PLAN',
        o.id,
        'APPROVED',
        'SUPERSEDED',
        'supersede',
        actor.id,
        `Superseded by version ${v.version_no}`,
      );
      await this.audit.record({
        action: 'PLAN_SUPERSEDED',
        entityType: 'plan_version',
        entityId: o.id,
        metadata: { supersededBy: id },
      });
    }
  }

  /** New editable version (status REVISED) copied from an approved one; requires a reason. */
  async revise(user: AuthUser, id: string, reason: string) {
    return this.db.tx(async () => {
      const v = await this.loadVersion(user, id, true);
      if (v.status !== 'APPROVED')
        throw new AppError(409, 'NOT_APPROVED', 'Only an approved plan version can be revised');
      if (
        await this.db.maybeOne(
          `SELECT 1 FROM annual_audit_plan_versions WHERE plan_id=$1 AND status IN ('DRAFT','REVIEW','PENDING_APPROVAL','REVISED')`,
          [v.plan_id],
        )
      )
        throw conflict('REVISION_IN_PROGRESS', 'A revision of this plan is already in progress');
      const next = (
        await this.db.one('SELECT max(version_no)+1 AS n FROM annual_audit_plan_versions WHERE plan_id=$1', [
          v.plan_id,
        ])
      ).n;
      const nv = await this.db.one(
        `INSERT INTO annual_audit_plan_versions (plan_id, version_no, status, reason, capacity_days_by_quarter, created_by) VALUES ($1,$2,'REVISED',$3,$4,$5) RETURNING *`,
        [v.plan_id, next, reason, JSON.stringify(v.capacity_days_by_quarter), user.id],
      );
      await this.db.query(
        `INSERT INTO annual_audit_plan_items (plan_version_id, entity_id, entity_version_no, assessment_id, final_composite_code, recommended, recommendation_reason, decision, decided_by, decided_at, exclusion_justification, audit_type, classification, priority, planned_quarter, est_start, est_end, est_effort_days, required_skills, assigned_manager_id, assigned_team, rationale, previous_audit_date, dependencies)
         SELECT $2, entity_id, entity_version_no, assessment_id, final_composite_code, recommended, recommendation_reason, decision, decided_by, decided_at, exclusion_justification, audit_type, classification, priority, planned_quarter, est_start, est_end, est_effort_days, required_skills, assigned_manager_id, assigned_team, rationale, previous_audit_date, dependencies
           FROM annual_audit_plan_items WHERE plan_version_id=$1`,
        [id, nv.id],
      );
      await this.workflow.recordStatus('PLAN', nv.id, null, 'REVISED', 'revise', user.id, reason);
      await this.audit.record({
        action: 'PLAN_REVISION_CREATED',
        entityType: 'plan_version',
        entityId: nv.id,
        entityVersion: 1,
        reason,
        metadata: { basedOn: id, versionNo: next },
      });
      return this.getVersion(user, nv.id);
    });
  }

  async compare(user: AuthUser, id: string, otherId: string) {
    const [a, b] = await Promise.all([this.getVersion(user, id), this.getVersion(user, otherId)]);
    if (a.plan_id !== b.plan_id)
      throw unprocessable('DIFFERENT_PLANS', 'Only versions of the same plan can be compared');
    const A = new Map(a.items.map((i: any) => [i.entity_id, i]));
    const B = new Map(b.items.map((i: any) => [i.entity_id, i]));
    const fields = [
      'decision',
      'planned_quarter',
      'priority',
      'est_effort_days',
      'audit_type',
      'classification',
      'assigned_manager_id',
    ] as const;
    const rows = [...new Set([...A.keys(), ...B.keys()])].map((eid) => {
      const x: any = A.get(eid);
      const y: any = B.get(eid);
      const changes = fields
        .filter((f) => String(x?.[f] ?? '') !== String(y?.[f] ?? ''))
        .map((f) => ({ field: f, from: y?.[f] ?? null, to: x?.[f] ?? null }));
      return {
        entity_id: eid,
        entity_code: (x ?? y).entity_code,
        entity_name: (x ?? y).entity_name,
        change: !y ? 'ADDED' : !x ? 'REMOVED' : changes.length ? 'CHANGED' : 'UNCHANGED',
        changes,
      };
    });
    return {
      version: { id: a.id, versionNo: a.version_no, status: a.status },
      base: { id: b.id, versionNo: b.version_no, status: b.status },
      rows,
      changed: rows.filter((r) => r.change !== 'UNCHANGED').length,
    };
  }

  async export(user: AuthUser, id: string, format: 'xlsx' | 'html') {
    if (!hasPermission(user, 'plan.export')) throw notFound('Plan');
    const v = await this.getVersion(user, id);
    const included = v.items.filter((i: any) => i.decision === 'INCLUDED');
    const watermark = v.status === 'APPROVED' ? null : `${v.status} – NOT APPROVED`;
    const warn = v.demoRulesWarning;
    const cols = [
      'Code',
      'Auditable Entity',
      'Department',
      'Final Rating',
      'Audit Type',
      'Classification',
      'Priority',
      'Quarter',
      'Effort (days)',
      'Manager',
      'Team',
      'Required Skills',
      'Rationale',
    ];
    const row = (i: any) => [
      i.entity_code,
      i.entity_name,
      i.department_name,
      i.final_composite_code,
      i.audit_type,
      i.classification,
      i.priority,
      i.planned_quarter,
      i.est_effort_days == null ? null : Number(i.est_effort_days),
      i.assigned_manager_name,
      i.assigned_team,
      (i.required_skills ?? []).join('; '),
      i.rationale,
    ];
    await this.audit.record({
      action: 'PLAN_EXPORTED',
      entityType: 'plan_version',
      entityId: id,
      metadata: {
        format,
        rows: included.length,
        planStatus: v.status,
        hiddenItemCount: v.hiddenItemCount,
        demoRules: !!warn,
      },
    });
    const title = `${v.name} – v${v.version_no} (${v.cycle.year})`;
    if (format === 'html') {
      const q = v.summary.byQuarter
        .map(
          (x: any) =>
            `<tr><td>${x.quarter}</td><td>${x.audits}</td><td>${x.plannedDays}</td><td>${x.capacityDays}</td></tr>`,
        )
        .join('');
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:12px Arial,sans-serif;margin:24px}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #999;padding:4px 6px;text-align:left}th{background:#eee}.wm{color:#b00;font-weight:bold}@page{size:A4 landscape;margin:12mm}</style></head><body>
<h1>${esc(title)}</h1><p>Status: <b>${esc(v.status)}</b>${v.approved_at ? ` · approved ${esc(new Date(v.approved_at).toISOString())}` : ''}</p>
${watermark ? `<p class="wm">${esc(watermark)}</p>` : ''}${warn ? `<p class="wm">${esc(warn)}</p>` : ''}
<h2>Capacity by quarter</h2><table><tr><th>Quarter</th><th>Audits</th><th>Planned days</th><th>Capacity days</th></tr>${q}</table>
<h2>Planned audits (${included.length})</h2><table><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>${included
        .map(
          (i: any) =>
            `<tr>${row(i)
              .map((c) => `<td>${esc(c)}</td>`)
              .join('')}</tr>`,
        )
        .join('')}</table>
<p>Generated by the Internal Audit Management Platform. Classification: internal.</p></body></html>`;
      return { buffer: Buffer.from(html, 'utf8'), mime: 'text/html; charset=utf-8', ext: 'html' };
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Annual Plan');
    ws.addRow([title]).font = { bold: true, size: 14 };
    if (watermark) ws.addRow([watermark]).font = { bold: true, color: { argb: 'FFBB0000' } };
    if (warn) ws.addRow([warn]).font = { bold: true, color: { argb: 'FFBB0000' } };
    ws.addRow([]);
    const hdr = ws.addRow(cols);
    hdr.font = { bold: true };
    for (const i of included) ws.addRow(row(i).map((c) => safeCell(c ?? '')));
    ws.columns.forEach((c) => (c.width = 22));
    const cs = wb.addWorksheet('Capacity');
    cs.addRow(['Quarter', 'Audits', 'Planned days', 'Capacity days', 'Remaining']).font = { bold: true };
    for (const q of v.summary.byQuarter)
      cs.addRow([q.quarter, q.audits, q.plannedDays, q.capacityDays, q.remainingDays]);
    return {
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }
}
