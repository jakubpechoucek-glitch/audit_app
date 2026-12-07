import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { categoryUpsert, ruleSetUpsert, z } from '@audit/contracts';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { SETTING_DEFAULTS, SettingsService } from '../common/settings.service';
import { notFound } from '../common/errors';
import { ZBody } from '../common/zod';
import { WorkflowService } from '../workflow/workflow.service';
import { CategoriesService } from './categories.service';
import { RuleSetService } from './rule-set.service';

const reasonBody = z.object({ reason: z.string().trim().min(5).max(1000) });
const settingBody = z.object({ value: z.any() });

@ApiTags('configuration')
@Controller('config')
export class ConfigController {
  constructor(
    @Inject(CategoriesService) private readonly cats: CategoriesService,
    @Inject(RuleSetService) private readonly rules: RuleSetService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(WorkflowService) private readonly workflow: WorkflowService,
  ) {}

  @Get('categories')
  @RequirePermissions('config.view')
  categories() {
    return this.cats.list();
  }
  @Get('categories/:id/history')
  @RequirePermissions('config.view')
  catHistory(@Param('id', ParseUUIDPipe) id: string) {
    return this.cats.history(id);
  }
  @Post('categories')
  @RequirePermissions('config.manage')
  createCat(@ZBody(categoryUpsert) b: any, @CurrentUser() u: AuthUser) {
    return this.cats.create(u, b);
  }
  @Put('categories/:id')
  @RequirePermissions('config.manage')
  versionCat(
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(categoryUpsert) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.cats.newVersion(u, id, b);
  }

  @Get('rule-sets')
  @RequirePermissions('config.view')
  ruleSets() {
    return this.rules.list();
  }
  @Get('rule-sets/:id')
  @RequirePermissions('config.view')
  ruleSet(@Param('id', ParseUUIDPipe) id: string) {
    return this.rules.detail(id);
  }
  @Post('rule-sets')
  @RequirePermissions('config.manage')
  createRuleSet(@ZBody(ruleSetUpsert) b: any, @CurrentUser() u: AuthUser) {
    return this.rules.create(u, b);
  }
  @Post('rule-sets/:id/clone')
  @RequirePermissions('config.manage')
  @HttpCode(201)
  async clone(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const d = await this.rules.detail(id);
    return this.rules.create(
      u,
      {
        name: d.is_demo ? 'Production scoring rules' : d.name,
        description: d.description,
        calculationRuleVersion: d.calculation_rule_version,
        compositeStrategy: d.composite_strategy,
        values: d.values,
        matrix: d.matrix.map((m: any) => ({
          ...m,
          provenance: m.provenance === 'NA_RULE' ? 'NA_RULE' : 'CLONED',
        })),
        thresholds: d.thresholds,
      },
      id,
    );
  }
  @Put('rule-sets/:id')
  @RequirePermissions('config.manage')
  updateRuleSet(
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(ruleSetUpsert) b: any,
    @CurrentUser() u: AuthUser,
  ) {
    return this.rules.replaceDraft(u, id, b);
  }
  @Post('rule-sets/:id/activate')
  @RequirePermissions('config.manage')
  @HttpCode(200)
  activate(@Param('id', ParseUUIDPipe) id: string, @ZBody(reasonBody) b: any, @CurrentUser() u: AuthUser) {
    return this.rules.activate(u, id, b.reason);
  }

  @Get('settings')
  @RequirePermissions('config.view')
  settingsList() {
    return this.settings.all();
  }
  @Put('settings/:key')
  @RequirePermissions('config.manage')
  async setSetting(@Param('key') key: string, @ZBody(settingBody) b: any, @CurrentUser() u: AuthUser) {
    if (!SETTING_DEFAULTS[key]) throw notFound('Setting');
    return this.settings.set(key, b.value, u.id);
  }

  @Get('workflows/:code')
  @RequirePermissions('config.view')
  workflowDef(@Param('code') code: string) {
    return this.workflow.definition(code.toUpperCase() as any);
  }
}
