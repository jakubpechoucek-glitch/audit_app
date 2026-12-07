import { Controller, Get, Header, Inject, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { auditEventQuery } from '@audit/contracts';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { ZQuery } from '../common/zod';
import { csvEscape } from '../common/csv';
import { AuditService } from './audit.service';

@ApiTags('audit-log')
@Controller('audit-events')
export class AuditController {
  constructor(@Inject(AuditService) private readonly audit: AuditService) {}

  @RequirePermissions('auditlog.view')
  @Get()
  async list(@ZQuery(auditEventQuery) q: any, @CurrentUser() u: AuthUser) {
    // Access to the audit log is itself audited.
    await this.audit.record({
      action: 'AUDIT_LOG_VIEWED',
      entityType: 'audit_log',
      metadata: { filters: { ...q, page: undefined, pageSize: undefined } },
    });
    return this.audit.search(q);
  }

  @RequirePermissions('auditlog.view')
  @Get('verify')
  async verify() {
    const r = await this.audit.verify();
    await this.audit.record({
      action: 'AUDIT_LOG_VERIFIED',
      entityType: 'audit_log',
      metadata: { ok: r.ok, checked: r.checked },
    });
    return r;
  }

  @RequirePermissions('auditlog.export')
  @Get('export')
  @Header('Cache-Control', 'no-store')
  async export(@ZQuery(auditEventQuery) q: any, @Res() res: Response) {
    const { items } = await this.audit.search({ ...q, page: 1, pageSize: 5000 });
    await this.audit.record({
      action: 'AUDIT_LOG_EXPORTED',
      entityType: 'audit_log',
      metadata: { filters: { ...q, page: undefined, pageSize: undefined }, rows: items.length },
    });
    const head = [
      'seq',
      'occurred_at',
      'actor',
      'action',
      'entity_type',
      'entity_id',
      'entity_version',
      'changed_fields',
      'reason',
      'correlation_id',
      'event_hash',
    ];
    const lines = [head.join(',')].concat(
      items.map((r: any) =>
        [
          r.seq,
          new Date(r.occurred_at).toISOString(),
          r.actor_name ?? r.actor_user_id,
          r.action,
          r.entity_type,
          r.entity_id,
          r.entity_version,
          (r.changed_fields ?? []).join('|'),
          r.reason,
          r.correlation_id,
          r.event_hash,
        ]
          .map(csvEscape)
          .join(','),
      ),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-events.csv"');
    res.send(lines.join('\r\n'));
  }
}
