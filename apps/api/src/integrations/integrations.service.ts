import { Inject, Injectable } from '@nestjs/common';
import { FEATURE_MODULES, INTEGRATIONS, type Env } from '@audit/config';
import { AuditService } from '../audit/audit.service';
import { AppError, notFound } from '../common/errors';
import { ENV } from '../common/env';

const LABELS: Record<string, string> = {
  sharepoint: 'SharePoint',
  databricks: 'Databricks',
  'data-warehouse': 'Data Warehouse',
  'teams-outlook': 'Teams / Outlook',
  'power-bi': 'Power BI',
  'legacy-audit-import': 'Legacy audit import',
};

/** Every integration is a MOCK adapter: no external system is contacted and no real credentials are used. */
@Injectable()
export class IntegrationsService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  modules() {
    return FEATURE_MODULES.map((code) => ({
      code,
      enabled: this.env.ENABLED_MODULES.includes(code),
      label: this.env.ENABLED_MODULES.includes(code) ? 'Enabled' : 'Not enabled',
      note: 'Future module – no functionality implemented in this release',
    }));
  }
  integrations() {
    return INTEGRATIONS.map((code) => ({
      code,
      name: LABELS[code],
      enabled: this.env.ENABLED_INTEGRATIONS.includes(code),
      mode: 'MOCK',
      note: 'Mock adapter only; real connectivity requires business and security approval',
    }));
  }
  async test(code: string) {
    if (!(INTEGRATIONS as readonly string[]).includes(code)) throw notFound('Integration');
    if (!this.env.ENABLED_INTEGRATIONS.includes(code))
      throw new AppError(409, 'INTEGRATION_DISABLED', `Integration "${code}" is not enabled`);
    await this.audit.record({
      action: 'INTEGRATION_TESTED',
      entityType: 'integration',
      metadata: { code, mock: true },
    });
    return {
      code,
      mock: true,
      ok: true,
      message: `Mock ${LABELS[code]} adapter responded; no external call was made`,
    };
  }
}
