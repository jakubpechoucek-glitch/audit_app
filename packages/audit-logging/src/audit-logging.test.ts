import { describe, expect, it } from 'vitest';
import {
  GENESIS_HASH,
  canonicalize,
  changedFields,
  computeEventHash,
  redact,
  verifyChain,
  type HashableEvent,
} from './index';

const ev = (i: number, extra: Partial<HashableEvent> = {}): HashableEvent => ({
  id: `id-${i}`,
  occurredAt: `2027-01-0${i}T00:00:00.000Z`,
  actorUserId: 'u',
  actorSubject: 's',
  impersonatorUserId: null,
  action: 'X',
  entityType: 'T',
  entityId: 'e',
  entityVersion: i,
  before: { a: 1 },
  after: { a: 2 },
  changedFields: ['a'],
  reason: null,
  correlationId: 'c',
  sourceIp: '127.0.0.1',
  userAgent: 'ua',
  sourceApp: 'api',
  metadata: {},
  ...extra,
});
function chain(n: number) {
  let prev = GENESIS_HASH;
  return Array.from({ length: n }, (_, k) => {
    const e = ev(k + 1);
    const h = computeEventHash(prev, e);
    const row = { ...e, seq: String(k + 1), prevHash: prev, eventHash: h };
    prev = h;
    return row;
  });
}

describe('canonicalize', () => {
  it('is key-order independent', () =>
    expect(canonicalize({ b: 1, a: { d: 1, c: 2 } })).toBe(canonicalize({ a: { c: 2, d: 1 }, b: 1 })));
});
describe('redact', () => {
  it('masks secrets recursively and omits binaries', () => {
    const r = redact({
      user: 'a',
      password: 'x',
      nested: { apiKey: 'k', list: [{ token: 't', ok: 1 }] },
      bytes: Buffer.from('abc'),
    });
    expect(r.password).toBe('[REDACTED]');
    expect(r.nested.apiKey).toBe('[REDACTED]');
    expect(r.nested.list[0]).toEqual({ token: '[REDACTED]', ok: 1 });
    expect(String(r.bytes)).toContain('omitted');
    expect(r.user).toBe('a');
  });
});
describe('changedFields', () => {
  it('lists differing top-level keys', () =>
    expect(changedFields({ a: 1, b: 2 }, { a: 1, b: 3, c: 1 })).toEqual(['b', 'c']));
});
describe('hash chain', () => {
  it('verifies an intact chain', () => expect(verifyChain(chain(5))).toEqual({ ok: true, checked: 5 }));
  it('detects a modified payload', () => {
    const c = chain(4);
    c[2] = { ...c[2], after: { a: 999 } };
    const r = verifyChain(c);
    expect(r.ok).toBe(false);
    expect(r.brokenAt).toMatchObject({ id: 'id-3', reason: 'HASH_MISMATCH' });
  });
  it('detects a removed event', () => {
    const c = chain(4);
    c.splice(1, 1);
    expect(verifyChain(c).brokenAt?.reason).toBe('PREV_HASH_MISMATCH');
  });
  it('detects a re-linked chain with recomputed hash only if prev matches', () => {
    const c = chain(3);
    c[1] = { ...c[1], prevHash: 'f'.repeat(64) };
    expect(verifyChain(c).ok).toBe(false);
  });
});
