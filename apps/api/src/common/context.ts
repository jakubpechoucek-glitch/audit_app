import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  correlationId: string;
  ip: string | null;
  userAgent: string | null;
  actorUserId: string | null;
  actorSubject: string | null;
  impersonatorUserId: string | null;
}
export const requestContext = new AsyncLocalStorage<RequestContext>();
export const currentContext = (): RequestContext =>
  requestContext.getStore() ?? {
    correlationId: 'system',
    ip: null,
    userAgent: null,
    actorUserId: null,
    actorSubject: null,
    impersonatorUserId: null,
  };
