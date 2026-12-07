import {
  Controller,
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
import {
  approvalDecision,
  assessmentCreate,
  assessmentListQuery,
  assessmentTransition,
  calibrationChangeCreate,
  calibrationDecision,
  calibrationSessionCreate,
  commentInput,
  controlsReplace,
  cycleCreate,
  cycleRevisionInput,
  cycleTransition,
  itemUpdate,
  overrideInput,
  reviseInput,
  z,
} from '@audit/contracts';
import { ApprovalService } from '../approvals/approval.service';
import { AccessService } from '../access/access.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { Idempotent } from '../common/idempotency';
import { ZBody, ZQuery } from '../common/zod';
import { CyclesService } from '../cycles/cycles.service';
import { AssessmentsService } from './assessments.service';
import { CalibrationService } from './calibration.service';

const uuidParam = new ParseUUIDPipe();
const compareQuery = z.object({ with: z.string().uuid() });
const calibQuery = z.object({ cycleId: z.string().uuid().optional() });

@ApiTags('cycles')
@Controller('cycles')
export class CyclesController {
  constructor(@Inject(CyclesService) private readonly cycles: CyclesService) {}
  @Get() @RequirePermissions('cycle.view') list() {
    return this.cycles.list();
  }
  @Post() @RequirePermissions('cycle.manage') create(@ZBody(cycleCreate) b: any, @CurrentUser() u: AuthUser) {
    return this.cycles.create(u, b);
  }
  @Get(':id') @RequirePermissions('cycle.view') get(
    @Param('id', uuidParam) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.cycles.get(u, id);
  }
  @Post(':id/transition')
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions('cycle.view')
  transition(@Param('id', uuidParam) id: string, @ZBody(cycleTransition) b: any, @CurrentUser() u: AuthUser) {
    return this.cycles.transition(u, id, b);
  }
  @Post(':id/revisions')
  @RequirePermissions('cycle.manage')
  revise(@Param('id', uuidParam) id: string, @ZBody(cycleRevisionInput) b: any, @CurrentUser() u: AuthUser) {
    return this.cycles.revise(u, id, b.reason);
  }
}

@ApiTags('risk-assessments')
@Controller('assessments')
export class AssessmentsController {
  constructor(@Inject(AssessmentsService) private readonly svc: AssessmentsService) {}
  @Get() @RequirePermissions('assessment.view') list(
    @ZQuery(assessmentListQuery) q: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.list(u, q);
  }
  @Post() @RequirePermissions('assessment.create') create(
    @ZBody(assessmentCreate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.create(u, b);
  }
  @Get(':id') @RequirePermissions('assessment.view') get(
    @Param('id', uuidParam) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.get(u, id);
  }
  @Get(':id/compare')
  @RequirePermissions('assessment.view')
  compare(@Param('id', uuidParam) id: string, @ZQuery(compareQuery) q: any, @CurrentUser() u: AuthUser) {
    return this.svc.compare(u, id, q.with);
  }
  @Patch(':id/items/:itemId')
  @RequirePermissions('assessment.edit')
  item(
    @Param('id', uuidParam) id: string,
    @Param('itemId', uuidParam) itemId: string,
    @ZBody(itemUpdate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.updateItem(u, id, itemId, b);
  }
  @Put(':id/items/:itemId/controls')
  @RequirePermissions('assessment.edit')
  controls(
    @Param('id', uuidParam) id: string,
    @Param('itemId', uuidParam) itemId: string,
    @ZBody(controlsReplace) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.replaceControls(u, id, itemId, b.controls);
  }
  @Post(':id/comments')
  @RequirePermissions('assessment.view')
  comment(@Param('id', uuidParam) id: string, @ZBody(commentInput) b: any, @CurrentUser() u: AuthUser) {
    return this.svc.addComment(u, id, b);
  }
  @Post(':id/transition')
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions('assessment.view')
  transition(
    @Param('id', uuidParam) id: string,
    @ZBody(assessmentTransition) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.transition(u, id, b);
  }
  @Post(':id/revise')
  @Idempotent()
  @RequirePermissions('assessment.create')
  revise(@Param('id', uuidParam) id: string, @ZBody(reviseInput) b: any, @CurrentUser() u: AuthUser) {
    return this.svc.revise(u, id, b.reason);
  }
  @Post(':id/overrides')
  @Idempotent()
  @RequirePermissions('assessment.override.request')
  override(@Param('id', uuidParam) id: string, @ZBody(overrideInput) b: any, @CurrentUser() u: AuthUser) {
    return this.svc.requestOverride(u, id, b);
  }
}

@ApiTags('calibration')
@Controller('calibration')
export class CalibrationController {
  constructor(@Inject(CalibrationService) private readonly svc: CalibrationService) {}
  @Get('sessions') @RequirePermissions('assessment.calibrate') list(@ZQuery(calibQuery) q: any) {
    return this.svc.listSessions(q.cycleId);
  }
  @Post('sessions') @RequirePermissions('assessment.calibrate') create(
    @ZBody(calibrationSessionCreate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.createSession(u, b);
  }
  @Get('sessions/:id') @RequirePermissions('assessment.calibrate') get(
    @Param('id', uuidParam) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.getSession(u, id);
  }
  @Post('sessions/:id/changes')
  @RequirePermissions('assessment.calibrate')
  propose(
    @Param('id', uuidParam) id: string,
    @ZBody(calibrationChangeCreate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.propose(u, id, b);
  }
  @Post('changes/:id/decision')
  @HttpCode(200)
  @RequirePermissions('assessment.calibrate')
  decide(@Param('id', uuidParam) id: string, @ZBody(calibrationDecision) b: any, @CurrentUser() u: AuthUser) {
    return this.svc.decide(u, id, b);
  }
  @Post('sessions/:id/close')
  @HttpCode(200)
  @RequirePermissions('assessment.calibrate')
  close(@Param('id', uuidParam) id: string, @CurrentUser() u: AuthUser) {
    return this.svc.close(u, id);
  }
}

@ApiTags('approvals')
@Controller('approvals')
export class ApprovalsController {
  constructor(
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}
  /** Pending steps the current user is entitled to decide (permission, entity visibility and SoD are applied). */
  @Get('inbox')
  @RequirePermissions()
  inbox(@CurrentUser() u: AuthUser) {
    const params: unknown[] = [];
    const vis = this.access.entityVisibilitySql(u, params);
    return this.approvals.inbox(u, vis, params);
  }
  @Post(':requestId/steps/:stepId/decision')
  @Idempotent()
  @HttpCode(200)
  @RequirePermissions()
  decide(
    @Param('requestId', uuidParam) requestId: string,
    @Param('stepId', uuidParam) stepId: string,
    @ZBody(approvalDecision) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.approvals.decide(u, requestId, stepId, b);
  }
}
