import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { entityInput } from '@audit/contracts';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { csvEscape, safeCell } from '../common/csv';
import { AppError, badRequest, notFound } from '../common/errors';
import { DbService } from '../db/db.service';
import { EntitiesService, normalizeName } from './entities.service';

export const MAX_IMPORT_ROWS = 2000;

const HEADER_MAP: Record<string, string> = {
  code: 'code',
  entitycode: 'code',
  ref: 'code',
  name: 'name',
  auditableentity: 'name',
  entity: 'name',
  entityname: 'name',
  owner: 'owner',
  auditableentityowner: 'owner',
  entityowner: 'owner',
  segment: 'segment',
  segmentgroupbusinessunit: 'segment',
  businessunit: 'segment',
  segmentbusinessunit: 'segment',
  department: 'department',
  divisiondepartmentfunction: 'department',
  divisiondepartment: 'department',
  function: 'department',
  relateddepartmentunit: 'related',
  relateddepartments: 'related',
  relateddepartment: 'related',
  description: 'description',
  auditableentitydescriptionbackgroundinformation: 'description',
  auditableentitydescription: 'description',
  keyitapplication: 'itapps',
  keyitapplications: 'itapps',
  keyproductandservice: 'products',
  keyproductsandservices: 'products',
  keyproductsservices: 'products',
  keyregulation: 'regulations',
  keyregulations: 'regulations',
  keystrategyprojectinitiative: 'strategies',
  keystrategiesprojects: 'strategies',
  otherinformation: 'other',
  classification: 'classification',
  confidentiality: 'classification',
  previousauditdate: 'previousAudit',
  auditfrequencymonths: 'frequency',
  frequency: 'frequency',
};
const headerKey = (h: string) => {
  const n = h.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (HEADER_MAP[n]) return HEADER_MAP[n];
  if (n.startsWith('otherkey')) return 'other';
  return null;
};
const splitList = (s: string) =>
  s
    .split(/\r?\n|;/)
    .map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
const isoDate = (s: string): string | null => {
  const t = s.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? 'INVALID' : d.toISOString().slice(0, 10);
};

export interface ImportRow {
  rowNumber: number;
  status: 'VALID' | 'WARNING' | 'REJECTED' | 'DUPLICATE';
  errors: string[];
  warnings: string[];
  data: Record<string, any> | null;
  raw: Record<string, string>;
}

@Injectable()
export class EntityImportService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitiesService) private readonly entities: EntitiesService,
  ) {}

  private async readSheet(file: {
    buffer: Buffer;
    originalname: string;
  }): Promise<Array<{ rowNumber: number; cells: Record<string, string> }>> {
    const name = file.originalname.toLowerCase();
    const wb = new ExcelJS.Workbook();
    let ws: ExcelJS.Worksheet | undefined;
    if (name.endsWith('.xlsx')) {
      if (file.buffer.subarray(0, 2).toString('latin1') !== 'PK')
        throw badRequest('IMPORT_BAD_FILE', 'File is not a valid XLSX workbook');
      await wb.xlsx.load(file.buffer as any);
      ws = wb.worksheets[0];
    } else if (name.endsWith('.csv')) {
      ws = await wb.csv.read(Readable.from(file.buffer));
    } else throw badRequest('IMPORT_BAD_TYPE', 'Only .xlsx and .csv files can be imported');
    if (!ws) throw badRequest('IMPORT_EMPTY', 'The file has no worksheet');
    // Locate the header row: the first row (within 5) that maps at least a name column.
    let headerRow = 0;
    let headers: Record<number, string> = {};
    for (let r = 1; r <= Math.min(5, ws.rowCount); r++) {
      const m: Record<number, string> = {};
      ws.getRow(r).eachCell((c, col) => {
        const k = headerKey(String(c.text ?? ''));
        if (k && !Object.values(m).includes(k)) m[col] = k;
      });
      if (Object.values(m).includes('name')) {
        headerRow = r;
        headers = m;
        break;
      }
    }
    if (!headerRow)
      throw badRequest(
        'IMPORT_NO_HEADER',
        'Could not find a header row with an "Auditable Entity"/"Name" column',
      );
    const out: Array<{ rowNumber: number; cells: Record<string, string> }> = [];
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const cells: Record<string, string> = {};
      let any = false;
      for (const [col, key] of Object.entries(headers)) {
        const c = ws.getRow(r).getCell(Number(col));
        const v = c.text?.trim() ?? '';
        if (v) any = true;
        cells[key] = v;
      }
      if (any) out.push({ rowNumber: r, cells });
    }
    if (out.length > MAX_IMPORT_ROWS)
      throw badRequest('IMPORT_TOO_LARGE', `At most ${MAX_IMPORT_ROWS} rows can be imported at once`);
    return out;
  }

  async preview(user: AuthUser, file: { buffer: Buffer; originalname: string }) {
    const rows = await this.readSheet(file);
    const depts = await this.db.query('SELECT id, code, name FROM departments');
    const deptByKey = new Map<string, string>();
    for (const d of depts) {
      deptByKey.set(normalizeName(d.name), d.id);
      deptByKey.set(normalizeName(d.code), d.id);
    }
    const users = await this.db.query('SELECT id, display_name, email FROM users WHERE is_active');
    const userByKey = new Map<string, string>();
    for (const u of users) {
      userByKey.set(normalizeName(u.display_name), u.id);
      userByKey.set(u.email.toLowerCase(), u.id);
    }
    const existing = await this.db.query(
      `SELECT e.code, ev.name FROM auditable_entities e JOIN auditable_entity_versions ev ON ev.entity_id=e.id AND ev.version_no=e.current_version_no WHERE NOT e.is_archived`,
    );
    const codes = new Set(existing.map((e) => e.code.toUpperCase()));
    const names = new Set(existing.map((e) => normalizeName(e.name)));
    const result: ImportRow[] = [];
    for (const { rowNumber, cells } of rows) {
      const errors: string[] = [];
      const warnings: string[] = [];
      const data: Record<string, any> = { name: cells.name };
      if (cells.code) data.code = cells.code.trim().toUpperCase();
      if (cells.owner) {
        const uid = userByKey.get(normalizeName(cells.owner)) ?? userByKey.get(cells.owner.toLowerCase());
        if (uid) data.ownerUserId = uid;
        data.ownerName = cells.owner;
      }
      const dept = (label: string, v?: string) => {
        if (!v) return undefined;
        const id = deptByKey.get(normalizeName(v));
        if (!id) warnings.push(`${label} "${v}" is unknown and will be created`);
        return id ?? `NEW:${v}`;
      };
      data.segmentId = dept('Segment', cells.segment);
      data.departmentId = dept('Department', cells.department);
      data.relatedDepartmentIds = [];
      if (cells.related) data.relatedDepartmentNames = splitList(cells.related);
      data.description = cells.description || null;
      data.keyItApplications = splitList(cells.itapps ?? '');
      data.keyProductsServices = splitList(cells.products ?? '');
      data.keyRegulations = splitList(cells.regulations ?? '');
      data.keyStrategiesProjects = splitList(cells.strategies ?? '');
      data.otherInformation = cells.other || null;
      if (cells.classification) data.classification = cells.classification.trim().toUpperCase();
      if (cells.previousAudit) {
        const d = isoDate(cells.previousAudit);
        if (d === 'INVALID') errors.push('Previous audit date is not a valid date');
        else data.previousAuditDate = d;
      }
      if (cells.frequency) {
        const n = Number(cells.frequency);
        if (!Number.isInteger(n) || n < 1)
          errors.push('Audit frequency must be a positive whole number of months');
        else data.auditFrequencyMonths = n;
      }
      // Validate with the same schema as manual entry (code may be auto-assigned later).
      const probe = entityInput.safeParse({
        ...data,
        code: data.code ?? 'AE-AUTO',
        segmentId: undefined,
        departmentId: undefined,
        relatedDepartmentIds: [],
      });
      if (!probe.success)
        for (const i of probe.error.issues) errors.push(`${i.path.join('.') || 'row'}: ${i.message}`);
      let status: ImportRow['status'] = errors.length ? 'REJECTED' : warnings.length ? 'WARNING' : 'VALID';
      if (!errors.length) {
        const nn = normalizeName(String(data.name));
        if ((data.code && codes.has(data.code)) || names.has(nn)) {
          status = 'DUPLICATE';
          errors.push(
            data.code && codes.has(data.code)
              ? `Code ${data.code} already exists`
              : 'An entity with the same name already exists',
          );
        } else {
          if (data.code) codes.add(data.code);
          names.add(nn);
        }
      }
      result.push({
        rowNumber,
        status,
        errors,
        warnings,
        data: status === 'REJECTED' ? null : data,
        raw: cells,
      });
    }
    const summary = {
      total: result.length,
      valid: result.filter((r) => r.status === 'VALID').length,
      warning: result.filter((r) => r.status === 'WARNING').length,
      rejected: result.filter((r) => r.status === 'REJECTED').length,
      duplicate: result.filter((r) => r.status === 'DUPLICATE').length,
    };
    const job = await this.db.one(
      `INSERT INTO import_jobs (filename, file_sha256, rows, summary, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id, created_at`,
      [
        file.originalname.slice(0, 200),
        createHash('sha256').update(file.buffer).digest('hex'),
        JSON.stringify(result),
        JSON.stringify(summary),
        user.id,
      ],
    );
    await this.audit.record({
      action: 'ENTITY_IMPORT_PREVIEWED',
      entityType: 'import_job',
      entityId: job.id,
      metadata: { filename: file.originalname, ...summary },
    });
    return { jobId: job.id, summary, rows: result };
  }

  private async loadJob(user: AuthUser, id: string) {
    const j = await this.db.maybeOne('SELECT * FROM import_jobs WHERE id = $1 AND created_by = $2', [
      id,
      user.id,
    ]);
    if (!j) throw notFound('Import job');
    return j;
  }

  async commit(user: AuthUser, id: string) {
    const job = await this.loadJob(user, id);
    if (job.status !== 'PREVIEWED')
      throw new AppError(409, 'IMPORT_ALREADY_COMMITTED', 'This import was already committed');
    const rows: ImportRow[] = job.rows;
    return this.db.tx(async () => {
      const locked = await this.db.one('SELECT status FROM import_jobs WHERE id=$1 FOR UPDATE', [id]);
      if (locked.status !== 'PREVIEWED')
        throw new AppError(409, 'IMPORT_ALREADY_COMMITTED', 'This import was already committed');
      const deptId = new Map<string, string>();
      const ensureDept = async (v: any, kind: string) => {
        if (!v) return null;
        if (!String(v).startsWith('NEW:')) return v as string;
        const name = String(v).slice(4);
        const key = normalizeName(name);
        if (deptId.has(key)) return deptId.get(key)!;
        const code =
          (name
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 30) || 'DEPT') +
          '-' +
          createHash('sha1').update(name).digest('hex').slice(0, 4).toUpperCase();
        const r = await this.db.one(
          'INSERT INTO departments (code, name, kind) VALUES ($1,$2,$3) ON CONFLICT (code) DO UPDATE SET name = departments.name RETURNING id',
          [code, name.slice(0, 200), kind],
        );
        deptId.set(key, r.id);
        return r.id as string;
      };
      const maxRow = await this.db.one(
        `SELECT COALESCE(max(substring(code from '^AE-(\\d+)$')::int), 0) AS n FROM auditable_entities`,
      );
      let seq = Number(maxRow.n);
      let created = 0;
      const createdCodes: string[] = [];
      for (const r of rows) {
        if (!r.data || (r.status !== 'VALID' && r.status !== 'WARNING')) continue;
        const d = { ...r.data };
        const code = d.code ?? `AE-${String(++seq).padStart(3, '0')}`;
        const relatedNames: string[] = d.relatedDepartmentNames ?? [];
        const related: string[] = [];
        for (const n of relatedNames) {
          const id2 = await ensureDept(
            deptId.get(normalizeName(n)) ?? (await this.lookupDept(n)) ?? `NEW:${n}`,
            'DEPARTMENT',
          );
          if (id2) related.push(id2);
        }
        const input = entityInput.parse({
          ...d,
          code,
          segmentId: await ensureDept(d.segmentId, 'BUSINESS_UNIT'),
          departmentId: await ensureDept(d.departmentId, 'DEPARTMENT'),
          relatedDepartmentIds: related,
        });
        await this.entities.create(user, input, { allowDuplicate: true, importJobId: id });
        created++;
        createdCodes.push(code);
      }
      await this.db.query(`UPDATE import_jobs SET status='COMMITTED', committed_at=now() WHERE id=$1`, [id]);
      await this.audit.record({
        action: 'ENTITY_IMPORT_COMMITTED',
        entityType: 'import_job',
        entityId: id,
        metadata: { created, skipped: rows.length - created, summary: job.summary },
      });
      return { created, skipped: rows.length - created, codes: createdCodes };
    });
  }

  private async lookupDept(name: string) {
    const r = await this.db.maybeOne(
      'SELECT id FROM departments WHERE lower(name)=lower($1) OR lower(code)=lower($1)',
      [name],
    );
    return r?.id as string | undefined;
  }

  async errorReportCsv(user: AuthUser, id: string) {
    const job = await this.loadJob(user, id);
    const rows: ImportRow[] = job.rows;
    const bad = rows.filter((r) => r.status === 'REJECTED' || r.status === 'DUPLICATE');
    const head = ['row', 'status', 'name', 'errors'];
    return [head.join(',')]
      .concat(
        bad.map((r) =>
          [r.rowNumber, r.status, r.raw.name ?? '', r.errors.join(' | ')].map(csvEscape).join(','),
        ),
      )
      .join('\r\n');
  }

  async export(user: AuthUser, q: any, format: 'csv' | 'xlsx') {
    const rows = await this.entities.exportRows(user, q);
    const cols = [
      'Code',
      'Auditable Entity',
      'Owner',
      'Segment',
      'Department',
      'Classification',
      'Status',
      'Description',
      'Key IT Applications',
      'Key Products & Services',
      'Key Regulations',
      'Key Strategies / Projects',
      'Other Information',
      'Previous Audit',
      'Frequency (months)',
      'Version',
    ];
    const data = rows.map((r) => [
      r.code,
      r.name,
      r.owner_user_name ?? r.owner_name,
      r.segment_name,
      r.department_name,
      r.classification,
      r.status,
      r.description,
      (r.key_it_applications ?? []).join('; '),
      (r.key_products_services ?? []).join('; '),
      (r.key_regulations ?? []).join('; '),
      (r.key_strategies_projects ?? []).join('; '),
      r.other_information,
      r.previous_audit_date,
      r.audit_frequency_months,
      r.version,
    ]);
    await this.audit.record({
      action: 'ENTITIES_EXPORTED',
      entityType: 'auditable_entity',
      metadata: {
        format,
        rows: rows.length,
        filters: { q: q.q, classification: q.classification, departmentId: q.departmentId, status: q.status },
      },
    });
    if (format === 'csv')
      return {
        buffer: Buffer.from(
          [cols.map(csvEscape).join(','), ...data.map((d) => d.map(csvEscape).join(','))].join('\r\n'),
          'utf8',
        ),
        mime: 'text/csv; charset=utf-8',
        ext: 'csv',
      };
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Audit Universe');
    ws.addRow(cols).font = { bold: true };
    for (const d of data) ws.addRow(d.map((v) => safeCell(v ?? '')));
    ws.columns.forEach((c) => (c.width = 24));
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    return {
      buffer: Buffer.from(await wb.xlsx.writeBuffer()),
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: 'xlsx',
    };
  }
}
