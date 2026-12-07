import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  planCapacityUpdate,
  planGenerate,
  planItemUpdate,
  planTransition,
  reviseInput,
  z,
} from '@audit/contracts';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { Idempotent } from '../common/idempotency';
import { ZBody, ZQuery } from '../common/zod';
import { PlansService } from './plans.service';

const uuid = new ParseUUIDPipe();
const compareQuery = z.object({ with: z.string().uuid() });
const exportQuery = z.object({ format: z.enum(['xlsx', 'html']).default('xlsx') });

@ApiTags('annual-plans')
@Controller('plans')
export class PlansController {
  constructor(@Inject(PlansService) private readonly svc: PlansService) {}
  @Post() @Idempotent() @RequirePermissions('plan.create') generate(
    @ZBody(planGenerate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.generate(u, b);
  }
  @Get('by-cycle/:cycleId') @RequirePermissions('plan.view') byCycle(
    @Param('cycleId', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.forCycle(u, id);
  }
  @Get('versions/:id') @RequirePermissions('plan.view') get(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.getVersion(u, id);
  }
  @Get('versions/:id/coverage') @RequirePermissions('plan.view') coverage(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.coverage(u, id);
  }
  @Get('versions/:id/compare') @RequirePermissions('plan.view') compare(
    @Param('id', uuid) id: string,
    @ZQuery(compareQuery) q: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.compare(u, id, q.with);
  }
  @Get('versions/:id/export')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('plan.export')
  async export(
    @Param('id', uuid) id: string,
    @ZQuery(exportQuery) q: any,
    @CurrentUser() u: AuthUser,
    @Res() res: Response,
  ) {
    const f = await this.svc.export(u, id, q.format);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="annual-audit-plan.${f.ext}"`);
    res.send(f.buffer);
  }
  @Put('versions/:id/capacity') @RequirePermissions('plan.edit') capacity(
    @Param('id', uuid) id: string,
    @ZBody(planCapacityUpdate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.updateCapacity(u, id, b);
  }
  @Post('versions/:id/transition') @Idempotent() @HttpCode(200) @RequirePermissions('plan.view') transition(
    @Param('id', uuid) id: string,
    @ZBody(planTransition) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.transition(u, id, b);
  }
  @Post('versions/:id/revise') @Idempotent() @RequirePermissions('plan.create') revise(
    @Param('id', uuid) id: string,
    @ZBody(reviseInput) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.revise(u, id, b.reason);
  }
  @Patch('items/:itemId') @RequirePermissions('plan.edit') item(
    @Param('itemId', uuid) id: string,
    @ZBody(planItemUpdate) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.updateItem(u, id, b);
  }
}
