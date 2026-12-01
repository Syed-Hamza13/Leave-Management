import { ok } from "../../lib/responses.js";
import {
  listMyNotifications,
  readNotification,
  readAllNotifications,
} from "./notifications.service.js";

function getActorUserId(req) {
  return req.session?.user?.id ?? null;
}

export async function listMyNotificationsHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const limit = Number(req.query.limit) || 30;
    const unreadOnly = req.query.unreadOnly === "true" || req.query.unreadOnly === "1";

    const data = await listMyNotifications(userId, { limit, unreadOnly });
    return ok(res, data);
  } catch (error) {
    return next(error);
  }
}

export async function readNotificationHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const { notificationId } = req.params;

    const data = await readNotification(Number(notificationId), userId);
    return ok(res, data);
  } catch (error) {
    return next(error);
  }
}

export async function readAllNotificationsHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const data = await readAllNotifications(userId);
    return ok(res, data);
  } catch (error) {
    return next(error);
  }
}
