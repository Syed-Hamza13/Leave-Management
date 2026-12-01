import { db } from "../../config/database.js";
import { parseJsonColumn, stringifyJsonColumn } from "../../lib/jsonColumn.js";

function toIsoTimestamp(rawDate, epochMs) {
  if (epochMs !== undefined && epochMs !== null && Number.isFinite(Number(epochMs))) {
    return new Date(Number(epochMs)).toISOString();
  }
  if (!rawDate) return null;
  if (rawDate instanceof Date) return rawDate.toISOString();
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    return `${str.replace(" ", "T")}Z`;
  }
  return str;
}

function mapNotification(row) {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    title: row.title,
    message: row.message,
    category: row.category,
    eventType: row.event_type,
    entityType: row.entity_type,
    entityId: row.entity_id ? Number(row.entity_id) : null,
    linkUrl: row.link_url,
    metadata: parseJsonColumn(row.metadata, {}),
    isRead: Boolean(row.is_read),
    readAt: toIsoTimestamp(row.read_at, row.read_at_ms),
    createdBy: row.created_by ? Number(row.created_by) : null,
    createdAt: toIsoTimestamp(row.created_at, row.created_at_ms),
  };
}

export async function insertNotifications(executor = db, items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];

  const placeholders = items.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(", ");
  const params = [];

  for (const item of items) {
    params.push(
      Number(item.userId),
      String(item.title || "Notification").slice(0, 255),
      String(item.message || ""),
      item.category || "leave_cc",
      item.eventType || "on_request",
      item.entityType || null,
      item.entityId ?? null,
      item.linkUrl || null,
      item.metadata ? stringifyJsonColumn(item.metadata) : null,
      item.createdBy ?? null
    );
  }

  await executor.execute(
    `
      INSERT INTO notifications (
        user_id,
        title,
        message,
        category,
        event_type,
        entity_type,
        entity_id,
        link_url,
        metadata,
        created_by
      )
      VALUES ${placeholders}
    `,
    params
  );
}

export async function findNotificationsByUser(userId, { limit = 30, unreadOnly = false } = {}) {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const conditions = ["user_id = ?"];
  const params = [Number(userId)];

  if (unreadOnly) {
    conditions.push("is_read = 0");
  }

  const [rows] = await db.execute(
    `
      SELECT
        id,
        user_id,
        title,
        message,
        category,
        event_type,
        entity_type,
        entity_id,
        link_url,
        metadata,
        is_read,
        read_at,
        UNIX_TIMESTAMP(read_at) * 1000 AS read_at_ms,
        created_by,
        created_at,
        UNIX_TIMESTAMP(created_at) * 1000 AS created_at_ms
      FROM notifications
      WHERE ${conditions.join(" AND ")}
      ORDER BY id DESC
      LIMIT ?
    `,
    [...params, String(safeLimit)]
  );

  return rows.map(mapNotification);
}

export async function countUnreadByUser(userId) {
  const [rows] = await db.execute(
    `SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND is_read = 0`,
    [Number(userId)]
  );
  return Number(rows[0]?.unread_count || 0);
}

export async function markNotificationAsRead(notificationId, userId) {
  const [result] = await db.execute(
    `
      UPDATE notifications
      SET is_read = 1, read_at = COALESCE(read_at, NOW())
      WHERE id = ? AND user_id = ?
    `,
    [Number(notificationId), Number(userId)]
  );
  return result.affectedRows > 0;
}

export async function markAllNotificationsAsRead(userId) {
  const [result] = await db.execute(
    `
      UPDATE notifications
      SET is_read = 1, read_at = COALESCE(read_at, NOW())
      WHERE user_id = ? AND is_read = 0
    `,
    [Number(userId)]
  );
  return result.affectedRows;
}
