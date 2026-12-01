import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import {
  listMyNotificationsHandler,
  readNotificationHandler,
  readAllNotificationsHandler,
} from "./notifications.controller.js";

export function createNotificationRoutes() {
  const router = Router();

  router.use(requireAuth);

  router.get("/", listMyNotificationsHandler);
  router.patch("/:notificationId/read", readNotificationHandler);
  router.post("/read-all", readAllNotificationsHandler);

  return router;
}
