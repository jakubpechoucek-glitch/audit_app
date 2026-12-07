import { ExecutionContext, SetMetadata, createParamDecorator } from '@nestjs/common';
import type { Permission } from '@audit/authorization';

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  timezone: string;
  departmentId: string | null;
  roles: string[];
  permissions: Set<string>;
  sessionId: string;
  csrf: string;
  authMethod: 'DEV' | 'OIDC';
  idpSubject: string | null;
}

export const IS_PUBLIC = 'isPublic';
export const PERMS_KEY = 'requiredPermissions';
export const Public = () => SetMetadata(IS_PUBLIC, true);
/** All listed permissions are required (AND). Enforced server-side by PermissionsGuard. */
export const RequirePermissions = (...p: Permission[]) => SetMetadata(PERMS_KEY, p);
export const CurrentUser = createParamDecorator(
  (_d: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest().user,
);
