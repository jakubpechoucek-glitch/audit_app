import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { loadEnv } from '@audit/config';

// DATE columns stay as 'YYYY-MM-DD' strings (no timezone shifting); NUMERIC stays string (never float).
types.setTypeParser(1082, (v: string) => v);

export const txStore = new AsyncLocalStorage<PoolClient>();

@Injectable()
export class DbService implements OnApplicationShutdown {
  readonly pool: Pool;
  constructor() {
    const env = loadEnv();
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 30_000,
    });
  }

  async query<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    const c = txStore.getStore();
    const r = await (c ?? this.pool).query<T>(sql, params as any[]);
    return r.rows;
  }
  async one<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.query<T>(sql, params);
    if (rows.length !== 1) throw new Error(`Expected exactly one row, got ${rows.length}`);
    return rows[0]!;
  }
  async maybeOne<T extends QueryResultRow = any>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }
  /** Runs fn in a transaction. Nested calls join the outer transaction (no savepoints). */
  async tx<T>(fn: () => Promise<T>): Promise<T> {
    if (txStore.getStore()) return fn();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await txStore.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
  /** Runs fn OUTSIDE any ambient transaction (own connection) – used for events that must survive rollbacks. */
  detached<T>(fn: () => Promise<T>): Promise<T> {
    return txStore.exit(fn);
  }
  async ping(): Promise<boolean> {
    await this.pool.query('SELECT 1');
    return true;
  }
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

export type Row = Record<string, any>;

/** Adapts DbService to the pg-like `{ rows }` shape used by seed helpers. */
export const asQueryable = (db: DbService) => ({
  query: async (sql: string, params: unknown[] = []) => ({ rows: await db.query(sql, params) }),
});
