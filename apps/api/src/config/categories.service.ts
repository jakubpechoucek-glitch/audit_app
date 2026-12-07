import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { conflict, notFound } from '../common/errors';
import { DbService } from '../db/db.service';

/** Categories are versioned: every change writes a NEW version used by assessments created afterwards. */
@Injectable()
export class CategoriesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  list() {
    return this.db.query(
      `SELECT c.id, c.code, v.id AS version_id, v.version_no, v.name, v.description, v.sort_order, v.is_active, v.effective_from, v.created_at
         FROM risk_categories c JOIN risk_category_versions v ON v.category_id = c.id AND v.version_no = (SELECT max(version_no) FROM risk_category_versions WHERE category_id = c.id)
        ORDER BY v.sort_order, c.code`,
    );
  }
  history(categoryId: string) {
    return this.db.query(
      'SELECT id, version_no, name, description, sort_order, is_active, effective_from, created_at FROM risk_category_versions WHERE category_id=$1 ORDER BY version_no DESC',
      [categoryId],
    );
  }
  async create(
    user: AuthUser,
    input: { code?: string; name: string; description?: string | null; isActive: boolean; sortOrder: number },
  ) {
    return this.db.tx(async () => {
      const code =
        input.code ??
        input.name
          .toUpperCase()
          .replace(/&/g, 'AND')
          .replace(/[^A-Z0-9]+/g, '_')
          .replace(/^_|_$/g, '');
      if (await this.db.maybeOne('SELECT 1 FROM risk_categories WHERE code=$1', [code]))
        throw conflict('DUPLICATE_CODE', `Category ${code} already exists`);
      const c = await this.db.one('INSERT INTO risk_categories (code) VALUES ($1) RETURNING id', [code]);
      await this.db.query(
        'INSERT INTO risk_category_versions (category_id, version_no, name, description, sort_order, is_active, created_by) VALUES ($1,1,$2,$3,$4,$5,$6)',
        [c.id, input.name, input.description ?? null, input.sortOrder, input.isActive, user.id],
      );
      await this.audit.record({
        action: 'CATEGORY_CREATED',
        entityType: 'risk_category',
        entityId: c.id,
        entityVersion: 1,
        after: { code, ...input },
      });
      return this.list().then((l) => l.find((x) => x.id === c.id));
    });
  }
  async newVersion(
    user: AuthUser,
    id: string,
    input: { name: string; description?: string | null; isActive: boolean; sortOrder: number },
  ) {
    return this.db.tx(async () => {
      const cat = await this.db.maybeOne('SELECT id FROM risk_categories WHERE id=$1 FOR UPDATE', [id]);
      if (!cat) throw notFound('Risk category');
      const cur = await this.db.one(
        'SELECT * FROM risk_category_versions WHERE category_id=$1 ORDER BY version_no DESC LIMIT 1',
        [id],
      );
      const next = cur.version_no + 1;
      await this.db.query(
        'INSERT INTO risk_category_versions (category_id, version_no, name, description, sort_order, is_active, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [id, next, input.name, input.description ?? null, input.sortOrder, input.isActive, user.id],
      );
      await this.audit.record({
        action: 'CATEGORY_VERSIONED',
        entityType: 'risk_category',
        entityId: id,
        entityVersion: next,
        before: {
          name: cur.name,
          description: cur.description,
          sortOrder: cur.sort_order,
          isActive: cur.is_active,
        },
        after: input,
        metadata: {
          note: 'Applies to assessments created from now on; approved assessments keep the version they were approved with',
        },
      });
      return (await this.list()).find((x) => x.id === id);
    });
  }
}
