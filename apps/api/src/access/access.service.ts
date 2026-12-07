import { Inject, Injectable } from '@nestjs/common';
import {
  decideEntityAccess,
  entityVisibilityRule,
  hasPermission,
  type Classification,
} from '@audit/authorization';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { notFound } from '../common/errors';
import { DbService } from '../db/db.service';

const ASSESSMENT_FINAL_STATUSES = ['APPROVED', 'LOCKED', 'SUPERSEDED'];

@Injectable()
export class AccessService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * SQL predicate equivalent to decideEntityAccess() for list queries.
   * `e` = auditable_entities alias, `ev` = current auditable_entity_versions alias. Parameters are appended to `params`.
   */
  entityVisibilitySql(user: AuthUser, params: unknown[], e = 'e', ev = 'ev'): string {
    const rule = entityVisibilityRule({
      id: user.id,
      departmentId: user.departmentId,
      permissions: user.permissions,
    });
    if (rule.mode === 'none') return 'FALSE';
    params.push(user.id);
    const uid = `$${params.length}`;
    params.push(user.departmentId);
    const dept = `$${params.length}::uuid`;
    const ownerOrDeptOrGrant = `(${ev}.owner_user_id = ${uid}::uuid
      OR (${dept} IS NOT NULL AND (${ev}.department_id = ${dept} OR ${ev}.segment_id = ${dept} OR ${dept} = ANY(${ev}.related_department_ids)))
      OR EXISTS (SELECT 1 FROM resource_access_grants g WHERE g.user_id = ${uid}::uuid AND g.resource_type = 'ENTITY' AND g.resource_id = ${e}.id
                  AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())))`;
    if (rule.mode === 'own') return ownerOrDeptOrGrant;
    params.push(rule.classifications);
    return `(${ev}.classification = ANY($${params.length}::text[]) OR ${ownerOrDeptOrGrant})`;
  }

  async entityFacts(user: AuthUser, entityId: string) {
    const r = await this.db.maybeOne(
      `SELECT e.id, e.code, e.is_archived, e.current_version_no, ev.classification, ev.owner_user_id, ev.name,
              array_remove(ARRAY[ev.department_id, ev.segment_id] || ev.related_department_ids, NULL) AS department_ids,
              EXISTS (SELECT 1 FROM resource_access_grants g WHERE g.user_id = $2 AND g.resource_type = 'ENTITY' AND g.resource_id = e.id
                       AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())) AS has_grant
         FROM auditable_entities e JOIN auditable_entity_versions ev ON ev.entity_id = e.id AND ev.version_no = e.current_version_no
        WHERE e.id = $1`,
      [entityId, user.id],
    );
    return r;
  }

  /**
   * Resource-level check. Unknown and forbidden records are indistinguishable to the caller (404) so that the
   * existence of a restricted entity is not leaked; the denial itself is written to the audit log.
   */
  async assertEntityVisible(user: AuthUser, entityId: string, opts: { logRead?: boolean } = {}) {
    const f = entityId.match(/^[0-9a-f-]{36}$/i) ? await this.entityFacts(user, entityId) : null;
    const decision = f
      ? decideEntityAccess(
          { id: user.id, departmentId: user.departmentId, permissions: user.permissions },
          {
            entityId,
            classification: f.classification as Classification,
            ownerUserId: f.owner_user_id,
            departmentIds: f.department_ids,
            hasGrant: f.has_grant,
          },
        )
      : ({ allowed: false, reason: 'not found' } as const);
    if (!f || !decision.allowed) {
      if (f)
        await this.audit.record({
          action: 'AUTHZ_DENIED',
          entityType: 'auditable_entity',
          entityId,
          metadata: { reason: (decision as any).reason },
          detached: true,
        });
      throw notFound('Auditable entity');
    }
    if (opts.logRead && f.classification !== 'INTERNAL') {
      await this.audit.record({
        action: 'READ_SENSITIVE',
        entityType: 'auditable_entity',
        entityId,
        metadata: { classification: f.classification, via: (decision as any).via },
      });
    }
    return f;
  }

  async canViewEntity(user: AuthUser, entityId: string): Promise<boolean> {
    const f = await this.entityFacts(user, entityId);
    if (!f) return false;
    return decideEntityAccess(
      { id: user.id, departmentId: user.departmentId, permissions: user.permissions },
      {
        entityId,
        classification: f.classification,
        ownerUserId: f.owner_user_id,
        departmentIds: f.department_ids,
        hasGrant: f.has_grant,
      },
    ).allowed;
  }

  /** Assessments follow entity visibility; users without `assessment.view.wip` only see approved results. */
  async assertAssessmentVisible(user: AuthUser, assessmentId: string, opts: { logRead?: boolean } = {}) {
    if (!hasPermission(user, 'assessment.view')) throw notFound('Assessment');
    const a = assessmentId.match(/^[0-9a-f-]{36}$/i)
      ? await this.db.maybeOne('SELECT * FROM risk_assessments WHERE id = $1', [assessmentId])
      : null;
    if (!a) throw notFound('Assessment');
    if (!hasPermission(user, 'assessment.view.wip') && !ASSESSMENT_FINAL_STATUSES.includes(a.status))
      throw notFound('Assessment');
    try {
      await this.assertEntityVisible(user, a.entity_id, opts);
    } catch {
      throw notFound('Assessment');
    }
    return a;
  }

  /** Restricts list queries on assessments by status for users who may not see work in progress. */
  assessmentStatusSql(user: AuthUser, alias = 'a'): string {
    return hasPermission(user, 'assessment.view.wip')
      ? 'TRUE'
      : `${alias}.status IN ('APPROVED','LOCKED','SUPERSEDED')`;
  }
}
