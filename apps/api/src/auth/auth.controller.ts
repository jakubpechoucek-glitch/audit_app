import { Controller, Get, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { Env } from '@audit/config';
import { devLogin } from '@audit/contracts';
import { AuditService } from '../audit/audit.service';
import { currentContext } from '../common/context';
import { ENV, getEnv } from '../common/env';
import { badRequest, forbidden } from '../common/errors';
import { ZBody } from '../common/zod';
import { DbService } from '../db/db.service';
import { AuthUser, CurrentUser, Public } from './auth.types';
import { OidcService } from './oidc';
import { SESSION_COOKIE, SessionService } from './session.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(OidcService) private readonly oidc: OidcService,
  ) {}

  @Public()
  @Get('config')
  config() {
    return {
      mode: this.env.AUTH_MODE,
      devAuthWarning:
        this.env.AUTH_MODE === 'dev' ? 'DEVELOPMENT IDENTITY PROVIDER – NOT FOR PRODUCTION' : null,
      defaultTimezone: this.env.DEFAULT_TIMEZONE,
      environment: this.env.APP_ENV,
    };
  }

  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return {
      id: u.id,
      email: u.email,
      displayName: u.displayName,
      timezone: u.timezone,
      departmentId: u.departmentId,
      roles: u.roles,
      permissions: [...u.permissions].sort(),
      csrfToken: u.csrf,
      authMethod: u.authMethod,
    };
  }

  @Post('logout')
  async logout(@CurrentUser() u: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revoke(u.sessionId, 'LOGOUT');
    await this.audit.record({ action: 'AUTH_LOGOUT', entityType: 'user', entityId: u.id });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Public()
  @Throttle({ default: { limit: getEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } })
  @Get('oidc/login')
  async oidcLogin(@Res() res: Response) {
    if (this.env.AUTH_MODE !== 'oidc') throw badRequest('OIDC_DISABLED', 'OIDC is not enabled');
    const { url, txn } = await this.oidc.begin();
    res.cookie('ia_oidc', txn, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.env.APP_ENV === 'production',
      maxAge: 600_000,
      path: '/api/auth/oidc',
    });
    res.redirect(url);
  }

  @Public()
  @Throttle({ default: { limit: getEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } })
  @Get('oidc/callback')
  async oidcCallback(
    @Query() q: { code?: string; state?: string; error?: string },
    @Req() req: Request,
    @Res() res: Response,
  ) {
    if (this.env.AUTH_MODE !== 'oidc') throw badRequest('OIDC_DISABLED', 'OIDC is not enabled');
    const web = this.env.WEB_ORIGIN[0]!;
    try {
      if (q.error) throw badRequest('OIDC_ERROR', 'Identity provider returned an error');
      const claims = await this.oidc.complete(q, req.cookies?.ia_oidc);
      const email = (claims.email ?? claims.preferred_username ?? claims.upn ?? '').toLowerCase();
      const subject = claims.oid ?? claims.sub;
      const user = await this.provision(subject, claims.tid ?? null, email, claims.name ?? email);
      if (!user.is_active) throw forbidden('Account is disabled');
      const s = await this.sessions.create(user.id, 'OIDC', currentContext().ip, currentContext().userAgent);
      await this.audit.record({
        action: 'AUTH_LOGIN',
        entityType: 'user',
        entityId: user.id,
        actorUserId: user.id,
        actorSubject: subject,
        metadata: { method: 'OIDC' },
      });
      res.clearCookie('ia_oidc', { path: '/api/auth/oidc' });
      res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expires));
      res.redirect(`${web}/`);
    } catch (e) {
      await this.audit.record({
        action: 'AUTH_LOGIN_FAILED',
        metadata: { method: 'OIDC', reason: (e as Error).message },
        detached: true,
      });
      res.redirect(`${web}/login?error=oidc`);
    }
  }

  /** JIT provisioning: links by IdP subject, then by e-mail; new users get NO roles until an administrator assigns them. */
  private async provision(subject: string, tenant: string | null, email: string, name: string) {
    return this.db.tx(async () => {
      let u = await this.db.maybeOne('SELECT * FROM users WHERE idp_subject = $1', [subject]);
      if (!u && email) {
        u = await this.db.maybeOne('SELECT * FROM users WHERE lower(email) = $1 AND NOT is_dev_user', [
          email,
        ]);
        if (u)
          await this.db.query('UPDATE users SET idp_subject = $2, idp_issuer = $3 WHERE id = $1', [
            u.id,
            subject,
            tenant,
          ]);
      }
      if (!u) {
        u = await this.db.one(
          `INSERT INTO users (email, display_name, idp_subject, idp_issuer, timezone) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [email || `${subject}@unknown.invalid`, name, subject, tenant, this.env.DEFAULT_TIMEZONE],
        );
        await this.audit.record({
          action: 'USER_PROVISIONED',
          entityType: 'user',
          entityId: u.id,
          after: { email: u.email },
          actorUserId: u.id,
        });
      }
      await this.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
      return u;
    });
  }
}

/** Registered ONLY when AUTH_MODE=dev (never in production: env validation refuses that combination). */
@ApiTags('auth (dev only)')
@Controller('auth/dev')
export class DevAuthController {
  constructor(
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(DbService) private readonly db: DbService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Get('users')
  async users() {
    this.guard();
    return this.db.query(`SELECT u.id, u.email, u.display_name,
        COALESCE((SELECT array_agg(r.name ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id),'{}') AS roles
      FROM users u WHERE u.is_dev_user AND u.is_active ORDER BY u.display_name`);
  }

  @Public()
  @Throttle({ default: { limit: getEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } })
  @Post('login')
  async login(@ZBody(devLogin) body: { email: string }, @Res({ passthrough: true }) res: Response) {
    this.guard();
    const u = await this.db.maybeOne(
      'SELECT id, is_active FROM users WHERE lower(email) = lower($1) AND is_dev_user',
      [body.email],
    );
    if (!u || !u.is_active) {
      await this.audit.record({
        action: 'AUTH_LOGIN_FAILED',
        metadata: { method: 'DEV', email: body.email },
        detached: true,
      });
      throw forbidden('Unknown development user');
    }
    const s = await this.sessions.create(u.id, 'DEV', currentContext().ip, currentContext().userAgent);
    await this.db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
    await this.audit.record({
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: u.id,
      actorUserId: u.id,
      actorSubject: `dev:${body.email}`,
      metadata: { method: 'DEV' },
    });
    res.cookie(SESSION_COOKIE, s.token, this.sessions.cookieOptions(s.expires));
    return { ok: true, csrfToken: s.csrf };
  }

  private guard() {
    if (this.env.AUTH_MODE !== 'dev' || !['development', 'test'].includes(this.env.APP_ENV))
      throw forbidden('Dev authentication is disabled');
  }
}
