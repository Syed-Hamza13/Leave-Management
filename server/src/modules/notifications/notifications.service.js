import { db } from "../../config/database.js";
import { notFound } from "../../lib/appError.js";
import { findLeaveSettings, DEFAULT_LEAVE_SETTINGS } from "../leave/leave.repository.js";
import {
  insertNotifications,
  findNotificationsByUser,
  countUnreadByUser,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "./notifications.repository.js";

/**
 * Replaces {placeholder} tokens inside notification title/message templates.
 */
export function renderNotificationTemplate(template = "", vars = {}) {
  return String(template || "").replace(/\{(\w+)\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
      return String(vars[key]);
    }
    return match;
  });
}

/**
 * Creates deduplicated notifications for multiple recipient user IDs.
 */
export async function dispatchNotifications(
  executor = db,
  {
    userIds = [],
    title,
    message,
    category = "leave_cc",
    eventType = "on_request",
    entityType = "leave_requests",
    entityId = null,
    linkUrl = "/leave/requests",
    metadata = {},
    createdBy = null,
  }
) {
  const uniqueUserIds = Array.from(
    new Set((userIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  );

  if (uniqueUserIds.length === 0) return 0;

  const rows = uniqueUserIds.map((userId) => ({
    userId,
    title,
    message,
    category,
    eventType,
    entityType,
    entityId,
    linkUrl,
    metadata,
    createdBy,
  }));

  await insertNotifications(executor, rows);
  return rows.length;
}

export async function listMyNotifications(userId, { limit = 30, unreadOnly = false } = {}) {
  const [items, unreadCount, leaveSettings] = await Promise.all([
    findNotificationsByUser(userId, { limit, unreadOnly }),
    countUnreadByUser(userId),
    findLeaveSettings(),
  ]);

  return {
    items,
    unreadCount,
    timezone: leaveSettings?.timezone || DEFAULT_LEAVE_SETTINGS.timezone,
  };
}

export async function readNotification(notificationId, userId) {
  const updated = await markNotificationAsRead(notificationId, userId);
  if (!updated) {
    throw notFound("Notification not found.");
  }
  const unreadCount = await countUnreadByUser(userId);
  return { id: Number(notificationId), isRead: true, unreadCount };
}

export async function readAllNotifications(userId) {
  await markAllNotificationsAsRead(userId);
  return { unreadCount: 0 };
}
