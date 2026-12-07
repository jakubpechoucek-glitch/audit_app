import {
  CallHandler,
  ExecutionContext,
  Inject,
  Injectable,
  NestInterceptor,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { Observable, catchError, from, mergeMap, of, tap, throwError } from 'rxjs';
import { DbService } from '../db/db.service';
import { AppError, conflict, unprocessable } from './errors';

export const IDEMPOTENT = 'idempotent';
/** Marks a command endpoint as supporting the `Idempotency-Key` header (replays the stored response). */
export const Idempotent = () => SetMetadata(IDEMPOTENT, true);

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    if (!this.reflector.get(IDEMPOTENT, ctx.getHandler())) return next.handle();
    const req = ctx.switchToHttp().getRequest();
    const res = ctx.switchToHttp().getResponse();
    const key = req.headers['idempotency-key'];
    if (typeof key !== 'string' || !key || !req.user) return next.handle();
    if (key.length > 120) throw unprocessable('IDEMPOTENCY_KEY_INVALID', 'Idempotency-Key too long');
    const route = `${req.method} ${req.route?.path ?? req.path}`;
    const hash = createHash('sha256')
      .update(JSON.stringify([req.params, req.body]))
      .digest('hex');
    const ins = await this.db.query(
      `INSERT INTO idempotency_keys (key, user_id, route, request_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING key`,
      [key, req.user.id, route, hash],
    );
    if (!ins.length) {
      const ex = await this.db.one(
        'SELECT request_hash, status, response_status, response_body FROM idempotency_keys WHERE key=$1 AND user_id=$2 AND route=$3',
        [key, req.user.id, route],
      );
      if (ex.request_hash !== hash)
        throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was used with a different request');
      if (ex.status !== 'COMPLETED')
        throw conflict(
          'IDEMPOTENCY_IN_PROGRESS',
          'A request with this Idempotency-Key is still being processed',
        );
      res.status(ex.response_status);
      res.setHeader('Idempotent-Replay', 'true');
      return of(ex.response_body);
    }
    return next.handle().pipe(
      mergeMap((body) =>
        from(
          this.db
            .query(
              `UPDATE idempotency_keys SET status='COMPLETED', response_status=$4, response_body=$5 WHERE key=$1 AND user_id=$2 AND route=$3`,
              [key, req.user.id, route, res.statusCode, JSON.stringify(body ?? null)],
            )
            .then(() => body),
        ),
      ),
      catchError((err) =>
        from(
          this.db
            .query('DELETE FROM idempotency_keys WHERE key=$1 AND user_id=$2 AND route=$3', [
              key,
              req.user.id,
              route,
            ])
            .catch(() => undefined),
        ).pipe(mergeMap(() => throwError(() => (err instanceof AppError ? err : err)))),
      ),
      tap(),
    );
  }
}
