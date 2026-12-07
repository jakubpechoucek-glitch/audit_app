import { Inject, Injectable } from '@nestjs/common';
import { EntityInput, EntityUpdate } from '@audit/contracts';
import { AuditService } from '../audit/audit.service';
import { AccessService } from '../access/access.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, conflict, notFound } from '../common/errors';
import { DbService } from '../db/db.service';

export const normalizeName = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const VERSION_COLS = `name, owner_user_id, owner_name, segment_id, department_id, related_department_ids, description, background,
  key_it_applications, key_products_services, key_regulations, key_strategies_projects, other_information, effective_from, effective_to,
  classification, previous_audit_date, audit_frequency_months, status`;

const SORTS: Record<string, string> = {
  code: 'e.code',
  name: 'lower(ev.name)',
  updated: 'e.updated_at',
  previousAudit: 'ev.previous_audit_date',
};

function toDb(i: Partial<EntityInput>) {
  return {
    name: i.name,
    owner_user_id: i.ownerUserId,
    owner_name: i.ownerName,
    segment_id: i.segmentId,
    department_id: i.departmentId,
    related_department_ids: i.relatedDepartmentIds,
    description: i.description,
    background: i.background,
    key_it_applications: i.keyItApplications,
    key_products_services: i.keyProductsServices,
    key_regulations: i.keyRegulations,
    key_strategies_projects: i.keyStrategiesProjects,
    other_information: i.otherInformation,
    effective_from: i.effectiveFrom,
    effective_to: i.effectiveTo,
    classification: i.classification,
    previous_audit_date: i.previousAuditDate,
    audit_frequency_months: i.auditFrequencyMonths,
    status: i.status,
  } as Record<string, unknown>;
}

@Injectable()
export class EntitiesService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
  ) {}

  private selectSql = `
    SELECT e.id, e.code, e.current_version_no AS version, e.is_archived, e.created_at, e.updated_at,
           ev.name, ev.owner_user_id, ev.owner_name, ou.display_name AS owner_user_name, ev.segment_id, sd.name AS segment_name,
           ev.department_id, dd.name AS department_name, ev.related_department_ids, ev.description, ev.background,
           ev.key_it_applications, ev.key_products_services, ev.key_regulations, ev.key_strategies_projects, ev.other_information,
           ev.effective_from, ev.effective_to, ev.classification, ev.previous_audit_date, ev.audit_frequency_months, ev.status
      FROM auditable_entities e
      JOIN auditable_entity_versions ev ON ev.entity_id = e.id AND ev.version_no = e.current_version_no
      LEFT JOIN users ou ON ou.id = ev.owner_user_id
      LEFT JOIN departments sd ON sd.id = ev.segment_id
      LEFT JOIN departments dd ON dd.id = ev.department_id`;

  /** Builds WHERE for list/export. Visibility is part of the SQL so pagination counts never leak hidden rows. */
  private filters(user: AuthUser, q: any, params: unknown[]) {
    const w: string[] = [this.access.entityVisibilitySql(user, params)];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      w.push(sql.replace('?', `$${params.length}`));
    };
    if (!q.includeArchived) w.push('NOT e.is_archived');
    if (q.q) {
      params.push(`%${String(q.q).replace(/[%_\\]/g, '\\$&')}%`);
      const n = params.length;
      w.push(
        `(e.code ILIKE $${n} OR ev.name ILIKE $${n} OR ev.owner_name ILIKE $${n} OR ev.description ILIKE $${n})`,
      );
    }
    if (q.classification) add('ev.classification = ?', q.classification);
    if (q.departmentId) add('(ev.department_id = ? )', q.departmentId);
    if (q.segmentId) add('ev.segment_id = ?', q.segmentId);
    if (q.status) add('ev.status = ?', q.status);
    return w.join(' AND ');
  }

  async list(user: AuthUser, q: any) {
    const params: unknown[] = [];
    const where = this.filters(user, q, params);
    const total = Number(
      (
        await this.db.one(
          `SELECT count(*)::int AS n FROM auditable_entities e JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no WHERE ${where}`,
          params,
        )
      ).n,
    );
    const order = `${SORTS[q.sort] ?? SORTS.code} ${q.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, e.code`;
    const items = await this.db.query(
      `${this.selectSql} WHERE ${where} ORDER BY ${order} LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      params,
    );
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  async exportRows(user: AuthUser, q: any) {
    const params: unknown[] = [];
    const where = this.filters(user, q, params);
    return this.db.query(`${this.selectSql} WHERE ${where} ORDER BY e.code LIMIT 10000`, params);
  }

  async get(user: AuthUser, id: string) {
    await this.access.assertEntityVisible(user, id, { logRead: true });
    return this.db.one(`${this.selectSql} WHERE e.id = $1`, [id]);
  }

  async versions(user: AuthUser, id: string) {
    await this.access.assertEntityVisible(user, id);
    return this.db.query(
      `SELECT v.version_no, v.name, v.classification, v.status, v.change_reason, v.created_at, u.display_name AS changed_by_name,
              row_to_json(v) AS snapshot
         FROM auditable_entity_versions v LEFT JOIN users u ON u.id = v.changed_by WHERE v.entity_id = $1 ORDER BY v.version_no DESC`,
      [id],
    );
  }

  async findDuplicates(name: string, code?: string, excludeId?: string) {
    return this.db.query(
      `SELECT e.id, e.code, ev.name FROM auditable_entities e JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no
        WHERE NOT e.is_archived AND ($3::uuid IS NULL OR e.id <> $3)
          AND (regexp_replace(lower(ev.name), '[^a-z0-9]+', ' ', 'g') = $1 OR ($2::text IS NOT NULL AND upper(e.code) = upper($2)))`,
      [normalizeName(name), code ?? null, excludeId ?? null],
    );
  }

  async create(
    user: AuthUser,
    input: EntityInput,
    opts: { allowDuplicate?: boolean; importJobId?: string } = {},
  ) {
    return this.db.tx(async () => {
      const dups = await this.findDuplicates(input.name, input.code);
      const codeClash = dups.find((d) => d.code.toUpperCase() === input.code.toUpperCase());
      if (codeClash)
        throw conflict('DUPLICATE_CODE', `Entity code ${input.code} already exists`, { existing: codeClash });
      if (dups.length && !opts.allowDuplicate)
        throw conflict('DUPLICATE_SUSPECTED', 'An entity with the same name already exists', {
          candidates: dups,
        });
      const e = await this.db.one(
        'INSERT INTO auditable_entities (code, created_by) VALUES ($1,$2) RETURNING id',
        [input.code, user.id],
      );
      const cols = toDb(input);
      const keys = Object.keys(cols);
      await this.db.query(
        `INSERT INTO auditable_entity_versions (entity_id, version_no, ${keys.join(',')}, change_reason, changed_by) VALUES ($1,1,${keys.map((_, i) => `$${i + 3}`).join(',')},$2,$${keys.length + 3})`,
        [
          e.id,
          opts.importJobId ? `Imported (job ${opts.importJobId})` : 'Created',
          ...keys.map((k) => cols[k] ?? null),
          user.id,
        ],
      );
      const created = await this.db.one(`${this.selectSql} WHERE e.id = $1`, [e.id]);
      await this.audit.record({
        action: 'ENTITY_CREATED',
        entityType: 'auditable_entity',
        entityId: e.id,
        entityVersion: 1,
        after: created,
        metadata: opts.importJobId ? { importJobId: opts.importJobId } : {},
      });
      return created;
    });
  }

  async update(user: AuthUser, id: string, patch: EntityUpdate) {
    await this.access.assertEntityVisible(user, id);
    return this.db.tx(async () => {
      const head = await this.db.maybeOne('SELECT * FROM auditable_entities WHERE id = $1 FOR UPDATE', [id]);
      if (!head) throw notFound('Auditable entity');
      if (head.is_archived) throw new AppError(409, 'ENTITY_ARCHIVED', 'Archived entities cannot be edited');
      if (head.current_version_no !== patch.expectedVersion)
        throw conflict('STALE_VERSION', 'The entity was modified by someone else; reload and retry', {
          currentVersion: head.current_version_no,
        });
      const before = await this.db.one(`${this.selectSql} WHERE e.id = $1`, [id]);
      const { expectedVersion, reason, ...fields } = patch as any;
      const changes = toDb(fields);
      const cur = await this.db.one(
        `SELECT ${VERSION_COLS} FROM auditable_entity_versions WHERE entity_id=$1 AND version_no=$2`,
        [id, head.current_version_no],
      );
      const merged: Record<string, unknown> = { ...cur };
      for (const [k, v] of Object.entries(changes)) if (v !== undefined) merged[k] = v;
      const keys = Object.keys(merged);
      const next = head.current_version_no + 1;
      // A new immutable version row is written; historical versions (and the assessments that snapshot them) are never overwritten.
      await this.db.query(
        `INSERT INTO auditable_entity_versions (entity_id, version_no, ${keys.join(',')}, change_reason, changed_by) VALUES ($1,$2,${keys.map((_, i) => `$${i + 3}`).join(',')},$${keys.length + 3},$${keys.length + 4})`,
        [id, next, ...keys.map((k) => merged[k]), reason, user.id],
      );
      await this.db.query(
        'UPDATE auditable_entities SET current_version_no=$2, updated_at=now() WHERE id=$1',
        [id, next],
      );
      const after = await this.db.one(`${this.selectSql} WHERE e.id = $1`, [id]);
      await this.audit.record({
        action: 'ENTITY_UPDATED',
        entityType: 'auditable_entity',
        entityId: id,
        entityVersion: next,
        before,
        after,
        reason,
      });
      return after;
    });
  }

  async archive(user: AuthUser, id: string, a: { expectedVersion: number; reason: string }) {
    await this.access.assertEntityVisible(user, id);
    return this.db.tx(async () => {
      const head = await this.db.maybeOne('SELECT * FROM auditable_entities WHERE id = $1 FOR UPDATE', [id]);
      if (!head) throw notFound('Auditable entity');
      if (head.current_version_no !== a.expectedVersion)
        throw conflict('STALE_VERSION', 'The entity was modified by someone else', {
          currentVersion: head.current_version_no,
        });
      if (head.is_archived) throw new AppError(409, 'ALREADY_ARCHIVED', 'Entity is already archived');
      const before = await this.db.one(`${this.selectSql} WHERE e.id = $1`, [id]);
      const next = head.current_version_no + 1;
      await this.db.query(
        `INSERT INTO auditable_entity_versions (entity_id, version_no, ${VERSION_COLS.replace('status', 'status')}, change_reason, changed_by)
         SELECT entity_id, $2, ${VERSION_COLS.replace(/\bstatus\b/, "'ARCHIVED'")}, $3, $4 FROM auditable_entity_versions WHERE entity_id=$1 AND version_no=$5`,
        [id, next, a.reason, user.id, head.current_version_no],
      );
      await this.db.query(
        'UPDATE auditable_entities SET current_version_no=$2, is_archived=true, archived_at=now(), archived_by=$3, updated_at=now() WHERE id=$1',
        [id, next, user.id],
      );
      const after = await this.db.one(`${this.selectSql} WHERE e.id = $1`, [id]);
      await this.audit.record({
        action: 'ENTITY_ARCHIVED',
        entityType: 'auditable_entity',
        entityId: id,
        entityVersion: next,
        before,
        after,
        reason: a.reason,
      });
      return after;
    });
  }

  departments() {
    return this.db.query(
      'SELECT id, code, name, kind, parent_id, is_active FROM departments WHERE is_active ORDER BY name',
    );
  }
}
