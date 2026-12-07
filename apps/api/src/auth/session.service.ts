import { Inject, Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import { randomBytes } from 'node:crypto';
import type { Env } from '@audit/config';
import { DbService } from '../db/db.service';
import { ENV } from '../common/env';
import { uuidv7 } from '../common/uuid';
import type { AuthUser } from './auth.types';

export const SESSION_COOKIE = 'ia_session';

@Injectable()
export class SessionService {
  private readonly key: Uint8Array;
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(ENV) private readonly env: Env,
  ) {
    this.key = new TextEncoder().encode(env.SESSION_SECRET);
  }

  async create(userId: string, method: 'DEV' | 'OIDC', ip: string | null, ua: string | null) {
    const sid = uuidv7();
    const csrf = randomBytes(24).toString('base64url');
    const expires = new Date(Date.now() + this.env.SESSION_TTL_MINUTES * 60_000);
    await this.db.query(
      `INSERT INTO user_sessions (id, user_id, auth_method, expires_at, source_ip, user_agent) VALUES ($1,$2,$3,$4,$5,$6)`,
      [sid, userId, method, expires, ip, ua?.slice(0, 300) ?? null],
    );
    const token = await new SignJWT({ csrf })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setJti(sid)
      .setIssuedAt()
      .setExpirationTime(Math.floor(expires.getTime() / 1000))
      .sign(this.key);
    return { token, sessionId: sid, expires, csrf };
  }

  /** Verifies signature/expiry, then re-checks revocation, session expiry and user status in the database. */
  async authenticate(token: string): Promise<AuthUser | null> {
    let payload;
    try {
      ({ payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] }));
    } catch {
      return null;
    }
    const sid = payload.jti;
    if (!sid || !payload.sub) return null;
    const row = await this.db.maybeOne(
      `SELECT u.id, u.email, u.display_name, u.timezone, u.department_id, u.idp_subject, s.auth_method,
              COALESCE((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}') AS roles,
              COALESCE((SELECT array_agg(DISTINCT rp.permission_code) FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id WHERE ur.user_id = u.id), '{}') AS permissions
         FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active`,
      [sid, payload.sub],
    );
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      timezone: row.timezone,
      departmentId: row.department_id,
      roles: row.roles,
      permissions: new Set<string>(row.permissions),
      sessionId: sid,
      csrf: String(payload.csrf),
      authMethod: row.auth_method,
      idpSubject: row.idp_subject,
    };
  }

  async touch(sessionId: string) {
    await this.db.query(
      `UPDATE user_sessions SET last_seen_at = now() WHERE id = $1 AND last_seen_at < now() - interval '1 minute'`,
      [sessionId],
    );
  }
  async revoke(sessionId: string, reason: string) {
    await this.db.query(
      `UPDATE user_sessions SET revoked_at = now(), revoked_reason = $2 WHERE id = $1 AND revoked_at IS NULL`,
      [sessionId, reason],
    );
  }
  async revokeAllForUser(userId: string, reason: string): Promise<number> {
    const rows = await this.db.query(
      `UPDATE user_sessions SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL RETURNING id`,
      [userId, reason],
    );
    return rows.length;
  }

  cookieOptions(expires: Date) {
    const secure = this.env.COOKIE_SECURE ?? this.env.APP_ENV === 'production';
    return { httpOnly: true, sameSite: 'lax' as const, secure, path: '/', expires };
  }
}
