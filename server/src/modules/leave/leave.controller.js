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
} from "./leave.service.js";
import {
  getAllocationOverview,
  initializeUserBalances,
  upsertUserBalance,
  bulkUpsertUserBalances,
  getEligibilityRules,
  saveEligibilityRules,
  previewEligibilityRule,
  getUsagePolicies,
  saveUsagePolicies,
} from "./leave.allocation.service.js";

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


