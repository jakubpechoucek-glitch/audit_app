import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { DbService } from '../db/db.service';

export const SETTING_DEFAULTS: Record<string, { value: unknown; description: string }> = {
  'sod.policy': {
    value: {
      enabled: true,
      approverNotAssessor: true,
      approverNotReviewer: true,
      approverNotRequester: true,
    },
    description: 'Segregation-of-duties policy applied to approvals (NEEDS_BUSINESS_CONFIRMATION)',
  },
  'override.requires_approval': {
    value: true,
    description: 'Composite rating overrides need a separate approval',
  },
  'plan.recommendation_rules': {
    value: { includeRatings: ['HIGH', 'MOD_HIGH'], cyclicalDefaultMonths: 48 },
    description:
      'Rules used to RECOMMEND plan candidates; the auditor makes the final decision. 48 months derived from the reference workbook ("previous audit in last 4 years") – NEEDS_BUSINESS_CONFIRMATION',
  },
  'dashboard.overdue_days': {
    value: 5,
    description: 'Reviews/approvals pending longer than this many days count as overdue',
  },
  'ai.enabled': {
    value: false,
    description: 'AI assistance feature switch (no provider enabled by default)',
  },
};

@Injectable()
export class SettingsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async get<T = any>(key: string): Promise<T> {
    const r = await this.db.maybeOne('SELECT value FROM system_settings WHERE key = $1', [key]);
    return (r ? r.value : SETTING_DEFAULTS[key]?.value) as T;
  }
  async all() {
    const rows = await this.db.query(
      'SELECT key, value, description, version, updated_at FROM system_settings',
    );
    const have = new Map(rows.map((r) => [r.key, r]));
    return Object.entries(SETTING_DEFAULTS).map(
      ([key, d]) =>
        have.get(key) ?? { key, value: d.value, description: d.description, version: 0, updated_at: null },
    );
  }
  async set(key: string, value: unknown, actorId: string) {
    if (!SETTING_DEFAULTS[key]) throw new Error(`Unknown setting ${key}`);
    return this.db.tx(async () => {
      const before = await this.db.maybeOne('SELECT value, version FROM system_settings WHERE key = $1', [
        key,
      ]);
      const row = await this.db.one(
        `INSERT INTO system_settings (key, value, description, updated_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, version = system_settings.version + 1, updated_by = EXCLUDED.updated_by, updated_at = now()
         RETURNING key, value, version`,
        [key, JSON.stringify(value), SETTING_DEFAULTS[key]!.description, actorId],
      );
      await this.audit.record({
        action: 'CONFIG_SETTING_CHANGED',
        entityType: 'system_setting',
        entityId: key,
        entityVersion: row.version,
        before: before ? { value: before.value } : { value: SETTING_DEFAULTS[key]!.value },
        after: { value },
      });
      return row;
    });
  }
}
