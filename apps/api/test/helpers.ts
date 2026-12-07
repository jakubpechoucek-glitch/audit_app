import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createApp } from '../src/bootstrap';
import { DbService } from '../src/db/db.service';
import { uuidv7 } from '../src/common/uuid';

export interface Client {
  userId: string;
  email: string;
  get(url: string): request.Test;
  post(url: string, body?: unknown): request.Test;
  put(url: string, body?: unknown): request.Test;
  patch(url: string, body?: unknown): request.Test;
  del(url: string, body?: unknown): request.Test;
  csrf: string;
}

export class TestApp {
  app!: NestExpressApplication;
  db!: DbService;
  private clients = new Map<string, Client>();

  static async create() {
    const t = new TestApp();
    t.app = await createApp({ logger: false });
    await t.app.init();
    t.db = t.app.get(DbService);
    return t;
  }
  async close() {
    await this.app.close();
  }
  get server() {
    return this.app.getHttpServer();
  }

  /** Creates (or reuses) a dev user with the given role codes. */
  async user(name: string, roles: string[], opts: { departmentId?: string | null } = {}) {
    const email = `${name}@test.invalid`;
    let u = await this.db.maybeOne('SELECT id FROM users WHERE lower(email)=lower($1)', [email]);
    if (!u) u = await this.db.one(`INSERT INTO users (email, display_name, is_dev_user, department_id) VALUES ($1,$2,true,$3) RETURNING id`, [email, name, opts.departmentId ?? null]);
    await this.db.query('DELETE FROM user_roles WHERE user_id = $1', [u.id]);
    for (const r of roles) await this.db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [u.id, r]);
    this.clients.delete(email);
    return { id: u.id as string, email };
  }

  async as(name: string): Promise<Client> {
    const email = `${name}@test.invalid`;
    const hit = this.clients.get(email);
    if (hit) return hit;
    const agent = request.agent(this.server);
    const login = await agent.post('/api/auth/dev/login').send({ email });
    if (login.status >= 300) throw new Error(`login failed for ${email}: ${login.status} ${JSON.stringify(login.body)}`);
    const csrf = login.body.csrfToken as string;
    const row = await this.db.one('SELECT id FROM users WHERE lower(email)=lower($1)', [email]);
    const c: Client = {
      userId: row.id, email, csrf,
      get: (u) => agent.get(u),
      post: (u, b) => agent.post(u).set('x-csrf-token', csrf).send(b as any),
      put: (u, b) => agent.put(u).set('x-csrf-token', csrf).send(b as any),
      patch: (u, b) => agent.patch(u).set('x-csrf-token', csrf).send(b as any),
      del: (u, b) => agent.delete(u).set('x-csrf-token', csrf).send(b as any),
    };
    this.clients.set(email, c);
    return c;
  }
  anonymous() {
    return request(this.server);
  }
  async department(code: string, name = code, kind = 'DEPARTMENT') {
    const r = await this.db.maybeOne('SELECT id FROM departments WHERE code=$1', [code]);
    if (r) return r.id as string;
    return (await this.db.one('INSERT INTO departments (code, name, kind) VALUES ($1,$2,$3) RETURNING id', [code, name, kind])).id as string;
  }
}
export const uniq = (p: string) => `${p}-${uuidv7().slice(-8).toUpperCase()}`;
