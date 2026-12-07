import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { Env } from '@audit/config';
import { ENV } from '../common/env';
import { DbService } from '../db/db.service';

export type JobHandler = (payload: any) => Promise<void>;

/**
 * Queue abstraction. `inline` runs handlers in-process (dev/test); `bullmq` uses Redis (production).
 * Business code never talks to BullMQ directly.
 */
@Injectable()
export class QueueService implements OnApplicationShutdown {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly log = new Logger('Queue');
  private bull: { queue: any; worker: any } | null = null;
  constructor(@Inject(ENV) private readonly env: Env) {}

  register(topic: string, h: JobHandler) {
    this.handlers.set(topic, h);
  }

  async start() {
    if (this.env.QUEUE_DRIVER !== 'bullmq' || this.bull) return;
    if (!this.env.REDIS_URL) throw new Error('REDIS_URL is required for QUEUE_DRIVER=bullmq');
    const { Queue, Worker } = await import('bullmq');
    const connection = { url: this.env.REDIS_URL } as any;
    const queue = new Queue('audit-jobs', { connection });
    const worker = new Worker(
      'audit-jobs',
      async (job) => {
        await this.run(job.name, job.data);
      },
      { connection },
    );
    worker.on('failed', (job, e) => this.log.error(`job ${job?.name} failed: ${e.message}`));
    this.bull = { queue, worker };
  }

  async enqueue(topic: string, payload: unknown) {
    if (this.bull)
      await this.bull.queue.add(topic, payload, {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 1000,
      });
    else await this.run(topic, payload);
  }
  private async run(topic: string, payload: unknown) {
    const h = this.handlers.get(topic);
    if (!h) {
      this.log.warn(`no handler for ${topic}`);
      return;
    }
    await h(payload);
  }
  async onApplicationShutdown() {
    await this.bull?.worker.close();
    await this.bull?.queue.close();
  }
}

/** Transactional outbox dispatcher: delivers events written in business transactions through the queue. */
@Injectable()
export class OutboxDispatcher implements OnApplicationShutdown {
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new Logger('Outbox');
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  start() {
    if (this.timer || this.env.APP_ENV === 'test') return;
    this.timer = setInterval(() => void this.drain().catch((e) => this.log.error(e.message)), 5000);
    this.timer.unref();
  }

  /** Processes pending events; returns how many were delivered. Failures are recorded and retried (max 10 attempts). */
  async drain(limit = 100): Promise<number> {
    const rows = await this.db.query(
      `SELECT id, topic, payload FROM outbox_events WHERE processed_at IS NULL AND attempts < 10 ORDER BY created_at LIMIT $1`,
      [limit],
    );
    let ok = 0;
    for (const r of rows) {
      try {
        await this.queue.enqueue(r.topic, r.payload);
        await this.db.query('UPDATE outbox_events SET processed_at=now(), attempts=attempts+1 WHERE id=$1', [
          r.id,
        ]);
        ok++;
      } catch (e: any) {
        await this.db.query('UPDATE outbox_events SET attempts=attempts+1, last_error=$2 WHERE id=$1', [
          r.id,
          String(e.message).slice(0, 500),
        ]);
      }
    }
    return ok;
  }
  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }
}
