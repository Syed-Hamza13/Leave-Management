import { Router } from "express";
import { requireAuth } from "../../middleware/requireAuth.js";
import { attachPermissions, requirePermission } from "../../middleware/requirePermission.js";
import { PERMISSIONS } from "../../lib/permissions.js";
import {
  previewLeaveHandler,
  submitLeaveHandler,
  approveLeaveHandler,
  rejectLeaveHandler,
  cancelLeaveHandler,
  listMyRequestsHandler,
  listPendingApprovalsHandler,
  getLeaveRulesHandler,
  saveLeaveRulesHandler,
  getHolidaysHandler,
  saveHolidaysHandler,
  getLeaveSettingsHandler,
  saveLeaveSettingsHandler,
  getMyBalancesHandler,
  getMyLwpRecordsHandler,
  getLwpRecordsHandler,
  getCalendarReportHandler,
  getAllocationOverviewHandler,
  initializeBalancesHandler,
  adjustBalanceHandler,
  bulkAdjustBalancesHandler,
  getEligibilityRulesHandler,
  saveEligibilityRulesHandler,
  previewEligibilityHandler,
  getUsagePoliciesHandler,
  saveUsagePoliciesHandler,
  getCarryForwardStatusHandler,
  previewCarryForwardHandler,
  executeCarryForwardHandler,
} from "./leave.controller.js";

const MANAGE = [
  PERMISSIONS.SETTINGS_MANAGE,
  PERMISSIONS.TABLES_MANAGE,
  PERMISSIONS.FORMS_MANAGE,
  PERMISSIONS.ORGANIZATION_MANAGE,
];

export function createLeaveRoutes() {
  const router = Router();

  router.use(requireAuth);

  // Leave Requests & Workflow Actions
  router.post("/preview", previewLeaveHandler);
  router.post("/requests", submitLeaveHandler);
  router.get("/my-requests", listMyRequestsHandler);
  router.get("/pending-approvals", listPendingApprovalsHandler);
  router.post("/requests/:requestId/approve", approveLeaveHandler);
  router.post("/requests/:requestId/reject", rejectLeaveHandler);
  router.post("/requests/:requestId/cancel", cancelLeaveHandler);

  // Dynamic Rule & Configuration Management
  router.get("/rules", getLeaveRulesHandler);
  router.post("/rules", requirePermission(MANAGE), saveLeaveRulesHandler);

  router.get("/holidays", getHolidaysHandler);
  router.post("/holidays", requirePermission(MANAGE), saveHolidaysHandler);

  // Workflow & Leave Settings
  router.get("/settings", getLeaveSettingsHandler);
  router.post("/settings", requirePermission(MANAGE), saveLeaveSettingsHandler);
  router.put("/settings", requirePermission(MANAGE), saveLeaveSettingsHandler);

  // User Leave Allocations, Eligibility Rules, & Monthly Calendar Report
  router.get("/my-balances", getMyBalancesHandler);
  router.get("/my-lwp", getMyLwpRecordsHandler);
  router.get("/calendar-report", attachPermissions, getCalendarReportHandler);
  router.get("/lwp-records", requirePermission(MANAGE), getLwpRecordsHandler);
  router.get("/allocations", requirePermission(MANAGE), getAllocationOverviewHandler);
  router.post("/allocations/initialize", requirePermission(MANAGE), initializeBalancesHandler);
  router.post("/allocations/adjust", requirePermission(MANAGE), adjustBalanceHandler);
  router.post("/allocations/bulk-adjust", requirePermission(MANAGE), bulkAdjustBalancesHandler);
  router.get("/eligibility", requirePermission(MANAGE), getEligibilityRulesHandler);
  router.post("/eligibility", requirePermission(MANAGE), saveEligibilityRulesHandler);
  router.post("/eligibility/preview", requirePermission(MANAGE), previewEligibilityHandler);
  router.get("/usage-policies", requirePermission(MANAGE), getUsagePoliciesHandler);
  router.post("/usage-policies", requirePermission(MANAGE), saveUsagePoliciesHandler);

  // Year-End Carry Forward Review, Limits & Execution (Super Admin)
  router.get("/carry-forward/status", requirePermission(MANAGE), getCarryForwardStatusHandler);
  router.get("/carry-forward/preview", requirePermission(MANAGE), previewCarryForwardHandler);
  router.post(
    "/carry-forward/execute",
    requirePermission([PERMISSIONS.SETTINGS_MANAGE]),
    executeCarryForwardHandler
  );

  return router;
}

