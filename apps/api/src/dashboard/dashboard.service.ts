import { Inject, Injectable } from '@nestjs/common';
import { hasPermission } from '@audit/authorization';
import { AccessService } from '../access/access.service';
import { ApprovalService } from '../approvals/approval.service';
import type { AuthUser } from '../auth/auth.types';
import { SettingsService } from '../common/settings.service';
import { DbService } from '../db/db.service';
import { NotificationService } from '../notifications/notification.service';

/** Widgets are included per permission, and every entity-derived figure is restricted to entities the user may see. */
@Injectable()
export class DashboardService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(ApprovalService) private readonly approvals: ApprovalService,
    @Inject(SettingsService) private readonly settings: SettingsService,
    @Inject(NotificationService) private readonly notifications: NotificationService,
  ) {}

  async get(user: AuthUser) {
    const out: Record<string, unknown> = { generatedAt: new Date().toISOString(), widgets: [] as string[] };
    const widgets = out.widgets as string[];
    const add = (name: string, v: unknown) => {
      out[name] = v;
      widgets.push(name);
    };

    if (hasPermission(user, 'cycle.view')) {
      add(
        'cycles',
        await this.db.query(
          `SELECT c.id, c.year, c.name, c.revision, c.status, c.is_production, r.is_demo AS demo_rules FROM audit_cycles c JOIN scoring_rule_sets r ON r.id=c.scoring_rule_set_id WHERE c.status <> 'SUPERSEDED' ORDER BY c.year DESC, c.revision DESC LIMIT 5`,
        ),
      );
    }
    if (hasPermission(user, 'assessment.view')) {
      const params: unknown[] = [];
      const vis = this.access.entityVisibilitySql(user, params);
      const from = `FROM risk_assessments a JOIN auditable_entities e ON e.id=a.entity_id JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no WHERE ${vis} AND ${this.access.assessmentStatusSql(user)}`;
      const byStatus = await this.db.query(
        `SELECT a.status, count(*)::int AS n ${from} GROUP BY a.status`,
        params,
      );
      add('assessmentsByStatus', Object.fromEntries(byStatus.map((r) => [r.status, r.n])));
      const rating = await this.db.query(
        `SELECT coalesce(a.final_composite_code,'UNRATED') AS rating, count(*)::int AS n ${from} AND a.status IN ('APPROVED','LOCKED') GROUP BY 1`,
        params,
      );
      add('ratingDistribution', Object.fromEntries(rating.map((r) => [r.rating, r.n])));
      if (hasPermission(user, 'assessment.create') || hasPermission(user, 'assessment.review')) {
        const days = (await this.settings.get('dashboard.overdue_days')) ?? 14;
        const p2 = [...params, days];
        const stale = await this.db.query(
          `SELECT a.id, a.status, e.code AS entity_code, ev.name AS entity_name, a.updated_at ${from} AND a.status IN ('DRAFT','RETURNED') AND a.updated_at < now() - ($${p2.length}::int * interval '1 day') ORDER BY a.updated_at LIMIT 10`,
          p2,
        );
        add('overdueAssessments', { thresholdDays: days, items: stale });
        const mine = await this.db.query(
          `SELECT a.id, a.status, e.code AS entity_code, ev.name AS entity_name ${from} AND a.assessor_id=$${params.length + 1} AND a.status IN ('DRAFT','RETURNED') ORDER BY a.updated_at LIMIT 10`,
          [...params, user.id],
        );
        add('myAssessments', mine);
      }
      const p3: unknown[] = [];
      const inbox = await this.approvals.inbox(user, this.access.entityVisibilitySql(user, p3), p3);
      add('pendingApprovals', {
        count: inbox.filter((i: any) => i.canDecide).length,
        blockedBySod: inbox.filter((i: any) => !i.canDecide).length,
      });
    }
    if (hasPermission(user, 'plan.view')) {
      const draft = hasPermission(user, 'plan.view.draft');
      add(
        'plans',
        await this.db.query(
          `SELECT p.cycle_id, p.name, v.id AS version_id, v.version_no, v.status FROM annual_audit_plans p JOIN LATERAL (SELECT * FROM annual_audit_plan_versions WHERE plan_id=p.id AND ($1 OR status IN ('APPROVED','SUPERSEDED')) ORDER BY version_no DESC LIMIT 1) v ON true`,
          [draft],
        ),
      );
    }
    add(
      'unreadNotifications',
      (await this.notifications.list(user.id, 200)).filter((n: any) => !n.read_at).length,
    );
    return out;
  }
}
