import { createHash } from 'node:crypto';

export const GENESIS_HASH = '0'.repeat(64);

/** Deterministic JSON: object keys sorted recursively, undefined dropped, Dates as ISO strings. */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value));
}
function sortValue(v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null || typeof v !== 'object') return v;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(sortValue);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v as object).sort()) {
    const val = (v as Record<string, unknown>)[k];
    if (val !== undefined) out[k] = sortValue(val);
  }
  return out;
}

const SENSITIVE_KEY =
  /(password|passwd|secret|token|authorization|api[_-]?key|cookie|private[_-]?key|client[_-]?secret|csrf)/i;
export const REDACTED = '[REDACTED]';

/** Deep-redacts values whose key looks sensitive. Attachment bytes must never be passed in. */
export function redact<T>(value: T, depth = 0): T {
  if (depth > 12) return REDACTED as unknown as T;
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Buffer.isBuffer(value)) return `[BINARY ${value.length} bytes omitted]` as unknown as T;
  if (Array.isArray(value)) return value.map((x) => redact(x, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1);
  }
  return out as T;
}

/** Names of top-level fields whose values differ between two snapshots. */
export function changedFields(before: unknown, after: unknown): string[] {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(b), ...Object.keys(a)]);
  return [...keys].filter((k) => canonicalize(b[k]) !== canonicalize(a[k])).sort();
}

export interface HashableEvent {
  id: string;
  occurredAt: string; // ISO-8601 UTC, millisecond precision
  actorUserId: string | null;
  actorSubject: string | null;
  impersonatorUserId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  entityVersion: number | null;
  before: unknown;
  after: unknown;
  changedFields: string[];
  reason: string | null;
  correlationId: string | null;
  sourceIp: string | null;
  userAgent: string | null;
  sourceApp: string;
  metadata: unknown;
}

export function pickHashable(e: HashableEvent): HashableEvent {
  return {
    id: e.id,
    occurredAt: e.occurredAt,
    actorUserId: e.actorUserId,
    actorSubject: e.actorSubject,
    impersonatorUserId: e.impersonatorUserId,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    entityVersion: e.entityVersion,
    before: e.before,
    after: e.after,
    changedFields: e.changedFields,
    reason: e.reason,
    correlationId: e.correlationId,
    sourceIp: e.sourceIp,
    userAgent: e.userAgent,
    sourceApp: e.sourceApp,
    metadata: e.metadata,
  };
}

export function computeEventHash(prevHash: string, e: HashableEvent): string {
  return createHash('sha256')
    .update(prevHash)
    .update('\n')
    .update(canonicalize(pickHashable(e)))
    .digest('hex');
}

export interface ChainVerification {
  ok: boolean;
  checked: number;
  brokenAt?: { id: string; seq: string; reason: 'PREV_HASH_MISMATCH' | 'HASH_MISMATCH' };
}

/** Verifies an ordered (ascending seq) slice. `expectedPrev` is the hash preceding the first event. */
export function verifyChain(
  events: Array<HashableEvent & { seq: string; prevHash: string; eventHash: string }>,
  expectedPrev: string = GENESIS_HASH,
): ChainVerification {
  let prev = expectedPrev;
  let n = 0;
  for (const e of events) {
    if (e.prevHash !== prev)
      return { ok: false, checked: n, brokenAt: { id: e.id, seq: e.seq, reason: 'PREV_HASH_MISMATCH' } };
    if (computeEventHash(e.prevHash, e) !== e.eventHash)
      return { ok: false, checked: n, brokenAt: { id: e.id, seq: e.seq, reason: 'HASH_MISMATCH' } };
    prev = e.eventHash;
    n++;
  }
  return { ok: true, checked: n };
}
