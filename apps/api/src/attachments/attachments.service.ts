import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '@audit/config';
import { hasPermission } from '@audit/authorization';
import { AccessService } from '../access/access.service';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../auth/auth.types';
import { AppError, badRequest, forbidden, notFound, unprocessable } from '../common/errors';
import { ENV } from '../common/env';
import { uuidv7 } from '../common/uuid';
import { DbService } from '../db/db.service';
import { sanitizeFilename, sniffMatches } from './file-type';
import { SCANNER, type Scanner } from './scanner';
import { STORAGE, type StorageAdapter } from './storage';

type LinkType = 'ENTITY' | 'ASSESSMENT' | 'ASSESSMENT_ITEM';
const PUBLIC_COLS = `a.id, a.original_filename, a.mime_type, a.size_bytes, a.sha256, a.classification, a.uploaded_by, u.display_name AS uploaded_by_name, a.uploaded_at, a.scan_status, a.retention_category, a.current_version_no`;

@Injectable()
export class AttachmentsService {
  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AccessService) private readonly access: AccessService,
    @Inject(STORAGE) private readonly storage: StorageAdapter,
    @Inject(SCANNER) private readonly scanner: Scanner,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Resolves a link target to its entity and checks that the user may see it (404 otherwise). */
  private async resolveTarget(user: AuthUser, type: LinkType, id: string): Promise<{ entityId: string }> {
    let entityId: string | undefined;
    if (type === 'ENTITY') {
      await this.access.assertEntityVisible(user, id);
      entityId = id;
    } else if (type === 'ASSESSMENT')
      entityId = (await this.access.assertAssessmentVisible(user, id)).entity_id;
    else {
      const it = await this.db.maybeOne('SELECT assessment_id FROM risk_assessment_items WHERE id=$1', [id]);
      if (!it) throw notFound('Assessment item');
      entityId = (await this.access.assertAssessmentVisible(user, it.assessment_id)).entity_id;
    }
    return { entityId: entityId! };
  }

  private classificationAllowed(user: AuthUser, classification: string, uploadedBy?: string) {
    if (uploadedBy && uploadedBy === user.id) return true;
    if (classification === 'CONFIDENTIAL')
      return (
        hasPermission(user, 'universe.view.confidential') || hasPermission(user, 'universe.view.restricted')
      );
    if (classification === 'RESTRICTED') return hasPermission(user, 'universe.view.restricted');
    return true;
  }

  async list(user: AuthUser, type: LinkType, id: string) {
    const { entityId } = await this.resolveTarget(user, type, id);
    void entityId;
    const rows = await this.db.query(
      `SELECT ${PUBLIC_COLS}, l.note, l.id AS link_id, l.linked_at FROM evidence_links l JOIN attachments a ON a.id=l.attachment_id JOIN users u ON u.id=a.uploaded_by
        WHERE l.linked_type=$1 AND l.linked_id=$2 AND NOT a.is_deleted ORDER BY l.linked_at DESC`,
      [type, id],
    );
    return rows.filter((r) => this.classificationAllowed(user, r.classification, r.uploaded_by));
  }

  async upload(
    user: AuthUser,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    meta: {
      linkedType: LinkType;
      linkedId: string;
      classification: string;
      retentionCategory: string;
      note?: string;
    },
  ) {
    const { entityId } = await this.resolveTarget(user, meta.linkedType, meta.linkedId);
    return this.store(user, file, meta, entityId, null);
  }

  async newVersion(
    user: AuthUser,
    id: string,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
  ) {
    const a = await this.loadVisible(user, id);
    return this.store(user, file, null, a.entity_id, a);
  }

  private validate(file: { buffer: Buffer; mimetype: string; size: number }) {
    const max = this.env.MAX_UPLOAD_MB * 1024 * 1024;
    if (!file.buffer?.length) throw badRequest('EMPTY_FILE', 'The file is empty');
    if (file.buffer.length > max)
      throw new AppError(413, 'FILE_TOO_LARGE', `Files may be at most ${this.env.MAX_UPLOAD_MB} MB`);
    if (!this.env.ALLOWED_UPLOAD_MIME.includes(file.mimetype))
      throw new AppError(415, 'FILE_TYPE_NOT_ALLOWED', `Files of type ${file.mimetype} are not accepted`, {
        allowed: this.env.ALLOWED_UPLOAD_MIME,
      });
    if (!sniffMatches(file.mimetype, file.buffer))
      throw new AppError(415, 'FILE_CONTENT_MISMATCH', 'The file content does not match its declared type');
  }

  private async store(
    user: AuthUser,
    file: { buffer: Buffer; originalname: string; mimetype: string; size: number },
    meta: any,
    entityId: string,
    existing: any | null,
  ) {
    if (!hasPermission(user, 'attachment.upload')) {
      await this.audit.record({
        action: 'AUTHZ_DENIED',
        metadata: { missing: ['attachment.upload'] },
        detached: true,
      });
      throw forbidden();
    }
    this.validate(file);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const scan = await this.scanner.scan(file.buffer).catch((e): any => ({
      status: 'ERROR',
      scanner: 'scanner',
      signature: String(e?.message ?? e).slice(0, 200),
    }));
    const status = scan.status as 'CLEAN' | 'QUARANTINED' | 'ERROR';
    const versionNo = existing ? existing.current_version_no + 1 : 1;
    // Anything not CLEAN is stored under a separate prefix and can never be downloaded.
    const key = `${status === 'CLEAN' ? 'evidence' : 'quarantine'}/${uuidv7()}`;
    const put = await this.storage.put(key, file.buffer, file.mimetype);
    const name = sanitizeFilename(file.originalname);
    const result = await this.db.tx(async () => {
      let att = existing;
      if (!att) {
        att = await this.db.one(
          `INSERT INTO attachments (original_filename, sanitized_filename, mime_type, size_bytes, sha256, classification, owner_id, uploaded_by, storage_key, storage_version_id, scan_status, retention_category)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11) RETURNING *`,
          [
            file.originalname.slice(0, 255),
            name,
            file.mimetype,
            file.buffer.length,
            sha256,
            meta.classification,
            user.id,
            key,
            put.versionId ?? null,
            status === 'CLEAN' ? 'CLEAN' : status,
            meta.retentionCategory,
          ],
        );
      } else {
        att = await this.db.one(
          `UPDATE attachments SET original_filename=$2, sanitized_filename=$3, mime_type=$4, size_bytes=$5, sha256=$6, storage_key=$7, storage_version_id=$8, scan_status=$9, current_version_no=$10, uploaded_at=now() WHERE id=$1 RETURNING *`,
          [
            att.id,
            file.originalname.slice(0, 255),
            name,
            file.mimetype,
            file.buffer.length,
            sha256,
            key,
            put.versionId ?? null,
            status,
            versionNo,
          ],
        );
      }
      const ver = await this.db.one(
        `INSERT INTO attachment_versions (attachment_id, version_no, storage_key, storage_version_id, sha256, size_bytes, mime_type, scan_status, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [
          att.id,
          versionNo,
          key,
          put.versionId ?? null,
          sha256,
          file.buffer.length,
          file.mimetype,
          status,
          user.id,
        ],
      );
      await this.db.query(
        'INSERT INTO malware_scan_results (attachment_version_id, scanner, status, signature) VALUES ($1,$2,$3,$4)',
        [ver.id, scan.scanner, status, scan.signature ?? null],
      );
      if (meta)
        await this.db.query(
          'INSERT INTO evidence_links (attachment_id, linked_type, linked_id, entity_id, note, linked_by) VALUES ($1,$2,$3,$4,$5,$6)',
          [att.id, meta.linkedType, meta.linkedId, entityId, meta.note ?? null, user.id],
        );
      await this.audit.record({
        action: status === 'QUARANTINED' ? 'ATTACHMENT_QUARANTINED' : 'ATTACHMENT_UPLOADED',
        entityType: 'attachment',
        entityId: att.id,
        entityVersion: versionNo,
        after: {
          filename: name,
          mime: file.mimetype,
          size: file.buffer.length,
          sha256,
          scanStatus: status,
          scanner: scan.scanner,
          signature: scan.signature ?? null,
          linkedType: meta?.linkedType,
          linkedId: meta?.linkedId,
        },
        metadata: { entityId },
      });
      return att;
    });
    return {
      id: result.id,
      filename: name,
      sha256,
      sizeBytes: file.buffer.length,
      scanStatus: status,
      versionNo,
      quarantined: status !== 'CLEAN',
    };
  }

  private async loadVisible(user: AuthUser, id: string) {
    const a = /^[0-9a-f-]{36}$/i.test(id)
      ? await this.db.maybeOne(
          `SELECT a.*, (SELECT entity_id FROM evidence_links WHERE attachment_id=a.id ORDER BY linked_at LIMIT 1) AS entity_id FROM attachments a WHERE a.id=$1 AND NOT a.is_deleted`,
          [id],
        )
      : null;
    if (!a || !hasPermission(user, 'attachment.view')) throw notFound('Attachment');
    // Visible only if the user can see at least one record it is linked to, and the classification allows it.
    const links = await this.db.query(
      'SELECT linked_type, linked_id FROM evidence_links WHERE attachment_id=$1',
      [id],
    );
    let ok = false;
    for (const l of links) {
      try {
        await this.resolveTarget(user, l.linked_type, l.linked_id);
        ok = true;
        break;
      } catch {
        /* try next */
      }
    }
    if (!ok || !this.classificationAllowed(user, a.classification, a.uploaded_by)) {
      await this.audit.record({
        action: 'AUTHZ_DENIED',
        entityType: 'attachment',
        entityId: id,
        detached: true,
      });
      throw notFound('Attachment');
    }
    return a;
  }

  private sign(id: string, versionNo: number, userId: string, exp: number) {
    return createHmac('sha256', this.env.SESSION_SECRET)
      .update(`dl|${id}|${versionNo}|${userId}|${exp}`)
      .digest('base64url');
  }

  /** Issues a short-lived, user-bound download URL. Authorization is evaluated again when the URL is used. */
  async downloadUrl(user: AuthUser, id: string) {
    const a = await this.loadVisible(user, id);
    if (a.scan_status !== 'CLEAN')
      throw new AppError(
        423,
        'ATTACHMENT_NOT_CLEAN',
        `The file cannot be downloaded (scan status: ${a.scan_status})`,
      );
    const exp = Math.floor(Date.now() / 1000) + this.env.DOWNLOAD_URL_TTL_SECONDS;
    const sig = this.sign(id, a.current_version_no, user.id, exp);
    return {
      url: `/api/attachments/${id}/download?v=${a.current_version_no}&exp=${exp}&sig=${sig}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  async download(user: AuthUser, id: string, q: { v: number; exp: number; sig: string }) {
    const expected = Buffer.from(this.sign(id, q.v, user.id, q.exp));
    const given = Buffer.from(q.sig);
    if (
      q.exp < Math.floor(Date.now() / 1000) ||
      expected.length !== given.length ||
      !timingSafeEqual(expected, given)
    )
      throw new AppError(403, 'DOWNLOAD_LINK_INVALID', 'The download link is invalid or has expired');
    const a = await this.loadVisible(user, id);
    const ver = await this.db.maybeOne(
      'SELECT * FROM attachment_versions WHERE attachment_id=$1 AND version_no=$2',
      [id, q.v],
    );
    if (!ver || ver.scan_status !== 'CLEAN')
      throw new AppError(423, 'ATTACHMENT_NOT_CLEAN', 'The file cannot be downloaded');
    const buffer = await this.storage.get(ver.storage_key);
    if (createHash('sha256').update(buffer).digest('hex') !== ver.sha256) {
      await this.audit.record({
        action: 'ATTACHMENT_INTEGRITY_FAILURE',
        entityType: 'attachment',
        entityId: id,
        metadata: { versionNo: q.v },
        detached: true,
      });
      throw new AppError(500, 'INTEGRITY_FAILURE', 'Stored file failed its integrity check');
    }
    await this.audit.record({
      action: 'ATTACHMENT_DOWNLOADED',
      entityType: 'attachment',
      entityId: id,
      entityVersion: q.v,
      metadata: { sha256: ver.sha256, classification: a.classification },
    });
    return { buffer, mime: ver.mime_type, filename: a.sanitized_filename };
  }

  async remove(user: AuthUser, id: string, reason: string) {
    const a = await this.loadVisible(user, id);
    if (
      !hasPermission(user, 'attachment.upload') ||
      (a.uploaded_by !== user.id && !hasPermission(user, 'assessment.review'))
    )
      throw forbidden('Only the uploader or a reviewer can remove an attachment');
    if (!reason?.trim()) throw unprocessable('REASON_REQUIRED', 'A reason is required');
    // Soft delete only: the evidence file and its hash stay for retention; nothing is physically removed here.
    await this.db.tx(async () => {
      await this.db.query('UPDATE attachments SET is_deleted=true WHERE id=$1', [id]);
      await this.audit.record({
        action: 'ATTACHMENT_REMOVED',
        entityType: 'attachment',
        entityId: id,
        reason,
        before: { sha256: a.sha256 },
      });
    });
    return { ok: true };
  }

  async versions(user: AuthUser, id: string) {
    await this.loadVisible(user, id);
    return this.db.query(
      `SELECT v.version_no, v.sha256, v.size_bytes, v.mime_type, v.scan_status, v.uploaded_at, u.display_name AS uploaded_by_name FROM attachment_versions v JOIN users u ON u.id=v.uploaded_by WHERE v.attachment_id=$1 ORDER BY v.version_no DESC`,
      [id],
    );
  }
}
