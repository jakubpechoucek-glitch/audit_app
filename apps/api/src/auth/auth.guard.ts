import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { currentContext } from '../common/context';
import { forbidden, unauthorized } from '../common/errors';
import { IS_PUBLIC, PERMS_KEY } from './auth.types';
import { SESSION_COOKIE, SessionService } from './session.service';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const safeEqual = (a: string, b: string) =>
  a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw unauthorized();
    const user = await this.sessions.authenticate(token);
    if (!user) throw unauthorized('Session is invalid, expired or revoked');
    // CSRF: state-changing requests must echo the per-session token (double-submit bound to the signed session).
    if (!SAFE.has(req.method)) {
      const sent = req.headers['x-csrf-token'];
      if (typeof sent !== 'string' || !safeEqual(sent, user.csrf)) {
        await this.audit.record({
          action: 'AUTH_CSRF_REJECTED',
          actorUserId: user.id,
          metadata: { path: req.path, method: req.method },
          detached: true,
        });
        throw forbidden('CSRF token missing or invalid', 'CSRF_INVALID');
      }
    }
    req.user = user;
    const c = currentContext();
    c.actorUserId = user.id;
    c.actorSubject = user.idpSubject ?? `${user.authMethod.toLowerCase()}:${user.email}`;
    void this.sessions.touch(user.sessionId).catch(() => undefined);
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<string[]>(PERMS_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;
    const req = ctx.switchToHttp().getRequest();
    const user = req.user;
    if (!user) throw unauthorized();
    const missing = required.filter((p) => !user.permissions.has(p));
    if (missing.length) {
      await this.audit.record({
        action: 'AUTHZ_DENIED',
        metadata: { path: req.path, method: req.method, missing },
        detached: true,
      });
      throw forbidden();
    }
    return true;
  }
}
