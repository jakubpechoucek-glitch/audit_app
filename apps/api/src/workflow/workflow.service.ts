import { Inject, Injectable } from '@nestjs/common';
import { hasPermission, type Permission } from '@audit/authorization';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { currentContext } from '../common/context';
import { AppError, forbidden } from '../common/errors';
import { SettingsService } from '../common/settings.service';
import { DbService } from '../db/db.service';

export type WorkflowCode = 'ASSESSMENT' | 'CYCLE' | 'PLAN';
export interface TransitionRow {
  action: string;
  from_state: string;
  to_state: string;
  required_permission: string | null;
  requires_comment: boolean;
  creates_approval: boolean;
  via_approval: boolean;
  sod_forbidden_actors: string[];
}

/** Data-driven state machine: transitions, permissions, comment rules and SoD come from workflow_transitions. */
@Injectable()
export class WorkflowService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async from(code: WorkflowCode, state: string): Promise<TransitionRow[]> {
    return this.db.query(
      `SELECT t.action, t.from_state, t.to_state, t.required_permission, t.requires_comment, t.creates_approval, t.via_approval, t.sod_forbidden_actors
         FROM workflow_transitions t JOIN workflow_definitions d ON d.id = t.definition_id AND d.is_active
        WHERE d.code = $1 AND t.from_state = $2 ORDER BY t.action`,
      [code, state],
    );
  }

  async definition(code: WorkflowCode) {
    const def = await this.db.one(
      'SELECT id, code, version, description FROM workflow_definitions WHERE code = $1 AND is_active',
      [code],
    );
    const transitions = await this.db.query(
      'SELECT action, from_state, to_state, required_permission, requires_comment, creates_approval, via_approval, sod_forbidden_actors FROM workflow_transitions WHERE definition_id = $1 ORDER BY from_state, action',
      [def.id],
    );
    const steps = await this.db.query(
      'SELECT subject_type, step_no, name, required_permission FROM workflow_approval_steps WHERE definition_id = $1 ORDER BY step_no',
      [def.id],
    );
    return { ...def, transitions, approvalSteps: steps };
  }

  /** Actions the user could attempt now (UI affordance only – the API re-validates on execution). */
  async availableActions(
    code: WorkflowCode,
    state: string,
    user: AuthUser,
    actors: Record<string, string | null> = {},
  ) {
    const policy = await this.settings.get('sod.policy');
    return (await this.from(code, state))
      .filter((t) => !t.via_approval)
      .map((t) => ({
        action: t.action,
        to: t.to_state,
        requiresComment: t.requires_comment,
        allowed:
          (!t.required_permission || hasPermission(user, t.required_permission as Permission)) &&
          !(policy.enabled && t.sod_forbidden_actors.some((k) => actors[k] && actors[k] === user.id)),
      }));
  }

  /** Validates and returns the target state; the caller persists the change in the same transaction. */
  async evaluate(opts: {
    code: WorkflowCode;
    action: string;
    from: string;
    user: AuthUser;
    comment?: string;
    actors?: Record<string, string | null>;
    system?: boolean;
  }): Promise<TransitionRow> {
    const options = await this.from(opts.code, opts.from);
    const t = options.find((x) => x.action === opts.action);
    if (!t) {
      throw new AppError(
        409,
        'INVALID_TRANSITION',
        `Action "${opts.action}" is not allowed from state ${opts.from}`,
        { allowed: options.filter((o) => !o.via_approval).map((o) => o.action) },
      );
    }
    if (t.via_approval && !opts.system)
      throw new AppError(
        409,
        'APPROVAL_REQUIRED',
        `"${opts.action}" can only be performed through the approval inbox`,
      );
    if (
      !opts.system &&
      t.required_permission &&
      !hasPermission(opts.user, t.required_permission as Permission)
    ) {
      await this.audit.record({
        action: 'AUTHZ_DENIED',
        metadata: { workflow: opts.code, transition: opts.action, missing: [t.required_permission] },
        detached: true,
      });
      throw forbidden();
    }
    if (t.requires_comment && !opts.comment?.trim())
      throw new AppError(422, 'COMMENT_REQUIRED', `A comment is required for "${opts.action}"`);
    const policy = await this.settings.get('sod.policy');
    if (policy.enabled && !opts.system) {
      for (const k of t.sod_forbidden_actors) {
        if (opts.actors?.[k] && opts.actors[k] === opts.user.id) {
          await this.audit.record({
            action: 'SOD_VIOLATION_BLOCKED',
            metadata: { workflow: opts.code, transition: opts.action, conflictingRole: k },
            detached: true,
          });
          throw new AppError(
            403,
            'SOD_VIOLATION',
            `Segregation of duties: you acted as ${k} on this record and cannot perform "${opts.action}"`,
          );
        }
      }
    }
    return t;
  }

  async recordStatus(
    subjectType: string,
    subjectId: string,
    from: string | null,
    to: string,
    action: string,
    actorId: string | null,
    comment?: string | null,
  ) {
    await this.db.query(
      `INSERT INTO status_history (subject_type, subject_id, from_status, to_status, action, actor_id, comment, correlation_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [subjectType, subjectId, from, to, action, actorId, comment ?? null, currentContext().correlationId],
    );
  }
  history(subjectType: string, subjectId: string) {
    return this.db.query(
      `SELECT h.id::text, h.from_status, h.to_status, h.action, h.comment, h.occurred_at, h.actor_id, u.display_name AS actor_name
         FROM status_history h LEFT JOIN users u ON u.id = h.actor_id WHERE h.subject_type = $1 AND h.subject_id = $2 ORDER BY h.id`,
      [subjectType, subjectId],
    );
  }
}
