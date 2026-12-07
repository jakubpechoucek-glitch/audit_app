import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { grantCreate, rolePermissionsSet, rolesAssign, userCreate, userUpdate, z } from '@audit/contracts';
import { AiService } from '../ai/ai.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { badRequest } from '../common/errors';
import { ZBody, ZQuery } from '../common/zod';
import { DashboardService } from '../dashboard/dashboard.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { NotificationService } from '../notifications/notification.service';
import { AdminService } from './admin.service';

const uuid = new ParseUUIDPipe();
const userQuery = z.object({
  q: z.string().max(100).optional(),
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
const grantQuery = z.object({
  userId: z.string().uuid().optional(),
  includeInactive: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
const reasonBody = z.object({ reason: z.string().min(5).max(500) });
const aiBody = z.object({
  decision: z.enum(['ACCEPTED', 'EDITED', 'REJECTED']),
  finalValue: z.string().max(4000).optional(),
});

@ApiTags('administration')
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(AdminService) private readonly svc: AdminService,
    @Inject(IntegrationsService) private readonly integ: IntegrationsService,
  ) {}
  @Get('users') @RequirePermissions('admin.users') users(@ZQuery(userQuery) q: any) {
    return this.svc.listUsers(q);
  }
  @Post('users') @RequirePermissions('admin.users') create(
    @ZBody(userCreate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.createUser(u, b);
  }
  @Patch('users/:id') @RequirePermissions('admin.users') update(
    @Param('id', uuid) id: string,
    @ZBody(userUpdate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.updateUser(u, id, b);
  }
  @Put('users/:id/roles') @RequirePermissions('admin.users') roles(
    @Param('id', uuid) id: string,
    @ZBody(rolesAssign) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.setRoles(u, id, b.roleCodes);
  }
  @Post('users/:id/revoke-sessions') @HttpCode(200) @RequirePermissions('admin.users') revoke(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.revokeSessions(u, id);
  }
  @Get('roles') @RequirePermissions('admin.roles') listRoles() {
    return this.svc.listRoles();
  }
  @Get('permissions') @RequirePermissions('admin.roles') perms() {
    return this.svc.listPermissions();
  }
  @Put('roles/:code/permissions') @RequirePermissions('admin.roles') setPerms(
    @Param('code') code: string,
    @ZBody(rolePermissionsSet) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.setRolePermissions(u, code, b.permissions);
  }
  @Get('grants') @RequirePermissions('admin.access_review') grants(@ZQuery(grantQuery) q: any) {
    return this.svc.listGrants(q);
  }
  @Post('grants') @RequirePermissions('admin.access_review') grant(
    @ZBody(grantCreate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.createGrant(u, b);
  }
  @Delete('grants/:id')
  @HttpCode(200)
  @RequirePermissions('admin.access_review')
  revokeGrant(@Param('id', uuid) id: string, @Body() b: unknown, @CurrentUser() u: AuthUser) {
    const p = reasonBody.safeParse(b);
    if (!p.success) throw badRequest('VALIDATION_FAILED', 'A reason is required', p.error.issues);
    return this.svc.revokeGrant(u, id, p.data.reason);
  }
  @Get('access-review') @RequirePermissions('admin.access_review') review(@CurrentUser() u: AuthUser) {
    return this.svc.accessReview(u);
  }
  @Get('modules') @RequirePermissions('admin.modules.view') modules() {
    return { modules: this.integ.modules(), integrations: this.integ.integrations() };
  }
  @Post('integrations/:code/test') @HttpCode(200) @RequirePermissions('admin.modules.view') test(
    @Param('code') code: string,
  ) {
    return this.integ.test(code);
  }
}

@ApiTags('me')
@Controller()
export class MeController {
  constructor(
    @Inject(DashboardService) private readonly dash: DashboardService,
    @Inject(NotificationService) private readonly notes: NotificationService,
    @Inject(AiService) private readonly ai: AiService,
  ) {}
  @Get('dashboard') @RequirePermissions('dashboard.view') dashboard(@CurrentUser() u: AuthUser) {
    return this.dash.get(u);
  }
  @Get('notifications') @RequirePermissions() list(@CurrentUser() u: AuthUser) {
    return this.notes.list(u.id);
  }
  @Post('notifications/:id/read') @HttpCode(200) @RequirePermissions() async read(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    await this.notes.markRead(u.id, id);
    return { ok: true };
  }
  @Get('ai/status') @RequirePermissions('assessment.view') aiStatus() {
    return this.ai.status();
  }
  @Post('ai/assessments/:id/items/:itemId/suggest-rationale') @RequirePermissions('assessment.edit') suggest(
    @Param('id', uuid) id: string,
    @Param('itemId', uuid) itemId: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.ai.suggestRationale(u, id, itemId);
  }
  @Post('ai/suggestions/:id/decision') @HttpCode(200) @RequirePermissions('assessment.edit') decide(
    @Param('id', uuid) id: string,
    @Body() b: unknown,
    @CurrentUser() u: AuthUser,
  ) {
    const p = aiBody.safeParse(b);
    if (!p.success) throw badRequest('VALIDATION_FAILED', 'Invalid decision', p.error.issues);
    return this.ai.decide(u, id, p.data);
  }
}
