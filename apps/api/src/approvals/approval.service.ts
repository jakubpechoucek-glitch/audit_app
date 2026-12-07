import { Inject, Injectable } from '@nestjs/common';
import { hasPermission, type Permission } from '@audit/authorization';
import type { SubjectType } from '@audit/contracts';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, forbidden, notFound } from '../common/errors';
import { SettingsService } from '../common/settings.service';
import { DbService } from '../db/db.service';
import { NotificationService } from '../notifications/notification.service';

export interface ApprovalSubjectHandler {
  workflow: 'ASSESSMENT' | 'CYCLE' | 'PLAN' | null; // approval-step definition source
  currentVersion(id: string): Promise<number>;
  /** user ids the approver must differ from (assessor, requester, ...) when the SoD policy is on */
  sodActors(
    id: string,
    requestedBy: string,
  ): Promise<{ assessor?: string | null; reviewer?: string | null; requester?: string | null }>;
  /** Throws if approval is currently blocked (e.g. demo scoring rules in a production cycle). */
  assertApprovable(id: string): Promise<void>;
  onApproved(id: string, actor: AuthUser): Promise<void>;
  onRejected(id: string, actor: AuthUser, comment: string): Promise<void>;
  link(id: string): string;
}

@Injectable()
export class ApprovalService {
  private readonly handlers = new Map<SubjectType, ApprovalSubjectHandler>();
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  register(type: SubjectType, h: ApprovalSubjectHandler) {
    this.handlers.set(type, h);
  }
  private handler(type: SubjectType) {
    const h = this.handlers.get(type);
    if (!h) throw new Error(`No approval handler for ${type}`);
    return h;
  }

  async request(p: {
    type: SubjectType;
    subjectId: string;
    subjectVersion: number;
    entityId?: string | null;
    summary: string;
    requestedBy: string;
    steps: Array<{ name: string; permission: string }>;
  }) {
    await this.handler(p.type).assertApprovable(p.subjectId);
    const req = await this.db.one(
      `INSERT INTO approval_requests (subject_type, subject_id, subject_version, entity_id, summary, requested_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [p.type, p.subjectId, p.subjectVersion, p.entityId ?? null, p.summary, p.requestedBy],
    );
    let n = 1;
    for (const s of p.steps)
      await this.db.query(
        'INSERT INTO approval_steps (request_id, step_no, name, required_permission) VALUES ($1,$2,$3,$4)',
        [req.id, n++, s.name, s.permission],
      );
    await this.audit.record({
      action: 'APPROVAL_REQUESTED',
      entityType: 'approval_request',
      entityId: req.id,
      after: {
        subjectType: p.type,
        subjectId: p.subjectId,
        subjectVersion: p.subjectVersion,
        steps: p.steps.length,
      },
      entityVersion: p.subjectVersion,
    });
    if (p.steps[0])
      await this.notifications.notifyPermission(
        p.steps[0].permission,
        { kind: 'APPROVAL_REQUESTED', title: 'Approval requested', body: p.summary, link: '/approvals' },
        [p.requestedBy],
      );
    return req;
  }

  async cancelPending(type: SubjectType, subjectId: string) {
    await this.db.query(
      `UPDATE approval_requests SET status='CANCELLED', completed_at=now() WHERE subject_type=$1 AND subject_id=$2 AND status='PENDING'`,
      [type, subjectId],
    );
  }

  /** Pending steps the user may act on right now (permission + SoD + entity visibility handled by caller via SQL filter). */
  async inbox(user: AuthUser, visibilitySql: string, params: unknown[]) {
    const perms = [...user.permissions];
    const rows = await this.db.query(
      `SELECT r.id AS request_id, r.subject_type, r.subject_id, r.subject_version, r.summary, r.requested_at, r.entity_id, r.requested_by, ru.display_name AS requested_by_name,
              s.id AS step_id, s.step_no, s.name AS step_name, s.required_permission
         FROM approval_requests r
         JOIN approval_steps s ON s.request_id = r.id AND s.status = 'PENDING'
         JOIN users ru ON ru.id = r.requested_by
         LEFT JOIN auditable_entities e ON e.id = r.entity_id
         LEFT JOIN auditable_entity_versions ev ON ev.entity_id = e.id AND ev.version_no = e.current_version_no
        WHERE r.status = 'PENDING'
          AND s.step_no = (SELECT min(step_no) FROM approval_steps WHERE request_id = r.id AND status = 'PENDING')
          AND s.required_permission = ANY($${params.length + 1}::text[])
          AND (r.entity_id IS NULL OR ${visibilitySql})
        ORDER BY r.requested_at`,
      [...params, perms],
    );
    const policy = await this.settings.get('sod.policy');
    const out = [];
    for (const r of rows) {
      const actors = await this.handler(r.subject_type).sodActors(r.subject_id, r.requested_by);
      const conflict = policy.enabled && this.sodConflict(policy, actors, user.id);
      out.push({
        ...r,
        canDecide: !conflict,
        blockedReason: conflict ? `Segregation of duties: you were involved as ${conflict}` : null,
        link: this.handler(r.subject_type).link(r.subject_id),
      });
    }
    return out;
  }

  private sodConflict(
    policy: any,
    a: { assessor?: string | null; reviewer?: string | null; requester?: string | null },
    uid: string,
  ): string | null {
    if (policy.approverNotAssessor && a.assessor === uid) return 'assessor';
    if (policy.approverNotReviewer && a.reviewer === uid) return 'reviewer';
    if (policy.approverNotRequester && a.requester === uid) return 'requester';
    return null;
  }

  async decide(
    user: AuthUser,
    requestId: string,
    stepId: string,
    d: { decision: 'APPROVE' | 'REJECT'; comment?: string; expectedSubjectVersion: number },
  ) {
    return this.db.tx(async () => {
      const req = await this.db.maybeOne('SELECT * FROM approval_requests WHERE id = $1 FOR UPDATE', [
        requestId,
      ]);
      if (!req) throw notFound('Approval request');
      const h = this.handler(req.subject_type);
      if (req.status !== 'PENDING')
        throw new AppError(409, 'APPROVAL_NOT_PENDING', `Approval request is already ${req.status}`);
      const step = await this.db.maybeOne('SELECT * FROM approval_steps WHERE id = $1 AND request_id = $2', [
        stepId,
        requestId,
      ]);
      if (!step) throw notFound('Approval step');
      const next = await this.db.one(
        `SELECT min(step_no) AS n FROM approval_steps WHERE request_id = $1 AND status = 'PENDING'`,
        [requestId],
      );
      if (step.status !== 'PENDING' || step.step_no !== next.n)
        throw new AppError(409, 'STEP_NOT_ACTIVE', 'This approval step is not the active step');
      if (!hasPermission(user, step.required_permission as Permission)) {
        await this.audit.record({
          action: 'AUTHZ_DENIED',
          entityType: 'approval_request',
          entityId: requestId,
          metadata: { missing: [step.required_permission] },
          detached: true,
        });
        throw forbidden();
      }
      // Stale-approval protection: the approver must have seen exactly the version that was submitted.
      const current = await h.currentVersion(req.subject_id);
      if (d.expectedSubjectVersion !== req.subject_version || current !== req.subject_version) {
        throw new AppError(
          409,
          'STALE_APPROVAL',
          'The record changed after the approval was requested; reload and review the current version',
          { requested: req.subject_version, current, seen: d.expectedSubjectVersion },
        );
      }
      const policy = await this.settings.get('sod.policy');
      if (policy.enabled) {
        const conflict = this.sodConflict(
          policy,
          await h.sodActors(req.subject_id, req.requested_by),
          user.id,
        );
        if (conflict) {
          await this.audit.record({
            action: 'SOD_VIOLATION_BLOCKED',
            entityType: 'approval_request',
            entityId: requestId,
            metadata: { conflictingRole: conflict, subjectType: req.subject_type },
            detached: true,
          });
          throw new AppError(
            403,
            'SOD_VIOLATION',
            `Segregation of duties: you were involved as ${conflict} and cannot approve this`,
          );
        }
      }
      if (d.decision === 'REJECT' && !d.comment?.trim())
        throw new AppError(422, 'COMMENT_REQUIRED', 'A comment is required to reject');
      if (d.decision === 'APPROVE') await h.assertApprovable(req.subject_id);

      await this.db.query(
        'INSERT INTO approval_decisions (step_id, request_id, decided_by, decision, comment, subject_version_seen) VALUES ($1,$2,$3,$4,$5,$6)',
        [stepId, requestId, user.id, d.decision, d.comment ?? null, d.expectedSubjectVersion],
      );
      await this.db.query(`UPDATE approval_steps SET status = $2, decided_at = now() WHERE id = $1`, [
        stepId,
        d.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      ]);
      await this.audit.record({
        action: d.decision === 'APPROVE' ? 'APPROVAL_STEP_APPROVED' : 'APPROVAL_STEP_REJECTED',
        entityType: 'approval_request',
        entityId: requestId,
        entityVersion: req.subject_version,
        reason: d.comment ?? null,
        metadata: { subjectType: req.subject_type, subjectId: req.subject_id, step: step.step_no },
      });

      if (d.decision === 'REJECT') {
        await this.db.query(
          `UPDATE approval_requests SET status='REJECTED', completed_at=now() WHERE id=$1`,
          [requestId],
        );
        await h.onRejected(req.subject_id, user, d.comment!);
        await this.notifications.notify([req.requested_by], {
          kind: 'APPROVAL_REJECTED',
          title: 'Approval rejected',
          body: d.comment,
          link: h.link(req.subject_id),
        });
        return { status: 'REJECTED' as const };
      }
      const left = await this.db.one(
        `SELECT count(*)::int AS n FROM approval_steps WHERE request_id = $1 AND status = 'PENDING'`,
        [requestId],
      );
      if (left.n === 0) {
        await this.db.query(
          `UPDATE approval_requests SET status='APPROVED', completed_at=now() WHERE id=$1`,
          [requestId],
        );
        await h.onApproved(req.subject_id, user);
        await this.notifications.notify([req.requested_by], {
          kind: 'APPROVAL_APPROVED',
          title: 'Approved',
          body: req.summary,
          link: h.link(req.subject_id),
        });
        return { status: 'APPROVED' as const };
      }
      const nxt = await this.db.one(
        `SELECT required_permission FROM approval_steps WHERE request_id=$1 AND status='PENDING' ORDER BY step_no LIMIT 1`,
        [requestId],
      );
      await this.notifications.notifyPermission(
        nxt.required_permission,
        { kind: 'APPROVAL_REQUESTED', title: 'Approval requested', body: req.summary, link: '/approvals' },
        [user.id],
      );
      return { status: 'PENDING' as const };
    });
  }

  async stepsFor(code: 'ASSESSMENT' | 'CYCLE' | 'PLAN', subjectType: SubjectType) {
    const rows = await this.db.query(
      `SELECT s.name, s.required_permission AS permission FROM workflow_approval_steps s JOIN workflow_definitions d ON d.id = s.definition_id AND d.is_active
        WHERE d.code = $1 AND s.subject_type = $2 ORDER BY s.step_no`,
      [code, subjectType],
    );
    if (!rows.length)
      throw new AppError(500, 'WORKFLOW_MISCONFIGURED', `No approval steps configured for ${subjectType}`);
    return rows as Array<{ name: string; permission: string }>;
  }

  async forSubject(type: SubjectType, id: string) {
    const reqs = await this.db.query(
      'SELECT * FROM approval_requests WHERE subject_type = $1 AND subject_id = $2 ORDER BY requested_at',
      [type, id],
    );
    for (const r of reqs) {
      r.steps = await this.db.query(
        `SELECT s.step_no, s.name, s.status, s.decided_at, d.decision, d.comment, d.decided_by, u.display_name AS decided_by_name
           FROM approval_steps s LEFT JOIN approval_decisions d ON d.step_id = s.id LEFT JOIN users u ON u.id = d.decided_by WHERE s.request_id = $1 ORDER BY s.step_no`,
        [r.id],
      );
    }
    return reqs;
  }
}
