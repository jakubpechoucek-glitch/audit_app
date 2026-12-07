import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestApp, uniq } from '../helpers';
import { OutboxDispatcher, QueueService } from '../../src/queue/queue.service';

// Needs a real Redis: INTEGRATION_REDIS_URL=redis://localhost:6379 (provided by CI).
const REDIS = process.env.INTEGRATION_REDIS_URL;
const wait = async (cond: () => boolean, ms = 10_000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for job');
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe.skipIf(!REDIS)('BullMQ queue + outbox (real Redis)', () => {
  let t: TestApp;
  let queue: QueueService;
  const seen: any[] = [];
  const topic = uniq('it.topic');

  beforeAll(async () => {
    t = await TestApp.create();
    queue = new QueueService({ QUEUE_DRIVER: 'bullmq', REDIS_URL: REDIS } as any);
    queue.register(topic, async (p) => void seen.push(p));
    await queue.start();
  });
  afterAll(async () => {
    await queue.onApplicationShutdown();
    await t.close();
  });

  it('delivers an enqueued job to the registered handler', async () => {
    await queue.enqueue(topic, { n: 1 });
    await wait(() => seen.length === 1);
    expect(seen[0]).toEqual({ n: 1 });
  });

  it('requires REDIS_URL when the bullmq driver is selected', async () => {
    const q = new QueueService({ QUEUE_DRIVER: 'bullmq' } as any);
    await expect(q.start()).rejects.toThrow(/REDIS_URL/);
  });

  it('outbox dispatcher moves pending outbox rows through the queue and marks them processed', async () => {
    const row = await t.db.one(`INSERT INTO outbox_events (topic, payload) VALUES ($1,$2) RETURNING id`, [
      topic,
      JSON.stringify({ n: 2 }),
    ]);
    const outbox = new OutboxDispatcher(t.db, queue, { APP_ENV: 'test' } as any);
    const delivered = await outbox.drain();
    expect(delivered).toBeGreaterThanOrEqual(1);
    await wait(() => seen.some((p) => p.n === 2));
    const after = await t.db.one('SELECT processed_at, attempts FROM outbox_events WHERE id=$1', [row.id]);
    expect(after.processed_at).not.toBeNull();
    expect(after.attempts).toBe(1);
  });

  it('a failing handler is attempted and does not crash the worker', async () => {
    const failing = uniq('it.fail');
    let calls = 0;
    queue.register(failing, async () => {
      calls++;
      throw new Error('boom');
    });
    await queue.enqueue(failing, {});
    await wait(() => calls >= 1);
    expect(calls).toBeGreaterThanOrEqual(1);
  });
});
