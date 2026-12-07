import { Inject, Injectable } from '@nestjs/common';
import {
  GENESIS_HASH,
  HashableEvent,
  changedFields as diffFields,
  computeEventHash,
  redact,
  verifyChain,
} from '@audit/audit-logging';
import { DbService } from '../db/db.service';
import { currentContext } from '../common/context';
import { uuidv7 } from '../common/uuid';

export interface RecordInput {
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  entityVersion?: number | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  actorUserId?: string | null; // override when no request actor exists (e.g. login)
  actorSubject?: string | null;
  /** Write on its own connection so the event survives rollback of the surrounding business transaction. */
  detached?: boolean;
}

const LOCK_KEY = 727275;

@Injectable()
export class AuditService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async record(input: RecordInput): Promise<string> {
    const run = () => this.db.tx(() => this.append(input));
    return input.detached ? this.db.detached(run) : run();
  }

  private async append(i: RecordInput): Promise<string> {
    const ctx = currentContext();
    // Serialise appends so the hash chain has a single total order.
    await this.db.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    const last = await this.db.maybeOne<{ event_hash: string }>(
      'SELECT event_hash FROM audit_events ORDER BY seq DESC LIMIT 1',
    );
    const prev = last?.event_hash ?? GENESIS_HASH;
    const before = i.before === undefined ? null : redact(i.before);
    const after = i.after === undefined ? null : redact(i.after);
    const ev: HashableEvent = {
      id: uuidv7(),
      occurredAt: new Date().toISOString(),
      actorUserId: i.actorUserId ?? ctx.actorUserId,
      actorSubject: i.actorSubject ?? ctx.actorSubject,
      impersonatorUserId: ctx.impersonatorUserId,
      action: i.action,
      entityType: i.entityType ?? null,
      entityId: i.entityId ?? null,
      entityVersion: i.entityVersion ?? null,
      before,
      after,
      changedFields: before && after ? diffFields(before, after) : [],
      reason: i.reason ?? null,
      correlationId: ctx.correlationId,
      sourceIp: ctx.ip,
      userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      sourceApp: 'api',
      metadata: redact(i.metadata ?? {}),
    };
    const hash = computeEventHash(prev, ev);
    await this.db.query(
      `INSERT INTO audit_events (id, occurred_at, actor_user_id, actor_subject, impersonator_user_id, action, entity_type, entity_id,
         entity_version, before_json, after_json, changed_fields, reason, correlation_id, source_ip, user_agent, source_app, metadata, prev_hash, event_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [
        ev.id,
        ev.occurredAt,
        ev.actorUserId,
        ev.actorSubject,
        ev.impersonatorUserId,
        ev.action,
        ev.entityType,
        ev.entityId,
        ev.entityVersion,
        ev.before === null ? null : JSON.stringify(ev.before),
        ev.after === null ? null : JSON.stringify(ev.after),
        ev.changedFields,
        ev.reason,
        ev.correlationId,
        ev.sourceIp,
        ev.userAgent,
        ev.sourceApp,
        JSON.stringify(ev.metadata),
        prev,
        hash,
      ],
    );
    return ev.id;
  }

  async search(f: {
    action?: string;
    entityType?: string;
    entityId?: string;
    actorUserId?: string;
    from?: string;
    to?: string;
    correlationId?: string;
    page: number;
    pageSize: number;
  }) {
    const where: string[] = [];
    const p: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      p.push(v);
      where.push(sql.replace('?', `$${p.length}`));
    };
    if (f.action) add('e.action = ?', f.action);
    if (f.entityType) add('e.entity_type = ?', f.entityType);
    if (f.entityId) add('e.entity_id = ?', f.entityId);
    if (f.actorUserId) add('e.actor_user_id = ?', f.actorUserId);
    if (f.from) add('e.occurred_at >= ?', f.from);
    if (f.to) add('e.occurred_at <= ?', f.to);
    if (f.correlationId) add('e.correlation_id = ?', f.correlationId);
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number((await this.db.one(`SELECT count(*)::int AS n FROM audit_events e ${w}`, p)).n);
    const rows = await this.db.query(
      `SELECT e.seq::text, e.id, e.occurred_at, e.actor_user_id, u.display_name AS actor_name, e.action, e.entity_type, e.entity_id, e.entity_version,
              e.before_json, e.after_json, e.changed_fields, e.reason, e.correlation_id, e.source_ip, e.metadata, e.event_hash, e.prev_hash
         FROM audit_events e LEFT JOIN users u ON u.id = e.actor_user_id ${w}
        ORDER BY e.seq DESC LIMIT ${f.pageSize} OFFSET ${(f.page - 1) * f.pageSize}`,
      p,
    );
    return { items: rows, total, page: f.page, pageSize: f.pageSize };
  }

  /** Re-computes the entire chain in bounded batches. */
  async verify() {
    let lastSeq = '0';
    let prev = GENESIS_HASH;
    let checked = 0;
    for (;;) {
      const rows = await this.db.query(
        `SELECT seq::text, id, occurred_at, actor_user_id, actor_subject, impersonator_user_id, action, entity_type, entity_id, entity_version,
                before_json, after_json, changed_fields, reason, correlation_id, source_ip, user_agent, source_app, metadata, prev_hash, event_hash
           FROM audit_events WHERE audit_events.seq > $1 ORDER BY audit_events.seq ASC LIMIT 1000`,
        [lastSeq],
      );
      if (!rows.length) break;
      const events = rows.map((r) => ({
        seq: r.seq,
        id: r.id,
        occurredAt: new Date(r.occurred_at).toISOString(),
        actorUserId: r.actor_user_id,
        actorSubject: r.actor_subject,
        impersonatorUserId: r.impersonator_user_id,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        entityVersion: r.entity_version,
        before: r.before_json,
        after: r.after_json,
        changedFields: r.changed_fields,
        reason: r.reason,
        correlationId: r.correlation_id,
        sourceIp: r.source_ip,
        userAgent: r.user_agent,
        sourceApp: r.source_app,
        metadata: r.metadata,
        prevHash: r.prev_hash.trim(),
        eventHash: r.event_hash.trim(),
      }));
      const res = verifyChain(events, prev);
      checked += res.checked;
      if (!res.ok) return { ok: false, checked, brokenAt: res.brokenAt };
      prev = events[events.length - 1]!.eventHash;
      lastSeq = events[events.length - 1]!.seq;
    }
    return { ok: true, checked };
  }
}
