import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { SessionService } from '../auth/session.service';
import { AppError, conflict, notFound, unprocessable } from '../common/errors';
import { DbService } from '../db/db.service';

const UUID = /^[0-9a-f-]{36}$/i;

@Injectable()
export class AdminService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  // ----------------------------------------------------------------------------------------------- users
  async listUsers(q: { q?: string; active?: boolean }) {
    const params: unknown[] = [];
    const w = ['TRUE'];
    if (q.q) {
      params.push(`%${q.q.toLowerCase()}%`);
      w.push(`(lower(u.email) LIKE $${params.length} OR lower(u.display_name) LIKE $${params.length})`);
    }
    if (q.active !== undefined) {
      params.push(q.active);
      w.push(`u.is_active = $${params.length}`);
    }
    return this.db.query(
      `SELECT u.id, u.email, u.display_name, u.is_active, u.is_dev_user, u.department_id, d.name AS department_name, u.last_login_at, u.created_at,
              coalesce((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS roles
         FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE ${w.join(' AND ')} ORDER BY u.display_name LIMIT 500`,
      params,
    );
  }

  async createUser(
    actor: AuthUser,
    d: { email: string; displayName: string; departmentId?: string | null; timezone: string },
  ) {
    return this.db.tx(async () => {
      if (await this.db.maybeOne('SELECT 1 FROM users WHERE lower(email)=lower($1)', [d.email]))
        throw conflict('USER_EXISTS', 'A user with this e-mail already exists');
      const u = await this.db.one(
        'INSERT INTO users (email, display_name, department_id, timezone) VALUES ($1,$2,$3,$4) RETURNING id, email, display_name, is_active',
        [d.email, d.displayName, d.departmentId ?? null, d.timezone],
      );
      await this.audit.record({
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: u.id,
        after: { email: d.email, roles: [] },
      });
      return { ...u, roles: [] };
    });
  }

  async updateUser(
    actor: AuthUser,
    id: string,
    d: { displayName?: string; departmentId?: string | null; timezone?: string; isActive?: boolean },
  ) {
    return this.db.tx(async () => {
      const u = UUID.test(id)
        ? await this.db.maybeOne('SELECT * FROM users WHERE id=$1 FOR UPDATE', [id])
        : null;
      if (!u) throw notFound('User');
      if (d.isActive === false && u.id === actor.id)
        throw unprocessable('SELF_DEACTIVATION', 'You cannot deactivate your own account');
      if (d.isActive === false) await this.assertNotLastAdmin(id);
      const upd = await this.db.one(
        `UPDATE users SET display_name=coalesce($2,display_name), department_id = CASE WHEN $3::boolean THEN $4::uuid ELSE department_id END, timezone=coalesce($5,timezone), is_active=coalesce($6,is_active), updated_at=now() WHERE id=$1 RETURNING id, email, display_name, department_id, is_active`,
        [
          id,
          d.displayName ?? null,
          d.departmentId !== undefined,
          d.departmentId ?? null,
          d.timezone ?? null,
          d.isActive ?? null,
        ],
      );
      let revoked = 0;
      if (d.isActive === false) revoked = await this.sessions.revokeAllForUser(id, 'user deactivated');
      await this.audit.record({
        action:
          d.isActive === false
            ? 'USER_DEACTIVATED'
            : d.isActive === true && !u.is_active
              ? 'USER_REACTIVATED'
              : 'USER_UPDATED',
        entityType: 'user',
        entityId: id,
        before: { displayName: u.display_name, departmentId: u.department_id, isActive: u.is_active },
        after: { displayName: upd.display_name, departmentId: upd.department_id, isActive: upd.is_active },
        metadata: { sessionsRevoked: revoked },
      });
      return upd;
    });
  }

  private async assertNotLastAdmin(userId: string) {
    const left = await this.db.one(
      `SELECT count(DISTINCT u.id)::int AS n FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
        WHERE r.code='SYSTEM_ADMIN' AND u.is_active AND u.id <> $1 AND NOT u.is_dev_user`,
      [userId],
    );
    const isAdmin = await this.db.maybeOne(
      `SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 AND r.code='SYSTEM_ADMIN'`,
      [userId],
    );
    if (
      isAdmin &&
      left.n === 0 &&
      (await this.db.one(`SELECT count(*)::int AS n FROM users WHERE is_dev_user`)).n === 0
    )
      throw unprocessable('LAST_ADMIN', 'This would remove the last active system administrator');
  }

  async setRoles(actor: AuthUser, id: string, roleCodes: string[]) {
    if (id === actor.id)
      throw new AppError(403, 'SELF_ROLE_CHANGE', 'You cannot change your own roles (segregation of duties)');
    return this.db.tx(async () => {
      const u = UUID.test(id)
        ? await this.db.maybeOne('SELECT id, email FROM users WHERE id=$1 FOR UPDATE', [id])
        : null;
      if (!u) throw notFound('User');
      const roles = await this.db.query('SELECT id, code FROM roles WHERE code = ANY($1::text[])', [
        roleCodes,
      ]);
      const unknown = roleCodes.filter((c) => !roles.some((r) => r.code === c));
      if (unknown.length) throw unprocessable('UNKNOWN_ROLE', `Unknown role(s): ${unknown.join(', ')}`);
      const before = (
        await this.db.query(
          'SELECT r.code FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=$1 ORDER BY r.code',
          [id],
        )
      ).map((r) => r.code);
      if (before.includes('SYSTEM_ADMIN') && !roleCodes.includes('SYSTEM_ADMIN'))
        await this.assertNotLastAdmin(id);
      await this.db.query('DELETE FROM user_roles WHERE user_id=$1', [id]);
      for (const r of roles)
        await this.db.query('INSERT INTO user_roles (user_id, role_id, granted_by) VALUES ($1,$2,$3)', [
          id,
          r.id,
          actor.id,
        ]);
      const after = [...roleCodes].sort();
      // permissions are re-read from the database on each request, but stale sessions are revoked for safety on privilege reduction
      const reduced = before.some((c) => !after.includes(c));
      const revoked = reduced ? await this.sessions.revokeAllForUser(id, 'roles reduced') : 0;
      await this.audit.record({
        action: 'USER_ROLES_CHANGED',
        entityType: 'user',
        entityId: id,
        before: { roles: before },
        after: { roles: after },
        metadata: { sessionsRevoked: revoked },
      });
      return { id, roles: after };
    });
  }

  async revokeSessions(actor: AuthUser, id: string) {
    if (!UUID.test(id) || !(await this.db.maybeOne('SELECT 1 FROM users WHERE id=$1', [id])))
      throw notFound('User');
    const n = await this.sessions.revokeAllForUser(id, `revoked by administrator`);
    await this.audit.record({
      action: 'SESSIONS_REVOKED',
      entityType: 'user',
      entityId: id,
      metadata: { count: n },
    });
    return { revoked: n };
  }

  // ----------------------------------------------------------------------------------------------- roles
  async listRoles() {
    return this.db.query(
      `SELECT r.code, r.name, r.description, r.is_system, coalesce(array_agg(rp.permission_code ORDER BY rp.permission_code) FILTER (WHERE rp.permission_code IS NOT NULL), '{}') AS permissions,
              (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id=r.id) AS user_count
         FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id GROUP BY r.id ORDER BY r.name`,
    );
  }
  listPermissions() {
    return this.db.query('SELECT code, description FROM permissions ORDER BY code');
  }

  async setRolePermissions(actor: AuthUser, code: string, permissions: string[]) {
    return this.db.tx(async () => {
      const r = await this.db.maybeOne('SELECT * FROM roles WHERE code=$1 FOR UPDATE', [code]);
      if (!r) throw notFound('Role');
      const known = (
        await this.db.query('SELECT code FROM permissions WHERE code = ANY($1::text[])', [permissions])
      ).map((p) => p.code);
      const unknown = permissions.filter((p) => !known.includes(p));
      if (unknown.length)
        throw unprocessable('UNKNOWN_PERMISSION', `Unknown permission(s): ${unknown.join(', ')}`);
      if (code === 'SYSTEM_ADMIN' && !permissions.includes('admin.roles'))
        throw unprocessable('ADMIN_LOCKOUT', 'SYSTEM_ADMIN must keep admin.roles');
      const before = (
        await this.db.query('SELECT permission_code FROM role_permissions WHERE role_id=$1 ORDER BY 1', [
          r.id,
        ])
      ).map((p) => p.permission_code);
      await this.db.query('DELETE FROM role_permissions WHERE role_id=$1', [r.id]);
      for (const p of known)
        await this.db.query('INSERT INTO role_permissions (role_id, permission_code) VALUES ($1,$2)', [
          r.id,
          p,
        ]);
      await this.audit.record({
        action: 'ROLE_PERMISSIONS_CHANGED',
        entityType: 'role',
        entityId: r.id,
        before: { code, permissions: before },
        after: { code, permissions: [...known].sort() },
      });
      return { code, permissions: [...known].sort() };
    });
  }

  // ----------------------------------------------------------------------------------------------- grants & access review
  async listGrants(q: { userId?: string; includeInactive?: boolean }) {
    const params: unknown[] = [];
    const w = ['TRUE'];
    if (q.userId) {
      params.push(q.userId);
      w.push(`g.user_id=$${params.length}`);
    }
    if (!q.includeInactive) w.push('g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())');
    return this.db.query(
      `SELECT g.id, g.user_id, u.display_name AS user_name, g.resource_type, g.resource_id, g.access_level, g.reason, g.granted_at, g.expires_at, g.revoked_at, gb.display_name AS granted_by_name,
              (SELECT code FROM auditable_entities e WHERE e.id=g.resource_id AND g.resource_type='ENTITY') AS entity_code
         FROM resource_access_grants g JOIN users u ON u.id=g.user_id JOIN users gb ON gb.id=g.granted_by WHERE ${w.join(' AND ')} ORDER BY g.granted_at DESC LIMIT 500`,
      params,
    );
  }

  async createGrant(
    actor: AuthUser,
    d: {
      userId: string;
      resourceType: 'ENTITY';
      resourceId: string;
      accessLevel: 'VIEW' | 'EDIT';
      reason: string;
      expiresAt?: string;
    },
  ) {
    return this.db.tx(async () => {
      if (d.userId === actor.id) throw new AppError(403, 'SELF_GRANT', 'You cannot grant access to yourself');
      if (!(await this.db.maybeOne('SELECT 1 FROM users WHERE id=$1 AND is_active', [d.userId])))
        throw notFound('User');
      if (!(await this.db.maybeOne('SELECT 1 FROM auditable_entities WHERE id=$1', [d.resourceId])))
        throw notFound('Entity');
      if (d.expiresAt && new Date(d.expiresAt) <= new Date())
        throw unprocessable('INVALID_EXPIRY', 'The expiry must be in the future');
      const g = await this.db.one(
        `INSERT INTO resource_access_grants (user_id, resource_type, resource_id, access_level, reason, granted_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [d.userId, d.resourceType, d.resourceId, d.accessLevel, d.reason, actor.id, d.expiresAt ?? null],
      );
      await this.audit.record({
        action: 'ACCESS_GRANTED',
        entityType: 'access_grant',
        entityId: g.id,
        reason: d.reason,
        after: {
          userId: d.userId,
          resourceType: d.resourceType,
          resourceId: d.resourceId,
          accessLevel: d.accessLevel,
          expiresAt: d.expiresAt ?? null,
        },
      });
      return g;
    });
  }

  async revokeGrant(actor: AuthUser, id: string, reason: string) {
    return this.db.tx(async () => {
      const g = UUID.test(id)
        ? await this.db.maybeOne('SELECT * FROM resource_access_grants WHERE id=$1 FOR UPDATE', [id])
        : null;
      if (!g) throw notFound('Grant');
      if (g.revoked_at) throw conflict('ALREADY_REVOKED', 'The grant is already revoked');
      await this.db.query('UPDATE resource_access_grants SET revoked_at=now(), revoked_by=$2 WHERE id=$1', [
        id,
        actor.id,
      ]);
      await this.audit.record({
        action: 'ACCESS_REVOKED',
        entityType: 'access_grant',
        entityId: id,
        reason,
        before: { userId: g.user_id, resourceId: g.resource_id },
      });
      return { ok: true };
    });
  }

  /** Periodic access review report: who holds which roles / grants, dormant and expired items. */
  async accessReview(actor: AuthUser) {
    const users = await this.db.query(
      `SELECT u.id, u.email, u.display_name, u.is_active, u.last_login_at,
              coalesce((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id), '{}') AS roles,
              (SELECT count(*)::int FROM resource_access_grants g WHERE g.user_id=u.id AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())) AS active_grants,
              (u.is_active AND (u.last_login_at IS NULL OR u.last_login_at < now() - interval '90 days')) AS dormant
         FROM users u WHERE NOT u.is_dev_user OR u.is_active ORDER BY u.display_name`,
    );
    const expiring = await this.db.query(
      `SELECT g.id, g.user_id, g.expires_at FROM resource_access_grants g WHERE g.revoked_at IS NULL AND g.expires_at BETWEEN now() AND now() + interval '30 days'`,
    );
    const noExpiry = await this.db.one(
      `SELECT count(*)::int AS n FROM resource_access_grants WHERE revoked_at IS NULL AND expires_at IS NULL`,
    );
    await this.audit.record({
      action: 'ACCESS_REVIEW_VIEWED',
      entityType: 'user',
      metadata: { users: users.length },
    });
    return {
      generatedAt: new Date().toISOString(),
      users,
      dormantUsers: users.filter((u) => u.dormant).length,
      grantsExpiringWithin30Days: expiring,
      grantsWithoutExpiry: noExpiry.n,
    };
  }
}
