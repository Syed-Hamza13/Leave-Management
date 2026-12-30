import { ok, created } from "../../lib/responses.js";
import {
  leavePreviewSchema,
  leaveSubmitSchema,
  leaveActionSchema,
  leaveRulesSchema,
  leaveSettingsSchema,
  initializeBalancesSchema,
  adjustBalanceSchema,
  bulkAdjustBalancesSchema,
  saveEligibilityRulesSchema,
  previewEligibilitySchema,
  saveUsagePoliciesSchema,
  carryForwardExecuteSchema,
} from "./leave.validation.js";
import {
  previewLeaveRequest,
  submitLeaveRequest,
  approveLeaveRequest,
  rejectLeaveRequest,
  cancelLeaveRequest,
  listMyRequests,
  listPendingApprovals,
  getLeaveRules,
  saveLeaveRules,
  getHolidays,
  saveHolidays,
  getLeaveSettings,
  saveLeaveSettings,
  getMyLeaveBalancesForUser,
  getMonthlyCalendarReport,
} from "./leave.service.js";
import { PERMISSIONS } from "../../lib/permissions.js";
import {
  getAllocationOverview,
  initializeUserBalances,
  upsertUserBalance,
  bulkUpsertUserBalances,
  listLwpRecords,
  getEligibilityRules,
  saveEligibilityRules,
  previewEligibilityRule,
  getUsagePolicies,
  saveUsagePolicies,
} from "./leave.allocation.service.js";
import {
  getCarryForwardStatus,
  previewYearEndCarryForward,
  executeYearEndCarryForward,
} from "./leave.carryForward.service.js";

function getActorUserId(req) {
  return req.session?.user?.id ?? null;
}

export async function previewLeaveHandler(req, res, next) {
  try {
    const payload = leavePreviewSchema.parse(req.body);
    const applicantId = req.body.applicantId || getActorUserId(req);

    const preview = await previewLeaveRequest({
      applicantId,
      ...payload,
    });

    return ok(res, preview);
  } catch (error) {
    return next(error);
  }
}

export async function submitLeaveHandler(req, res, next) {
  try {
    const payload = leaveSubmitSchema.parse(req.body);
    const applicantId = getActorUserId(req);

    const result = await submitLeaveRequest({
      applicantId,
      ...payload,
      actorUserId: applicantId,
    });

    return created(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function approveLeaveHandler(req, res, next) {
  try {
    const { requestId } = req.params;
    const { remarks } = leaveActionSchema.parse(req.body || {});
    const actorUserId = getActorUserId(req);

    const result = await approveLeaveRequest({
      requestId: Number(requestId),
      remarks,
      actorUserId,
    });

    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function rejectLeaveHandler(req, res, next) {
  try {
    const { requestId } = req.params;
    const { remarks } = leaveActionSchema.parse(req.body || {});
    const actorUserId = getActorUserId(req);

    const result = await rejectLeaveRequest({
      requestId: Number(requestId),
      remarks,
      actorUserId,
    });

    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function cancelLeaveHandler(req, res, next) {
  try {
    const { requestId } = req.params;
    const actorUserId = getActorUserId(req);

    const result = await cancelLeaveRequest({
      requestId: Number(requestId),
      actorUserId,
    });

    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function listMyRequestsHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const page = Number(req.query.page) || 1;
    const pageSize = Number(req.query.pageSize) || 20;
    const status = req.query.status || null;

    const result = await listMyRequests(userId, { status, page, pageSize });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function listPendingApprovalsHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const page = Number(req.query.page) || 1;
    const pageSize = Number(req.query.pageSize) || 20;

    const result = await listPendingApprovals(userId, { page, pageSize });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function getLeaveRulesHandler(req, res, next) {
  try {
    const rules = await getLeaveRules();
    return ok(res, rules);
  } catch (error) {
    return next(error);
  }
}

export async function saveLeaveRulesHandler(req, res, next) {
  try {
    const { rules } = leaveRulesSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const saved = await saveLeaveRules(rules, actorUserId);
    return ok(res, saved);
  } catch (error) {
    return next(error);
  }
}

export async function getHolidaysHandler(req, res, next) {
  try {
    const holidays = await getHolidays();
    return ok(res, holidays);
  } catch (error) {
    return next(error);
  }
}

export async function saveHolidaysHandler(req, res, next) {
  try {
    const holidays = Array.isArray(req.body) ? req.body : req.body.holidays || [];
    const actorUserId = getActorUserId(req);

    const saved = await saveHolidays(holidays, actorUserId);
    return ok(res, saved);
  } catch (error) {
    return next(error);
  }
}

export async function getLeaveSettingsHandler(req, res, next) {
  try {
    const settings = await getLeaveSettings();
    return ok(res, settings);
  } catch (error) {
    return next(error);
  }
}

export async function saveLeaveSettingsHandler(req, res, next) {
  try {
    const settings = leaveSettingsSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const saved = await saveLeaveSettings(settings, actorUserId);
    return ok(res, saved);
  } catch (error) {
    return next(error);
  }
}

export async function getMyBalancesHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    const month = req.query.month ? Number(req.query.month) : null;

    const balances = await getMyLeaveBalancesForUser(userId, year, month);
    return ok(res, balances);
  } catch (error) {
    return next(error);
  }
}

export async function getMyLwpRecordsHandler(req, res, next) {
  try {
    const userId = getActorUserId(req);
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    const data = await listLwpRecords({ year, userId });
    return ok(res, data);
  } catch (error) {
    return next(error);
  }
}

export async function getLwpRecordsHandler(req, res, next) {
  try {
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    const userId = req.query.userId ? Number(req.query.userId) : null;
    const leaveType = req.query.leaveType || null;
    const data = await listLwpRecords({ year, userId, leaveType });
    return ok(res, data);
  } catch (error) {
    return next(error);
  }
}

export async function getCalendarReportHandler(req, res, next) {
  try {
    const actorUserId = getActorUserId(req);
    const perms = req.permissions || new Set();
    const canViewAll =
      perms.has(PERMISSIONS.SETTINGS_MANAGE) ||
      perms.has(PERMISSIONS.TABLES_MANAGE) ||
      perms.has(PERMISSIONS.FORMS_MANAGE) ||
      perms.has(PERMISSIONS.ORGANIZATION_MANAGE) ||
      perms.has(PERMISSIONS.USERS_VIEW);

    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();
    const month = req.query.month ? Number(req.query.month) : new Date().getMonth() + 1;
    const requestedUserId =
      req.query.userId && req.query.userId !== "all" ? Number(req.query.userId) : null;

    const report = await getMonthlyCalendarReport({
      year,
      month,
      userId: canViewAll ? requestedUserId : actorUserId,
      canViewAll,
      actorUserId,
    });
    return ok(res, report);
  } catch (error) {
    return next(error);
  }
}

export async function getAllocationOverviewHandler(req, res, next) {
  try {
    const year = req.query.year ? Number(req.query.year) : new Date().getFullYear();

    const overview = await getAllocationOverview({ year });
    return ok(res, overview);
  } catch (error) {
    return next(error);
  }
}

export async function initializeBalancesHandler(req, res, next) {
  try {
    const payload = initializeBalancesSchema.parse(req.body || {});
    const actorUserId = getActorUserId(req);

    const result = await initializeUserBalances({ ...payload, actorUserId });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function adjustBalanceHandler(req, res, next) {
  try {
    const payload = adjustBalanceSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const result = await upsertUserBalance({ ...payload, actorUserId });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function bulkAdjustBalancesHandler(req, res, next) {
  try {
    const payload = bulkAdjustBalancesSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const result = await bulkUpsertUserBalances({ ...payload, actorUserId });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function getEligibilityRulesHandler(req, res, next) {
  try {
    const rules = await getEligibilityRules();
    return ok(res, rules);
  } catch (error) {
    return next(error);
  }
}

export async function saveEligibilityRulesHandler(req, res, next) {
  try {
    const { rules } = saveEligibilityRulesSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const saved = await saveEligibilityRules(rules, actorUserId);
    return ok(res, saved);
  } catch (error) {
    return next(error);
  }
}

export async function previewEligibilityHandler(req, res, next) {
  try {
    const payload = previewEligibilitySchema.parse(req.body || {});
    const result = await previewEligibilityRule(payload);
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function getUsagePoliciesHandler(req, res, next) {
  try {
    const policies = await getUsagePolicies();
    return ok(res, policies);
  } catch (error) {
    return next(error);
  }
}

export async function saveUsagePoliciesHandler(req, res, next) {
  try {
    const { policies } = saveUsagePoliciesSchema.parse(req.body);
    const actorUserId = getActorUserId(req);

    const saved = await saveUsagePolicies(policies, actorUserId);
    return ok(res, saved);
  } catch (error) {
    return next(error);
  }
}

export async function getCarryForwardStatusHandler(req, res, next) {
  try {
    const toYear = req.query.toYear ? Number(req.query.toYear) : new Date().getFullYear();
    const fromYear = req.query.fromYear ? Number(req.query.fromYear) : toYear - 1;
    const result = await getCarryForwardStatus({ fromYear, toYear });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function previewCarryForwardHandler(req, res, next) {
  try {
    const toYear = req.query.toYear ? Number(req.query.toYear) : new Date().getFullYear();
    const fromYear = req.query.fromYear ? Number(req.query.fromYear) : toYear - 1;
    const result = await previewYearEndCarryForward({ fromYear, toYear });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}

export async function executeCarryForwardHandler(req, res, next) {
  try {
    const payload = carryForwardExecuteSchema.parse(req.body || {});
    const actorUserId = getActorUserId(req);
    const result = await executeYearEndCarryForward({
      ...payload,
      actorUserId,
      executionMode: "notify_admin_approval",
    });
    return ok(res, result);
  } catch (error) {
    return next(error);
  }
}


