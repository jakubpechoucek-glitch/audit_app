import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Inject,
  Injectable,
  NestMiddleware,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AuditService } from '../audit/audit.service';
import { RequestContext, currentContext, requestContext } from './context';

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction) {
    const incoming = req.headers['x-request-id'];
    const correlationId =
      typeof incoming === 'string' && /^[A-Za-z0-9._-]{8,100}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', correlationId);
    const ctx: RequestContext = {
      correlationId,
      ip: req.ip ?? null,
      userAgent: (req.headers['user-agent'] as string) ?? null,
      actorUserId: null,
      actorSubject: null,
      impersonatorUserId: null,
    };
    requestContext.run(ctx, next);
  }
}

/** Safe error responses: never leak stack traces, SQL or internals. */
@Catch()
@Injectable()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const req = host.switchToHttp().getRequest<Request>();
    const correlationId = currentContext().correlationId;
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse() as any;
      const code =
        body?.code ??
        (status === 429 ? 'RATE_LIMITED' : status === 413 ? 'PAYLOAD_TOO_LARGE' : `HTTP_${status}`);
      const message = typeof body === 'string' ? body : (body?.message ?? exception.message);
      res.status(status).json({
        error: {
          code,
          message: Array.isArray(message) ? message.join('; ') : message,
          details: body?.details,
          correlationId,
        },
      });
      return;
    }
    const e = exception as any;
    // Body-parser errors (too large / malformed JSON) carry a status.
    if (e?.status && e.status < 500) {
      res.status(e.status).json({
        error: {
          code: e.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
          message: 'Malformed or oversized request',
          correlationId,
        },
      });
      return;
    }
    process.stderr.write(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'error',
        msg: 'Unhandled exception',
        path: req.path,
        correlationId,
        error: e?.message,
        stack: e?.stack,
      }) + '\n',
    );
    res
      .status(500)
      .json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', correlationId } });
  }
}
