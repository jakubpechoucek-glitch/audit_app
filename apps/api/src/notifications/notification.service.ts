import { Inject, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';

export interface NotificationInput {
  kind: string;
  title: string;
  body?: string;
  link?: string;
}

/**
 * Notification abstraction: always writes an in-app notification and enqueues an outbox event so that
 * external channel adapters (Teams / Outlook – disabled by default, mock locally) can deliver it asynchronously.
 */
@Injectable()
export class NotificationService {
  constructor(@Inject(DbService) private readonly db: DbService) {}

  async notify(userIds: string[], n: NotificationInput) {
    const ids = [...new Set(userIds)];
    for (const uid of ids) {
      const row = await this.db.one(
        'INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [uid, n.kind, n.title, n.body ?? null, n.link ?? null],
      );
      await this.db.query(`INSERT INTO outbox_events (topic, payload) VALUES ('notification.created', $1)`, [
        JSON.stringify({ notificationId: row.id, userId: uid, kind: n.kind, title: n.title }),
      ]);
    }
  }
  async notifyPermission(permission: string, n: NotificationInput, exclude: string[] = []) {
    const rows = await this.db.query(
      `SELECT DISTINCT ur.user_id FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN users u ON u.id = ur.user_id
        WHERE rp.permission_code = $1 AND u.is_active`,
      [permission],
    );
    await this.notify(
      rows.map((r) => r.user_id).filter((id) => !exclude.includes(id)),
      n,
    );
  }
  list(userId: string, limit = 50) {
    return this.db.query(
      'SELECT id, kind, title, body, link, created_at, read_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
      [userId, limit],
    );
  }
  async markRead(userId: string, id: string) {
    await this.db.query(
      'UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL',
      [id, userId],
    );
  }
}
