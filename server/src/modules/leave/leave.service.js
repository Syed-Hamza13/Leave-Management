import { db } from "../../config/database.js";
import { badRequest, forbidden, notFound } from "../../lib/appError.js";
import { formatDateDDMMYYYY } from "../../lib/dates.js";
import { parseJsonColumn, stringifyJsonColumn } from "../../lib/jsonColumn.js";
import { withTransaction } from "../../lib/transactions.js";
import { recordAudit } from "../audit/audit.service.js";
import { findSectionConfigRow } from "../sections/sectionConfig.repository.js";
import {
  findTableByKey,
  insertTable,
  insertColumn,
  findColumnsByTableId,
} from "../tables/table.repository.js";
import { findUserRowById, findProfileValuesByUserIds } from "../users/user.repository.js";

import {
  calculateLeaveDuration,
  checkNoticeRequirement,
  getTodayDateKey,
  DEFAULT_CALCULATION_CONFIG,
} from "./leave.calculator.js";
import { getGeneralSettings } from "../settings/settings.service.js";
import { findMatchingRule } from "./leave.ruleEvaluator.js";
import {
  loadRoutingGraph,
  resolveApprovers,
  resolveNotifyTargets,
} from "./leave.routingResolver.js";
import {
  dispatchNotifications,
  renderNotificationTemplate,
} from "../notifications/notifications.service.js";
import {
  checkLeaveBalance,
  deductLeaveBalance,
  getLeaveBalanceTableId,
  recordLwpEntry,
} from "./leave.balance.service.js";
import {
  evaluateReasonRequirement,
  findUsagePolicyForType,
  getLeaveTypesCatalog,
  getMyLeaveBalances,
  getUsagePolicies,
  listLwpRecords,
  loadActiveUsersWithProfiles,
  resolveEffectiveUsagePolicy,
  roundAmount,
} from "./leave.allocation.service.js";
import {
  findLeaveRules,
  saveLeaveRules as repoSaveLeaveRules,
  findHolidays as repoFindHolidays,
  saveHolidays as repoSaveHolidays,
  findLeaveSettings,
  saveLeaveSettings as repoSaveLeaveSettings,
  resolveEffectiveLeaveSettings,
  DEFAULT_LEAVE_SETTINGS,
} from "./leave.repository.js";

/**
 * Ensures a dynamic managed table exists with given columns.
 * Returns the table id.
 */
async function ensureTableWithColumns({ key, label, description, columns = [], actorUserId = null }) {
  let table = await findTableByKey(key);
  if (!table) {
    const tableId = await withTransaction(async (conn) => {
      const insertedId = await insertTable(conn, {
        key,
        label,
        description,
        actorUserId,
      });

      let sortOrder = 0;
      for (const col of columns) {
        await insertColumn(conn, {
          tableId: insertedId,
          key: col.key,
          label: col.label,
          dataType: col.dataType,
          config: col.config || {},
          isRequired: Boolean(col.isRequired),
          isUnique: Boolean(col.isUnique),
          isSearchable: Boolean(col.isSearchable ?? true),
          isVisible: Boolean(col.isVisible ?? true),
          sortOrder: sortOrder++,
          actorUserId,
        });
      }
      return insertedId;
    });

    table = { id: tableId, key, label };
  }
  return Number(table.id);
}

/**
 * Ensures default leave tables exist if not already configured.
 */
export async function ensureDefaultLeaveTables(actorUserId = null) {
  const requestsTableId = await ensureTableWithColumns({
    key: "leave_requests",
    label: "Leave Requests",
    description: "Configurable table for tracking employee leave applications.",
    columns: [
      { key: "applicant", label: "Applicant", dataType: "user_reference", isRequired: true },
      { key: "leave_type", label: "Leave Type", dataType: "dropdown", isRequired: true },
      { key: "start_date", label: "Start Date", dataType: "date", isRequired: true },
      { key: "end_date", label: "End Date", dataType: "date", isRequired: true },
      { key: "session", label: "Session / Duration", dataType: "dropdown", isRequired: false },
      { key: "days", label: "Calculated Days", dataType: "number", isRequired: true },
      { key: "reason", label: "Reason", dataType: "textarea", isRequired: false },
      { key: "is_emergency", label: "Emergency / Medical", dataType: "boolean", isRequired: false },
      { key: "status", label: "Status", dataType: "dropdown", isRequired: true },
      { key: "assigned_approver", label: "Assigned Approver", dataType: "user_reference", isRequired: false },
      { key: "notified_users", label: "Informed / CC", dataType: "user_reference", isRequired: false, config: { allowMultiple: true } },
      { key: "approver_remarks", label: "Approver Remarks", dataType: "textarea", isRequired: false },
    ],
    actorUserId,
  });

  const balancesTableId = await ensureTableWithColumns({
    key: "leave_balances",
    label: "Leave Balances",
    description: "Configurable table for employee leave quotas and ledger balances.",
    columns: [
      { key: "user", label: "User", dataType: "user_reference", isRequired: true },
      { key: "leave_type", label: "Leave Type", dataType: "dropdown", isRequired: true },
      { key: "year", label: "Year", dataType: "number", isRequired: true },
      { key: "opening_balance", label: "Opening Balance", dataType: "number", isRequired: false },
      { key: "accrued", label: "Accrued", dataType: "number", isRequired: false },
      { key: "availed", label: "Availed", dataType: "number", isRequired: false },
      { key: "closing_balance", label: "Closing Balance", dataType: "number", isRequired: true },
      { key: "short_leave_slots_remaining", label: "Short Leave Slots Remaining", dataType: "number", isRequired: false },
    ],
    actorUserId,
  });

  return { requestsTableId, balancesTableId };
}

/**
 * Resolves the Leave Requests table ID from section config or table key.
 */
export async function getLeaveRequestsTableId() {
  const sectionRow = await findSectionConfigRow("leave-requests");
  if (sectionRow && sectionRow.setting_value) {
    const parsed = parseJsonColumn(sectionRow.setting_value, null);
    if (parsed && parsed.tableId) {
      return Number(parsed.tableId);
    }
  }

  const table =
    (await findTableByKey("leave_requests")) ||
    (await findTableByKey("leave_request"));

  if (table) return Number(table.id);

  const { requestsTableId } = await ensureDefaultLeaveTables();
  return requestsTableId;
}

/**
 * Loads applicant user object with custom profile attributes.
 */
async function loadApplicantUser(userId) {
  const userRow = await findUserRowById(userId);
  if (!userRow) {
    throw notFound("Applicant user not found.");
  }

  const profileMap = await findProfileValuesByUserIds([userId]);
  const values = profileMap.get(Number(userId)) || {};

  const [roleRows] = await db.execute(
    `SELECT r.role_key FROM roles r INNER JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?`,
    [userId]
  );
  const roles = roleRows.map((r) => r.role_key);
  const role = roles[0] || null;

  return {
    id: Number(userRow.id),
    email: userRow.email,
    firstName: userRow.first_name,
    lastName: userRow.last_name,
    fullName: `${userRow.first_name} ${userRow.last_name}`.trim(),
    status: userRow.status,
    role,
    roles,
    values,
  };
}

export async function getMyLeaveBalancesForUser(
  userId,
  year = new Date().getFullYear(),
  month = null
) {
  const applicant = await loadApplicantUser(userId);
  return getMyLeaveBalances({ applicant, year, month });
}

/**
 * Checks whether the employee already has an active Approved or Pending Approval
 * leave request (of any leave type) overlapping [startDate, endDate].
 */
async function findOverlappingLeaveRequest({ applicantId, startDate, endDate }) {
  const reqStart = String(startDate || "").slice(0, 10);
  const reqEnd = String(endDate || reqStart).slice(0, 10);
  if (!reqStart || !reqEnd) {
    return { hasOverlap: false, conflictingRequest: null, message: null };
  }

  const tableId = await getLeaveRequestsTableId();
  const [rows] = await db.execute(
    `
      SELECT r.id, r.data
      FROM table_records r
      WHERE r.table_id = ?
        AND r.status = 'active'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) AS UNSIGNED) = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.status')) IN ('Approved', 'Pending Approval')
        AND JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date')) <= ?
        AND COALESCE(
          NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.end_date')), 'null'), ''),
          JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date'))
        ) >= ?
      ORDER BY r.id DESC
      LIMIT 1
    `,
    [tableId, Number(applicantId), reqEnd, reqStart]
  );

  if (rows.length === 0) {
    return { hasOverlap: false, conflictingRequest: null, message: null };
  }

  const v = parseJsonColumn(rows[0].data, {});
  const exStart = String(v.start_date || "").slice(0, 10);
  const exEnd = String(v.end_date || exStart).slice(0, 10);
  const exStatus = v.status || "Pending Approval";
  const exType = v.leave_type || "Leave";
  const isRange = Boolean(exEnd && exEnd !== exStart);
  const whenPhrase = isRange
    ? `from ${formatDateDDMMYYYY(exStart)} to ${formatDateDDMMYYYY(exEnd)}`
    : `on ${formatDateDDMMYYYY(exStart)}`;
  const message =
    exStatus === "Approved"
      ? `You already have an Approved ${exType} ${whenPhrase}. Please choose different dates.`
      : `You have already applied for ${exType} ${whenPhrase} (${exStatus}). Please choose different dates, or cancel your pending request first.`;

  return {
    hasOverlap: true,
    conflictingRequest: {
      id: Number(rows[0].id),
      leaveType: exType,
      status: exStatus,
      startDate: exStart,
      endDate: exEnd,
      days: Number(v.days ?? 0) || 0,
    },
    message,
  };
}

/**
 * Previews a leave request calculation and routing without persisting.
 */
export async function previewLeaveRequest({
  applicantId,
  startDate,
  endDate,
  session = "full_day",
  leaveType = "Privilege Leave",
  isEmergency = false,
}) {
  const targetYear = Number(String(startDate || "").slice(0, 4)) || new Date().getFullYear();
  const [applicant, holidays, leaveSettings, usagePolicies] = await Promise.all([
    loadApplicantUser(applicantId),
    repoFindHolidays(),
    findLeaveSettings(),
    getUsagePolicies(),
  ]);

  const effectiveSettings = resolveEffectiveLeaveSettings(leaveSettings, targetYear);
  const rawUsagePolicy = findUsagePolicyForType(usagePolicies, leaveType);
  const effectiveUsagePolicy = resolveEffectiveUsagePolicy(rawUsagePolicy, targetYear);

  const isShortLeave = String(leaveType).toLowerCase().includes("short");
  const effectiveSession =
    session && session !== "full_day"
      ? session
      : isShortLeave
        ? "short_leave"
        : session || "full_day";

  const durationInfo = calculateLeaveDuration({
    startDate,
    endDate,
    session: effectiveSession,
    leaveType,
    holidays,
    config: {
      applySandwichRule:
        Boolean(effectiveSettings.sandwichRuleEnabled) &&
        Boolean(effectiveUsagePolicy.sandwichEnabled !== false),
      sandwichThresholdDays: Number(effectiveSettings.sandwichThresholdDays ?? 7) || 7,
    },
  });

  const balanceInfo = await checkLeaveBalance({
    userId: applicantId,
    leaveType,
    days: durationInfo.calculatedDays,
    session: effectiveSession,
    applicant,
    startDate: durationInfo.startDate,
    endDate: durationInfo.endDate,
    breakdown: durationInfo.breakdown,
  });

  const [generalSettings, overlapInfo] = await Promise.all([
    getGeneralSettings(),
    findOverlappingLeaveRequest({
      applicantId,
      startDate: durationInfo.startDate,
      endDate: durationInfo.endDate,
    }),
  ]);
  const todayDateKey = getTodayDateKey(generalSettings?.timezone);

  const noticeInfo = checkNoticeRequirement({
    startDate,
    endDate: durationInfo.endDate,
    calculatedDays: durationInfo.calculatedDays,
    isEmergency,
    leaveType,
    usagePolicy: balanceInfo?.usagePolicy || null,
    todayDateKey,
  });

  const rules = await findLeaveRules();
  const graph = await loadRoutingGraph();

  const requestData = {
    days: durationInfo.calculatedDays,
    leave_type: leaveType,
    session: effectiveSession,
    is_emergency: isEmergency,
    startDate,
    endDate,
  };

  const matchedRule = findMatchingRule(rules, { requestData, applicant });

  const approverInfo = matchedRule
    ? await resolveApprovers(matchedRule.actions, { applicant, graph })
    : { requiresApproval: true, approverUserIds: [], approverLabel: "Standard Approval" };

  const rawNotifyTargets = matchedRule?.actions?.notifyTargets || [];
  const approverExcludeIds = approverInfo.approverUserIds || [];
  const [notifyUserIds, notifyOnRequestUserIds, notifyOnApprovalUserIds] = matchedRule
    ? await Promise.all([
        resolveNotifyTargets(rawNotifyTargets, {
          applicant,
          graph,
          eventType: null,
          excludeUserIds: approverExcludeIds,
        }),
        resolveNotifyTargets(rawNotifyTargets, {
          applicant,
          graph,
          eventType: "on_request",
          excludeUserIds: approverExcludeIds,
        }),
        resolveNotifyTargets(rawNotifyTargets, {
          applicant,
          graph,
          eventType: "on_approval",
          excludeUserIds: approverExcludeIds,
        }),
      ])
    : [[], [], []];

  const reasonRequirement = evaluateReasonRequirement({
    usagePolicy: balanceInfo?.usagePolicy,
    calculatedDays: durationInfo.calculatedDays,
    leaveType,
  });

  return {
    applicant: {
      id: applicant.id,
      fullName: applicant.fullName || applicant.email || `User #${applicant.id}`,
      email: applicant.email,
    },
    duration: durationInfo,
    notice: noticeInfo,
    overlap: overlapInfo,
    balance: balanceInfo,
    reasonRequirement,
    matchedRule: matchedRule ? { id: matchedRule.id, name: matchedRule.name } : null,
    approval: approverInfo,
    notifyUserIds,
    notifyOnRequestUserIds,
    notifyOnApprovalUserIds,
  };
}

/**
 * Submits a new leave request.
 */
export async function submitLeaveRequest({
  applicantId,
  startDate,
  endDate,
  session = "full_day",
  leaveType = "Privilege Leave",
  isEmergency = false,
  reason = "",
  actorUserId = null,
}) {
  const isShortLeave = String(leaveType).toLowerCase().includes("short");
  const effectiveSession =
    session && session !== "full_day"
      ? session
      : isShortLeave
        ? "short_leave"
        : session || "full_day";

  const preview = await previewLeaveRequest({
    applicantId,
    startDate,
    endDate,
    session: effectiveSession,
    leaveType,
    isEmergency,
  });

  if (preview.notice?.isPastDate) {
    throw badRequest(
      preview.notice.message || "Leave cannot be applied for past dates.",
      { code: "PAST_DATE_NOT_ALLOWED" }
    );
  }

  if (preview.overlap?.hasOverlap) {
    throw badRequest(
      preview.overlap.message ||
        "You already have an active leave request on overlapping dates.",
      { code: "OVERLAPPING_LEAVE_DATES" }
    );
  }

  if (preview.balance?.isEligible === false) {
    throw badRequest(preview.balance.message || `You are not eligible to apply for ${leaveType}.`, {
      code: "LEAVE_NOT_ELIGIBLE",
    });
  }

  if (preview.balance?.hasBalance === false) {
    throw badRequest(preview.balance.message || `Insufficient ${leaveType} balance.`, {
      code: "INSUFFICIENT_LEAVE_BALANCE",
    });
  }

  if (preview.reasonRequirement?.required && !String(reason || "").trim()) {
    throw badRequest(
      preview.reasonRequirement.message || "Please provide a reason for your leave application.",
      { code: "REASON_REQUIRED" }
    );
  }

  if (preview.notice?.isBlocked) {
    throw badRequest(
      preview.notice.message || "This leave requires applying earlier in advance.",
      { code: "NOTICE_PERIOD_NOT_MET" }
    );
  }

  const tableId = await getLeaveRequestsTableId();
  const initialStatus = preview.approval.requiresApproval ? "Pending Approval" : "Approved";
  const assignedApproverId =
    preview.approval.activeApproverUserIds?.[0] || preview.approval.approverUserIds?.[0] || null;
  const activeApprovers =
    preview.approval.activeApproverUserIds || preview.approval.approverUserIds || [];

  const recordValues = {
    applicant: Number(applicantId),
    leave_type: leaveType,
    start_date: preview.duration.startDate,
    end_date: preview.duration.endDate,
    session: effectiveSession,
    days: preview.duration.calculatedDays,
    sandwiched_days: preview.duration.sandwichedDaysCount,
    reason,
    is_emergency: Boolean(isEmergency),
    status: initialStatus,
    approval_mode: preview.approval.approvalMode || "sequential",
    current_step: 0,
    approval_steps: preview.approval.steps || [],
    approval_history: [],
    assigned_approver: assignedApproverId,
    assigned_approvers: activeApprovers,
    all_approver_ids: preview.approval.approverUserIds || [],
    notified_users: preview.notifyUserIds,
    notify_on_request_users: preview.notifyOnRequestUserIds,
    notify_on_approval_users: preview.notifyOnApprovalUserIds,
    rule_id: preview.matchedRule?.id || null,
    rule_name: preview.matchedRule?.name || null,
    approver_remarks: null,
    paid_units: preview.balance?.paidUnits ?? preview.balance?.deductionAmount ?? preview.duration.calculatedDays,
    lwp_units: preview.balance?.lwpUnits ?? 0,
    paid_days: preview.balance?.paidDays ?? preview.duration.calculatedDays,
    lwp_days: preview.balance?.lwpDays ?? 0,
    lwp_converted: Boolean(preview.balance?.hasLwpOverflow),
    is_unpaid_leave: Boolean(preview.balance?.isUnpaidLeave),
    lwp_source: preview.balance?.lwpSource || null,
    leave_unit: preview.balance?.leaveUnit || "days",
    monthly_paid_breakdown: preview.balance?.monthlyBreakdown || null,
    balance_breakdown_message: preview.balance?.message || null,
  };

  const leaveSettings = await findLeaveSettings();
  const activeStepNames = preview.approval.steps?.[0]?.approverNamesText || preview.approval.approverLabel || "Approver";
  const templateVars = {
    applicant: preview.applicant?.fullName || `User #${applicantId}`,
    leaveType,
    startDate: formatDateDDMMYYYY(preview.duration.startDate),
    endDate: formatDateDDMMYYYY(preview.duration.endDate),
    days: preview.duration.calculatedDays,
    status: initialStatus,
    reason: reason || "—",
    approver: initialStatus === "Approved" ? "Auto-Approved" : activeStepNames,
    step: preview.approval.steps?.[0]?.label || "Approval Step",
    ruleName: preview.matchedRule?.name || "Standard Rule",
  };

  const createdId = await withTransaction(async (conn) => {
    const [result] = await conn.execute(
      `
        INSERT INTO table_records (table_id, schema_version, data, status, created_by, updated_by)
        VALUES (?, 1, ?, 'active', ?, ?)
      `,
      [tableId, stringifyJsonColumn(recordValues), applicantId, actorUserId ?? applicantId]
    );

    const insertId = result.insertId;

    // If auto-approved, deduct paid units and record LWP entry (if any)
    if (initialStatus === "Approved") {
      await deductLeaveBalance(conn, {
        userId: applicantId,
        leaveType,
        days: preview.duration.calculatedDays,
        session: effectiveSession,
        deductionUnits: preview.balance?.paidUnits ?? null,
        year: Number(String(preview.duration.startDate || "").slice(0, 4)) || null,
        actorUserId: actorUserId ?? applicantId,
      });

      if (
        Number(recordValues.lwp_units) > 0 ||
        Number(recordValues.lwp_days) > 0 ||
        recordValues.is_unpaid_leave
      ) {
        await recordLwpEntry(conn, {
          userId: applicantId,
          leaveRequestId: insertId,
          leaveType,
          startDate: preview.duration.startDate,
          endDate: preview.duration.endDate,
          leaveUnit: recordValues.leave_unit,
          lwpDays: recordValues.lwp_days,
          lwpUnits: recordValues.lwp_units,
          lwpSource: recordValues.lwp_source || (recordValues.is_unpaid_leave ? "direct_lwp" : "balance_exhausted"),
          reason,
          notes: recordValues.balance_breakdown_message,
          approvedBy: actorUserId ?? applicantId,
          approvedAt: new Date(),
          actorUserId: actorUserId ?? applicantId,
        });
      }

      const autoApproveCcUsers = Array.from(
        new Set([...(preview.notifyOnApprovalUserIds || []), ...(preview.notifyOnRequestUserIds || [])])
      );
      if (autoApproveCcUsers.length > 0) {
        const titleTpl = leaveSettings.ccApprovalTitleTemplate || DEFAULT_LEAVE_SETTINGS.ccApprovalTitleTemplate;
        const msgTpl = leaveSettings.ccApprovalMessageTemplate || DEFAULT_LEAVE_SETTINGS.ccApprovalMessageTemplate;
        await dispatchNotifications(conn, {
          userIds: autoApproveCcUsers,
          title: renderNotificationTemplate(titleTpl, templateVars),
          message: renderNotificationTemplate(msgTpl, templateVars),
          category: "leave_cc",
          eventType: "on_approval",
          entityType: "leave_requests",
          entityId: insertId,
          linkUrl: null,
          metadata: { leaveRequestId: insertId, applicantId, leaveType, status: initialStatus },
          createdBy: actorUserId ?? applicantId,
        });
      }
    } else {
      // Notify active approver(s) if enabled
      await dispatchApproverPendingNotifications(conn, {
        recipientIds: activeApprovers,
        leaveSettings,
        vars: templateVars,
        requestId: insertId,
        applicantId,
        actorUserId: actorUserId ?? applicantId,
      });

      if ((preview.notifyOnRequestUserIds || []).length > 0) {
        const titleTpl = leaveSettings.ccRequestTitleTemplate || DEFAULT_LEAVE_SETTINGS.ccRequestTitleTemplate;
        const msgTpl = leaveSettings.ccRequestMessageTemplate || DEFAULT_LEAVE_SETTINGS.ccRequestMessageTemplate;
        await dispatchNotifications(conn, {
          userIds: preview.notifyOnRequestUserIds,
          title: renderNotificationTemplate(titleTpl, templateVars),
          message: renderNotificationTemplate(msgTpl, templateVars),
          category: "leave_cc",
          eventType: "on_request",
          entityType: "leave_requests",
          entityId: insertId,
          linkUrl: null,
          metadata: { leaveRequestId: insertId, applicantId, leaveType, status: initialStatus },
          createdBy: actorUserId ?? applicantId,
        });
      }
    }

    await recordAudit({
      connection: conn,
      action: "leave.request.create",
      entityType: "table_records",
      entityId: insertId,
      summary: {
        tableId,
        applicantId,
        leaveType,
        days: preview.duration.calculatedDays,
        status: initialStatus,
        assignedApproverId,
      },
      actorUserId: actorUserId ?? applicantId,
    });

    return insertId;
  });

  return {
    id: createdId,
    tableId,
    status: initialStatus,
    preview,
    values: recordValues,
  };
}

/**
 * Approves a leave request, advancing multi-step chains or completing final approval.
 */
export async function approveLeaveRequest({ requestId, remarks = "", actorUserId }) {
  const tableId = await getLeaveRequestsTableId();

  const [rows] = await db.execute(
    `SELECT id, data, status, created_by FROM table_records WHERE id = ? AND table_id = ? LIMIT 1`,
    [requestId, tableId]
  );

  if (rows.length === 0) {
    throw notFound("Leave request not found.");
  }

  const record = rows[0];
  const values = parseJsonColumn(record.data, {});

  if (values.status === "Approved") {
    throw badRequest("This leave request is already approved.");
  }
  if (values.status === "Rejected") {
    throw badRequest("This leave request is already rejected.");
  }

  const steps = Array.isArray(values.approval_steps) ? values.approval_steps : [];
  const currentStepIdx = Number(values.current_step) || 0;
  const approvalMode = values.approval_mode || "sequential";
  const actorIdNum = Number(actorUserId);

  // If multi-step approval workflow is configured
  if (steps.length > 0) {
    if (!Array.isArray(values.approval_history)) {
      values.approval_history = [];
    }

    if (approvalMode === "parallel") {
      // Parallel mode: actor approves all unapproved steps they belong to
      const matchingSteps = steps.filter(
        (s) =>
          (s.userIds || []).map(Number).includes(actorIdNum) &&
          s.status !== "approved" &&
          !(s.approvedBy || []).map(Number).includes(actorIdNum)
      );

      if (matchingSteps.length === 0) {
        const isAnyApprover = steps.some((s) =>
          (s.userIds || []).map(Number).includes(actorIdNum)
        );
        if (isAnyApprover) {
          throw badRequest("You have already approved this leave request.");
        }
        throw forbidden("You are not authorized to approve this leave request.");
      }

      for (const step of matchingSteps) {
        if (!Array.isArray(step.approvedBy)) {
          step.approvedBy = [];
        }
        if (!step.approvedBy.includes(actorIdNum)) {
          step.approvedBy.push(actorIdNum);
        }

        const stepUserIds = (step.userIds || []).map(Number);
        const policy = step.multiUserPolicy || "any";

        if (policy === "all") {
          const allApproved =
            stepUserIds.length > 0 &&
            stepUserIds.every((id) => step.approvedBy.includes(Number(id)));
          step.status = allApproved ? "approved" : "partially_approved";
        } else {
          step.status = "approved";
        }

        values.approval_history.push({
          step: step.stepOrder || steps.indexOf(step) + 1,
          stepLabel: step.label,
          actorUserId: actorIdNum,
          action: "Approved",
          remarks,
          at: new Date().toISOString(),
        });
      }

      const activeSteps = steps.filter((s) => (s.userIds || []).length > 0);
      const allStepsApproved =
        activeSteps.length > 0 && activeSteps.every((s) => s.status === "approved");

      if (!allStepsApproved) {
        const remainingApprovers = [];
        for (const s of steps) {
          if (s.status === "approved") continue;
          const uids = (s.userIds || []).map(Number);
          const approvedBySet = new Set((s.approvedBy || []).map(Number));
          for (const uid of uids) {
            if (!approvedBySet.has(uid)) {
              remainingApprovers.push(uid);
            }
          }
        }
        const uniqueRemaining = Array.from(new Set(remainingApprovers));
        values.assigned_approvers = uniqueRemaining;
        values.assigned_approver = uniqueRemaining[0] || null;
        values.approver_remarks = remarks;

        await withTransaction(async (conn) => {
          await conn.execute(
            `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
            [stringifyJsonColumn(values), actorUserId, requestId]
          );

          await recordAudit({
            connection: conn,
            action: "leave.request.step_approve",
            entityType: "table_records",
            entityId: requestId,
            summary: {
              approvalMode: "parallel",
              remainingApprovers: uniqueRemaining,
              remarks,
            },
            actorUserId,
          });
        });

        return {
          id: requestId,
          status: "Pending Approval",
          stepCompleted: false,
          totalSteps: steps.length,
          values,
        };
      }
    } else {
      // Sequential mode
      const currentStep = steps[currentStepIdx];
      if (!currentStep) {
        throw badRequest("Invalid approval step state.");
      }

      const currentStepUserIds = (currentStep.userIds || []).map(Number);

      if (!currentStepUserIds.includes(actorIdNum)) {
        const isFutureApprover = steps.slice(currentStepIdx + 1).some(
          (s) => s.userIds && s.userIds.map(Number).includes(actorIdNum)
        );
        if (isFutureApprover) {
          throw badRequest(
            `Cannot approve yet. Waiting for Step ${currentStepIdx + 1} (${currentStep.label || "previous approver"}) to approve first.`
          );
        }
        throw forbidden("You are not authorized to approve at this stage of the approval chain.");
      }

      // Record approval for current step
      if (!Array.isArray(currentStep.approvedBy)) {
        currentStep.approvedBy = [];
      }
      if (currentStep.approvedBy.includes(actorIdNum)) {
        throw badRequest("You have already approved this step.");
      }
      currentStep.approvedBy.push(actorIdNum);

      values.approval_history.push({
        step: currentStepIdx + 1,
        stepLabel: currentStep.label,
        actorUserId: actorIdNum,
        action: "Approved",
        remarks,
        at: new Date().toISOString(),
      });

      // Check step completion condition
      const policy = currentStep.multiUserPolicy || "any";
      let isStepComplete = false;

      if (policy === "all") {
        const allApproved =
          currentStepUserIds.length > 0 &&
          currentStepUserIds.every((id) => currentStep.approvedBy.includes(Number(id)));
        if (allApproved) {
          currentStep.status = "approved";
          isStepComplete = true;
        } else {
          currentStep.status = "partially_approved";
          const remaining = currentStepUserIds.filter(
            (id) => !currentStep.approvedBy.includes(Number(id))
          );
          values.assigned_approvers = remaining;
          values.assigned_approver = remaining[0] || null;
        }
      } else {
        // "any": single user approval completes this step
        currentStep.status = "approved";
        isStepComplete = true;
      }

      // If step completed:
      if (isStepComplete) {
        const nextStepIdx = currentStepIdx + 1;

        // Are there more steps in sequential chain?
        if (nextStepIdx < steps.length) {
          values.current_step = nextStepIdx;
          const nextStep = steps[nextStepIdx];
          nextStep.status = "pending";
          values.assigned_approvers = nextStep.userIds || [];
          values.assigned_approver = nextStep.userIds?.[0] || null;
          values.approver_remarks = remarks;

          const leaveSettings = await findLeaveSettings();
          const nameMap = await loadUserDisplayNameMap([values.applicant]);
          const applicantName = nameMap.get(Number(values.applicant)) || `User #${values.applicant}`;
          const nextStepVars = {
            applicant: applicantName,
            leaveType: values.leave_type,
            startDate: formatDateDDMMYYYY(values.start_date),
            endDate: formatDateDDMMYYYY(values.end_date),
            days: values.days,
            status: "Pending Approval",
            reason: values.reason || "—",
            step: nextStep.label || `Step ${nextStepIdx + 1}`,
            ruleName: values.rule_name || "Standard Rule",
          };

          await withTransaction(async (conn) => {
            await conn.execute(
              `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
              [stringifyJsonColumn(values), actorUserId, requestId]
            );

            await dispatchApproverPendingNotifications(conn, {
              recipientIds: nextStep.userIds || [],
              leaveSettings,
              vars: nextStepVars,
              requestId,
              applicantId: values.applicant,
              actorUserId,
            });

            await recordAudit({
              connection: conn,
              action: "leave.request.step_approve",
              entityType: "table_records",
              entityId: requestId,
              summary: {
                completedStep: currentStepIdx + 1,
                nextStep: nextStepIdx + 1,
                nextApprovers: nextStep.userIds,
                remarks,
              },
              actorUserId,
            });
          });

          return {
            id: requestId,
            status: "Pending Approval",
            stepCompleted: true,
            currentStep: nextStepIdx + 1,
            totalSteps: steps.length,
            values,
          };
        }
      } else {
        // Step partially approved (waiting for other users in this step)
        await withTransaction(async (conn) => {
          await conn.execute(
            `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
            [stringifyJsonColumn(values), actorUserId, requestId]
          );

          await recordAudit({
            connection: conn,
            action: "leave.request.step_partial_approve",
            entityType: "table_records",
            entityId: requestId,
            summary: {
              step: currentStepIdx + 1,
              approvedBy: currentStep.approvedBy,
              remarks,
            },
            actorUserId,
          });
        });

        return {
          id: requestId,
          status: "Pending Approval",
          stepCompleted: false,
          currentStep: currentStepIdx + 1,
          totalSteps: steps.length,
          values,
        };
      }
    }
  }

  // All steps completed or legacy rule -> final approval!
  const updatedValues = {
    ...values,
    status: "Approved",
    approver_remarks: remarks,
    approved_by: actorUserId,
    approved_at: new Date().toISOString(),
  };

  // Resolve CC recipients for final approval notification
  let ccOnApprovalUserIds = Array.isArray(values.notify_on_approval_users)
    ? [...values.notify_on_approval_users]
    : [];
  let matchedRuleName = values.rule_name || "Standard Rule";
  try {
    if (values.rule_id) {
      const rules = await findLeaveRules();
      const matchedRule = rules.find((r) => r.id === values.rule_id);
      if (matchedRule) {
        matchedRuleName = matchedRule.name || matchedRuleName;
        if (Array.isArray(matchedRule.actions?.notifyTargets)) {
          const applicantUser = await loadApplicantUser(Number(values.applicant));
          const graph = await loadRoutingGraph();
          const allApproverIds = [
            ...(Array.isArray(values.all_approver_ids) ? values.all_approver_ids : []),
            ...(Array.isArray(values.approval_steps)
              ? values.approval_steps.flatMap((s) => s.userIds || [])
              : []),
            ...(Array.isArray(values.assigned_approvers) ? values.assigned_approvers : []),
            values.assigned_approver,
          ];
          ccOnApprovalUserIds = await resolveNotifyTargets(matchedRule.actions.notifyTargets, {
            applicant: applicantUser,
            graph,
            eventType: "on_approval",
            excludeUserIds: allApproverIds,
          });
        }
      }
    }
  } catch (err) {
    console.warn("Could not dynamically re-resolve CC approval targets:", err.message);
  }

  let applicantName = `User #${values.applicant}`;
  let actorName = `User #${actorUserId}`;
  try {
    const [uRows] = await db.execute(
      `SELECT id, first_name, last_name, email FROM users WHERE id IN (?, ?)`,
      [Number(values.applicant), Number(actorUserId)]
    );
    for (const u of uRows) {
      const display = `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email || `User #${u.id}`;
      if (Number(u.id) === Number(values.applicant)) applicantName = display;
      if (Number(u.id) === Number(actorUserId)) actorName = display;
    }
  } catch (err) {
    console.warn("Could not load user names for approval CC notification:", err.message);
  }

  const leaveSettings = await findLeaveSettings();
  const approvalVars = {
    applicant: applicantName,
    leaveType: values.leave_type,
    startDate: formatDateDDMMYYYY(values.start_date),
    endDate: formatDateDDMMYYYY(values.end_date),
    days: values.days,
    status: "Approved",
    reason: values.reason || "—",
    approver: actorName,
    ruleName: matchedRuleName,
  };

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
      [stringifyJsonColumn(updatedValues), actorUserId, requestId]
    );

    // Deduct paid leave balance ledger (excluding any LWP overflow portion)
    await deductLeaveBalance(conn, {
      userId: Number(values.applicant),
      leaveType: values.leave_type,
      days: Number(values.days),
      session: values.session,
      deductionUnits:
        values.paid_units !== undefined && values.paid_units !== null
          ? Number(values.paid_units)
          : null,
      year: Number(String(values.start_date || "").slice(0, 4)) || null,
      actorUserId,
    });

    if (
      Number(updatedValues.lwp_units) > 0 ||
      Number(updatedValues.lwp_days) > 0 ||
      updatedValues.is_unpaid_leave
    ) {
      await recordLwpEntry(conn, {
        userId: Number(values.applicant),
        leaveRequestId: requestId,
        leaveType: values.leave_type,
        startDate: values.start_date,
        endDate: values.end_date,
        leaveUnit: updatedValues.leave_unit || "days",
        lwpDays: updatedValues.lwp_days ?? updatedValues.days,
        lwpUnits: updatedValues.lwp_units ?? updatedValues.lwp_days ?? updatedValues.days,
        lwpSource:
          updatedValues.lwp_source ||
          (updatedValues.is_unpaid_leave ? "direct_lwp" : "balance_exhausted"),
        reason: values.reason || null,
        notes: updatedValues.balance_breakdown_message || null,
        approvedBy: actorUserId,
        approvedAt: updatedValues.approved_at,
        actorUserId,
      });
    }

    if (ccOnApprovalUserIds.length > 0) {
      const titleTpl = leaveSettings.ccApprovalTitleTemplate || DEFAULT_LEAVE_SETTINGS.ccApprovalTitleTemplate;
      const msgTpl = leaveSettings.ccApprovalMessageTemplate || DEFAULT_LEAVE_SETTINGS.ccApprovalMessageTemplate;
      await dispatchNotifications(conn, {
        userIds: ccOnApprovalUserIds,
        title: renderNotificationTemplate(titleTpl, approvalVars),
        message: renderNotificationTemplate(msgTpl, approvalVars),
        category: "leave_cc",
        eventType: "on_approval",
        entityType: "leave_requests",
        entityId: requestId,
        linkUrl: null,
        metadata: {
          leaveRequestId: requestId,
          applicantId: values.applicant,
          leaveType: values.leave_type,
          status: "Approved",
        },
        createdBy: actorUserId,
      });
    }

    await recordAudit({
      connection: conn,
      action: "leave.request.approve",
      entityType: "table_records",
      entityId: requestId,
      summary: {
        applicantId: values.applicant,
        days: values.days,
        remarks,
      },
      actorUserId,
    });
  });

  return { id: requestId, status: "Approved", values: updatedValues };
}

/**
 * Rejects a leave request.
 */
export async function rejectLeaveRequest({ requestId, remarks = "", actorUserId }) {
  const tableId = await getLeaveRequestsTableId();

  const [rows] = await db.execute(
    `SELECT id, data, status, created_by FROM table_records WHERE id = ? AND table_id = ? LIMIT 1`,
    [requestId, tableId]
  );

  if (rows.length === 0) {
    throw notFound("Leave request not found.");
  }

  const values = parseJsonColumn(rows[0].data, {});
  const steps = Array.isArray(values.approval_steps) ? values.approval_steps : [];
  const currentStepIdx = Number(values.current_step) || 0;
  const approvalMode = values.approval_mode || "sequential";
  const actorIdNum = Number(actorUserId);

  let rejectedStepNumber = currentStepIdx + 1;

  if (steps.length > 0) {
    if (approvalMode === "sequential") {
      const currentStep = steps[currentStepIdx];
      if (!currentStep) {
        throw badRequest("Invalid approval step state.");
      }
      const currentStepUserIds = (currentStep.userIds || []).map(Number);
      if (!currentStepUserIds.includes(actorIdNum)) {
        const isFutureApprover = steps.slice(currentStepIdx + 1).some(
          (s) => s.userIds && s.userIds.map(Number).includes(actorIdNum)
        );
        if (isFutureApprover) {
          throw badRequest(
            `Cannot reject yet. Waiting for Step ${currentStepIdx + 1} (${currentStep.label || "previous approver"}) to approve first.`
          );
        }
        throw forbidden("You are not authorized to decide at this stage of the approval chain.");
      }
      currentStep.status = "rejected";
    } else {
      const actorStepIdx = steps.findIndex(
        (s) => s.status !== "approved" && (s.userIds || []).map(Number).includes(actorIdNum)
      );
      if (actorStepIdx < 0) {
        const isAnyApprover = steps.some((s) =>
          (s.userIds || []).map(Number).includes(actorIdNum)
        );
        if (isAnyApprover) {
          throw badRequest("You have already completed your approval step for this request.");
        }
        throw forbidden("You are not authorized to reject this leave request.");
      }
      steps[actorStepIdx].status = "rejected";
      rejectedStepNumber = actorStepIdx + 1;
    }
  }

  if (!Array.isArray(values.approval_history)) {
    values.approval_history = [];
  }
  values.approval_history.push({
    step: rejectedStepNumber,
    actorUserId: actorIdNum,
    action: "Rejected",
    remarks,
    at: new Date().toISOString(),
  });

  const updatedValues = {
    ...values,
    status: "Rejected",
    approver_remarks: remarks,
    rejected_by: actorUserId,
    rejected_at: new Date().toISOString(),
  };

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
      [stringifyJsonColumn(updatedValues), actorUserId, requestId]
    );

    await recordAudit({
      connection: conn,
      action: "leave.request.reject",
      entityType: "table_records",
      entityId: requestId,
      summary: {
        applicantId: values.applicant,
        remarks,
      },
      actorUserId,
    });
  });

  return { id: requestId, status: "Rejected", values: updatedValues };
}

/**
 * Cancels a leave request (by applicant).
 */
export async function cancelLeaveRequest({ requestId, actorUserId }) {
  const tableId = await getLeaveRequestsTableId();

  const [rows] = await db.execute(
    `SELECT id, data, status, created_by FROM table_records WHERE id = ? AND table_id = ? LIMIT 1`,
    [requestId, tableId]
  );

  if (rows.length === 0) {
    throw notFound("Leave request not found.");
  }

  const values = parseJsonColumn(rows[0].data, {});
  if (Number(values.applicant) !== Number(actorUserId)) {
    throw forbidden("You can only cancel your own leave requests.");
  }

  if (values.status === "Approved") {
    throw badRequest("Approved leave requests cannot be directly cancelled. Please contact HR.");
  }

  const updatedValues = {
    ...values,
    status: "Cancelled",
    cancelled_at: new Date().toISOString(),
  };

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE table_records SET data = ?, updated_by = ? WHERE id = ?`,
      [stringifyJsonColumn(updatedValues), actorUserId, requestId]
    );

    await recordAudit({
      connection: conn,
      action: "leave.request.cancel",
      entityType: "table_records",
      entityId: requestId,
      summary: { requestId },
      actorUserId,
    });
  });

  return { id: requestId, status: "Cancelled", values: updatedValues };
}

/**
 * Sends bell notifications strictly to active approver(s) when approver notifications are enabled.
 * Clicking the notification opens the Pending My Approval tab directly.
 */
async function dispatchApproverPendingNotifications(
  conn,
  { recipientIds = [], leaveSettings = {}, vars = {}, requestId, applicantId, actorUserId }
) {
  if (leaveSettings.approverNotificationEnabled === false) return 0;

  const targets = Array.from(new Set((recipientIds || []).map(Number))).filter(
    (id) => Number.isInteger(id) && id > 0 && id !== Number(applicantId)
  );
  if (targets.length === 0) return 0;

  const titleTpl =
    leaveSettings.approverNotificationTitleTemplate ||
    DEFAULT_LEAVE_SETTINGS.approverNotificationTitleTemplate;
  const msgTpl =
    leaveSettings.approverNotificationMessageTemplate ||
    DEFAULT_LEAVE_SETTINGS.approverNotificationMessageTemplate;

  return dispatchNotifications(conn, {
    userIds: targets,
    title: renderNotificationTemplate(titleTpl, vars),
    message: renderNotificationTemplate(msgTpl, vars),
    category: "leave_approver",
    eventType: "approval_pending",
    entityType: "leave_requests",
    entityId: requestId,
    linkUrl: "/leave/requests?tab=pending",
    metadata: {
      leaveRequestId: requestId,
      applicantId,
      leaveType: vars.leaveType,
      status: "Pending Approval",
    },
    createdBy: actorUserId,
  });
}

/**
 * Batch-resolves display names for a set of user IDs.
 */
async function loadUserDisplayNameMap(userIds) {
  const uniqueIds = Array.from(
    new Set(Array.from(userIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))
  );
  const nameMap = new Map();
  if (uniqueIds.length === 0) return nameMap;

  try {
    const [uRows] = await db.execute(
      `SELECT id, first_name, last_name, email FROM users WHERE id IN (${uniqueIds.map(() => "?").join(",")})`,
      uniqueIds
    );
    for (const u of uRows) {
      const fullName =
        `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.email || `User #${u.id}`;
      nameMap.set(Number(u.id), fullName);
    }
  } catch (err) {
    console.warn("Could not load user display names:", err.message);
  }
  return nameMap;
}

/**
 * Lists leave requests applied by the user.
 */
export async function listMyRequests(userId, { status = null, page = 1, pageSize = 20 } = {}) {
  const tableId = await getLeaveRequestsTableId();
  const offset = (Math.max(1, page) - 1) * pageSize;

  const conditions = [
    `r.table_id = ?`,
    `r.status = 'active'`,
    `JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) = ?`,
  ];
  const params = [tableId, String(userId)];

  if (status && status !== "all") {
    conditions.push(`JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.status')) = ?`);
    params.push(status);
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;

  const [countRows] = await db.execute(
    `SELECT COUNT(*) AS total FROM table_records r ${whereClause}`,
    params
  );
  const total = Number(countRows[0]?.total || 0);

  const [rows] = await db.execute(
    `
      SELECT
        r.id,
        r.table_id,
        r.data,
        r.status,
        r.created_at,
        r.updated_at
      FROM table_records r
      ${whereClause}
      ORDER BY r.id DESC
      LIMIT ? OFFSET ?
    `,
    [...params, String(pageSize), String(offset)]
  );

  const leaveSettings = await findLeaveSettings();
  const tooltipEnabled = leaveSettings.myStatusTooltipEnabled !== false;
  const approvedTemplate =
    leaveSettings.myStatusTooltipTemplate || DEFAULT_LEAVE_SETTINGS.myStatusTooltipTemplate;
  const initialTemplate =
    leaveSettings.myStatusInitialTooltipTemplate ||
    DEFAULT_LEAVE_SETTINGS.myStatusInitialTooltipTemplate;

  const parsedRows = rows.map((r) => ({
    row: r,
    values: parseJsonColumn(r.data, {}),
  }));

  const neededUserIds = [];
  if (tooltipEnabled) {
    for (const { values } of parsedRows) {
      if (values.status !== "Pending Approval") continue;
      for (const h of values.approval_history || []) {
        if (h?.actorUserId) neededUserIds.push(h.actorUserId);
      }
      for (const s of values.approval_steps || []) {
        neededUserIds.push(...(s.approvedBy || []), ...(s.userIds || []));
      }
      neededUserIds.push(...(values.assigned_approvers || []), values.assigned_approver);
    }
  }

  const userNameMap = tooltipEnabled ? await loadUserDisplayNameMap(neededUserIds) : new Map();

  return {
    items: parsedRows.map(({ row: r, values }) => {
      let statusTooltip = null;
      let statusTooltipTitle = null;

      if (tooltipEnabled && values.status === "Pending Approval") {
        const steps = Array.isArray(values.approval_steps) ? values.approval_steps : [];
        const history = Array.isArray(values.approval_history) ? values.approval_history : [];
        const approvalMode = values.approval_mode || "sequential";
        const currentStepIdx = Number(values.current_step) || 0;

        // Ordered unique approver IDs who have already approved
        const approvedIdList = [];
        const approvedIdSet = new Set();
        for (const h of history) {
          if (h?.action === "Approved" && h.actorUserId) {
            const id = Number(h.actorUserId);
            if (!approvedIdSet.has(id)) {
              approvedIdSet.add(id);
              approvedIdList.push(id);
            }
          }
        }
        for (const s of steps) {
          for (const uid of s.approvedBy || []) {
            const id = Number(uid);
            if (!approvedIdSet.has(id)) {
              approvedIdSet.add(id);
              approvedIdList.push(id);
            }
          }
        }

        // Remaining pending approver IDs
        const pendingIdList = [];
        const pendingIdSet = new Set();
        if (steps.length > 0) {
          const stepsToInspect =
            approvalMode === "parallel"
              ? steps.filter((s) => s.status !== "approved")
              : steps.slice(currentStepIdx).filter((s) => s.status !== "approved");
          for (const s of stepsToInspect) {
            const stepApproved = new Set((s.approvedBy || []).map(Number));
            for (const uid of s.userIds || []) {
              const id = Number(uid);
              if (!stepApproved.has(id) && !pendingIdSet.has(id)) {
                pendingIdSet.add(id);
                pendingIdList.push(id);
              }
            }
          }
        } else {
          const fallbackIds = [
            ...(Array.isArray(values.assigned_approvers) ? values.assigned_approvers : []),
            values.assigned_approver,
          ];
          for (const uid of fallbackIds) {
            const id = Number(uid);
            if (id > 0 && !approvedIdSet.has(id) && !pendingIdSet.has(id)) {
              pendingIdSet.add(id);
              pendingIdList.push(id);
            }
          }
        }

        const approvedNames = approvedIdList.map((id) => userNameMap.get(id)).filter(Boolean);
        const pendingNames = pendingIdList.map((id) => userNameMap.get(id)).filter(Boolean);

        const totalApprovers =
          Array.isArray(values.all_approver_ids) && values.all_approver_ids.length > 0
            ? values.all_approver_ids.length
            : Math.max(steps.length, approvedNames.length + pendingNames.length, 1);

        const tpl = approvedNames.length > 0 ? approvedTemplate : initialTemplate;
        statusTooltipTitle =
          approvedNames.length > 0 ? "✅ Approval Progress" : "⏳ Awaiting Approval";
        statusTooltip = renderNotificationTemplate(tpl, {
          approvedBy: approvedNames.join(", ") || "No one yet",
          pendingWith: pendingNames.join(", ") || "Assigned Approver",
          approvedCount: String(approvedNames.length),
          totalApprovers: String(totalApprovers),
        });
      }

      return {
        id: Number(r.id),
        tableId: Number(r.table_id),
        values,
        statusTooltip,
        statusTooltipTitle,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    }),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

/**
 * Lists leave requests pending approval by the current user.
 * Supports multi-step chains where all approvers in the chain can see the request,
 * but only the active step approver can act (approve/reject).
 */
export async function listPendingApprovals(userId, { page = 1, pageSize = 20 } = {}) {
  const tableId = await getLeaveRequestsTableId();
  const offset = (Math.max(1, page) - 1) * pageSize;

  const leaveSettings = await findLeaveSettings();
  const waitingTemplate =
    leaveSettings.waitingMessageTemplate ||
    DEFAULT_LEAVE_SETTINGS.waitingMessageTemplate;

  // Requests where status is 'Pending Approval' and user is either the assigned approver,
  // in assigned_approvers, or anywhere in all_approver_ids
  const conditions = [
    `r.table_id = ?`,
    `r.status = 'active'`,
    `JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.status')) = 'Pending Approval'`,
    `(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.assigned_approver')) = ?
      OR JSON_CONTAINS(COALESCE(JSON_EXTRACT(r.data, '$.assigned_approvers'), JSON_ARRAY()), CAST(? AS JSON))
      OR JSON_CONTAINS(COALESCE(JSON_EXTRACT(r.data, '$.all_approver_ids'), JSON_ARRAY()), CAST(? AS JSON)))`,
  ];
  const params = [
    tableId,
    String(userId),
    JSON.stringify(Number(userId)),
    JSON.stringify(Number(userId)),
  ];

  const whereClause = `WHERE ${conditions.join(" AND ")}`;

  const [rows] = await db.execute(
    `
      SELECT
        r.id,
        r.table_id,
        r.data,
        r.status,
        r.created_at,
        r.updated_at,
        u.first_name AS applicant_first_name,
        u.last_name AS applicant_last_name,
        u.email AS applicant_email
      FROM table_records r
      LEFT JOIN users u ON u.id = CAST(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) AS UNSIGNED)
      ${whereClause}
      ORDER BY r.id ASC
    `,
    params
  );

  // Collect all user IDs mentioned in steps across all returned rows to ensure user names are resolved
  const allNeededUserIds = new Set();
  const parsedRows = rows.map((r) => {
    const values = parseJsonColumn(r.data, {});
    const steps = Array.isArray(values.approval_steps) ? values.approval_steps : [];
    for (const step of steps) {
      if (Array.isArray(step.userIds)) {
        for (const uid of step.userIds) {
          if (uid) allNeededUserIds.add(Number(uid));
        }
      }
    }
    return { r, values, steps };
  });

  const userNameMap = await loadUserDisplayNameMap(allNeededUserIds);

  const userIdNum = Number(userId);

  const filteredItems = parsedRows
    .map(({ r, values, steps }) => {
      const currentStepIdx = Number(values.current_step) || 0;
      const approvalMode = values.approval_mode || "sequential";
      const history = Array.isArray(values.approval_history) ? values.approval_history : [];

      let canAct = true;
      let waitingMessage = null;
      const currentStepOrder = currentStepIdx + 1;

      if (steps.length > 0) {
        // Find which step(s) include the current user
        const myStepIndices = [];
        steps.forEach((step, idx) => {
          const uids = (step.userIds || []).map(Number);
          if (uids.includes(userIdNum)) {
            myStepIndices.push(idx);
          }
        });

        if (myStepIndices.length > 0) {
          if (approvalMode === "sequential") {
            const remainingMyStepIndices = myStepIndices.filter((idx) => {
              const s = steps[idx];
              const approvedBy = (s.approvedBy || []).map(Number);
              return idx >= currentStepIdx && s.status !== "approved" && !approvedBy.includes(userIdNum);
            });

            // Exclude request for this user once their approval step(s) are completed
            if (remainingMyStepIndices.length === 0) {
              return null;
            }

            const nextMyStepIdx = remainingMyStepIndices[0];

            if (nextMyStepIdx === currentStepIdx) {
              canAct = true;
            } else {
              // Current user is in a future step in the chain
              canAct = false;
              const currentStep = steps[currentStepIdx] || {};
              const currentStepUserIds = (currentStep.userIds || []).map(Number);
              const approvedInCurrent = new Set((currentStep.approvedBy || []).map(Number));
              const pendingCurrentUserIds = currentStepUserIds.filter(
                (id) => !approvedInCurrent.has(id)
              );
              const targetUserIds =
                pendingCurrentUserIds.length > 0 ? pendingCurrentUserIds : currentStepUserIds;

              let approverName =
                targetUserIds
                  .map((id) => userNameMap.get(id))
                  .filter(Boolean)
                  .join(", ") || currentStep.approverNamesText;
              if (!approverName) {
                approverName = currentStep.label || `Step ${currentStepOrder} Approver`;
              }

              const stepLabel = currentStep.label || `Step ${currentStepOrder}`;

              waitingMessage = waitingTemplate
                .replace(/{approver}/g, approverName)
                .replace(/{step}/g, stepLabel)
                .replace(/{stepNumber}/g, String(currentStepOrder));
            }
          } else {
            // Parallel mode: exclude once user has approved all their assigned steps
            const remainingMyStepIndices = myStepIndices.filter((idx) => {
              const s = steps[idx];
              const approvedBy = (s.approvedBy || []).map(Number);
              return s.status !== "approved" && !approvedBy.includes(userIdNum);
            });

            if (remainingMyStepIndices.length === 0) {
              return null;
            }

            canAct = true;
          }
        } else {
          // User matched via direct fallback assignment without a matching step entry
          const alreadyActed = history.some(
            (h) => Number(h.actorUserId) === userIdNum && h.action === "Approved"
          );
          if (alreadyActed) {
            return null;
          }
        }
      } else {
        const alreadyActed = history.some(
          (h) => Number(h.actorUserId) === userIdNum && h.action === "Approved"
        );
        if (alreadyActed) {
          return null;
        }
      }

      return {
        id: Number(r.id),
        tableId: Number(r.table_id),
        values,
        canAct,
        waitingMessage,
        applicant: {
          id: values.applicant,
          name: `${r.applicant_first_name || ""} ${r.applicant_last_name || ""}`.trim(),
          email: r.applicant_email,
        },
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      };
    })
    .filter(Boolean);

  const total = filteredItems.length;
  const items = filteredItems.slice(offset, offset + pageSize);

  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  };
}

// Rules and Settings Management
export async function getLeaveRules() {
  return findLeaveRules();
}

export async function saveLeaveRules(rules, actorUserId) {
  await withTransaction(async (conn) => {
    await repoSaveLeaveRules(conn, rules, actorUserId);
    await recordAudit({
      connection: conn,
      action: "leave.rules.update",
      entityType: "app_settings",
      entityId: "leave_rules",
      summary: { ruleCount: rules.length },
      actorUserId,
    });
  });
  return rules;
}

export async function getLeaveSettings() {
  return findLeaveSettings();
}

export async function saveLeaveSettings(settings, actorUserId) {
  const existing = await findLeaveSettings();
  const merged = {
    ...existing,
    ...settings,
  };
  await withTransaction(async (conn) => {
    await repoSaveLeaveSettings(conn, merged, actorUserId);
    await recordAudit({
      connection: conn,
      action: "leave.settings.update",
      entityType: "app_settings",
      entityId: "leave_settings",
      summary: { ...merged },
      actorUserId,
    });
  });
  return merged;
}

export async function getHolidays() {
  return repoFindHolidays();
}

export async function saveHolidays(holidays, actorUserId) {
  await withTransaction(async (conn) => {
    await repoSaveHolidays(conn, holidays, actorUserId);
    await recordAudit({
      connection: conn,
      action: "leave.holidays.update",
      entityType: "app_settings",
      entityId: "leave_holidays",
      summary: { count: holidays.length },
      actorUserId,
    });
  });
  return holidays;
}

/**
 * Builds a complete monthly leave calendar & breakdown report for either a single user
 * or all active employees (when caller has team/admin view permissions).
 */
export async function getMonthlyCalendarReport({
  year = new Date().getFullYear(),
  month = new Date().getMonth() + 1,
  userId = null,
  canViewAll = false,
  actorUserId = null,
} = {}) {
  const targetYear = Math.max(2020, Math.min(2100, Number(year) || new Date().getFullYear()));
  const targetMonth = Math.max(1, Math.min(12, Number(month) || new Date().getMonth() + 1));
  const monthStr = String(targetMonth).padStart(2, "0");
  const monthKey = `${targetYear}-${monthStr}`;
  const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
  const monthStartStr = `${monthKey}-01`;
  const monthEndStr = `${monthKey}-${String(daysInMonth).padStart(2, "0")}`;

  const effectiveUserId = canViewAll
    ? userId !== null && userId !== undefined && Number(userId) > 0
      ? Number(userId)
      : null
    : Number(actorUserId);

  const [tableId, holidays, catalog, lwpData, activeUsers] = await Promise.all([
    getLeaveRequestsTableId(),
    repoFindHolidays(),
    getLeaveTypesCatalog(),
    listLwpRecords({
      year: targetYear,
      userId: effectiveUserId,
    }),
    canViewAll ? loadActiveUsersWithProfiles() : Promise.resolve([]),
  ]);

  const userDirectory = new Map();
  for (const u of activeUsers) {
    userDirectory.set(Number(u.id), {
      id: Number(u.id),
      fullName: u.fullName || u.email || `User #${u.id}`,
      email: u.email || "",
    });
  }
  if (effectiveUserId && !userDirectory.has(effectiveUserId)) {
    const nameMap = await loadUserDisplayNameMap([effectiveUserId]);
    userDirectory.set(effectiveUserId, {
      id: effectiveUserId,
      fullName: nameMap.get(effectiveUserId) || `User #${effectiveUserId}`,
      email: "",
    });
  }

  const catalogByType = new Map(
    catalog.map((lt) => [String(lt.leaveType || "").trim().toLowerCase(), lt])
  );

  const lwpRecordByReqId = new Map(
    (lwpData.items || []).map((rec) => [Number(rec.leaveRequestId), rec])
  );

  const monthConditions = [
    `r.table_id = ?`,
    `r.status = 'active'`,
    `JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.status')) IN ('Approved', 'Pending Approval')`,
    `JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date')) <= ?`,
    `COALESCE(NULLIF(NULLIF(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.end_date')), 'null'), ''), JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date'))) >= ?`,
  ];
  const monthParams = [tableId, monthEndStr, monthStartStr];

  if (effectiveUserId) {
    monthConditions.push(
      `CAST(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) AS UNSIGNED) = ?`
    );
    monthParams.push(effectiveUserId);
  }

  const [reqRows] = await db.execute(
    `
      SELECT
        r.id,
        r.data,
        r.created_at,
        u.first_name,
        u.last_name,
        u.email
      FROM table_records r
      LEFT JOIN users u ON u.id = CAST(JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.applicant')) AS UNSIGNED)
      WHERE ${monthConditions.join(" AND ")}
      ORDER BY JSON_UNQUOTE(JSON_EXTRACT(r.data, '$.start_date')) ASC, r.id ASC
    `,
    monthParams
  );

  const holidayMap = new Map();
  const monthHolidays = [];
  for (const h of holidays || []) {
    const hDate = typeof h === "string" ? h : h?.date;
    if (!hDate) continue;
    const hName = typeof h === "string" ? "Holiday" : h?.name || h?.title || "Holiday";
    holidayMap.set(hDate, hName);
    if (String(hDate).startsWith(monthKey)) {
      monthHolidays.push({ date: hDate, name: hName });
    }
  }
  monthHolidays.sort((a, b) => a.date.localeCompare(b.date));

  const offDaySet = new Set(DEFAULT_CALCULATION_CONFIG.weeklyOffDays || [0]);
  const dayEventsMap = new Map();
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateKey = `${monthKey}-${String(d).padStart(2, "0")}`;
    dayEventsMap.set(dateKey, []);
  }

  const typeSummaryMap = new Map();
  const userSummaryMap = new Map();
  const monthRequests = [];

  let approvedRequests = 0;
  let pendingRequests = 0;
  let totalLeaveDaysInMonth = 0;
  let totalPaidDaysInMonth = 0;
  let totalLwpDaysInMonth = 0;
  let totalPendingDaysInMonth = 0;

  for (const row of reqRows) {
    const v = parseJsonColumn(row.data, {});
    const reqId = Number(row.id);
    const applicantId = Number(v.applicant);
    const status = String(v.status || "Pending Approval");
    const isApproved = status === "Approved";
    const leaveType = String(v.leave_type || "Leave").trim();
    const ltMeta = catalogByType.get(leaveType.toLowerCase());
    const leaveUnit = v.leave_unit || ltMeta?.leaveUnit || "days";
    const isUnpaidType = Boolean(v.is_unpaid_leave) || ltMeta?.payType === "unpaid";
    const payType = isUnpaidType ? "unpaid" : "paid";
    const lwpRec = lwpRecordByReqId.get(reqId);

    const userName =
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim() ||
      row.email ||
      userDirectory.get(applicantId)?.fullName ||
      `User #${applicantId}`;
    const userEmail = row.email || userDirectory.get(applicantId)?.email || "";

    const startDate = String(v.start_date || "").slice(0, 10);
    const endDate = String(v.end_date || startDate).slice(0, 10);
    if (!startDate) continue;

    const isShortLeave =
      v.session === "short_leave" || String(leaveUnit).toLowerCase() === "hours";

    let calcBreakdown = [];
    let totalCalculatedDays = Number(v.days ?? 0) || 0;
    try {
      const calc = calculateLeaveDuration({
        startDate,
        endDate,
        session: v.session || (isShortLeave ? "short_leave" : "full_day"),
        leaveType,
        holidays,
      });
      calcBreakdown = calc.breakdown || [];
      if (!totalCalculatedDays) {
        totalCalculatedDays = calc.calculatedDays || 0;
      }
    } catch {
      calcBreakdown = [];
    }

    const allCountedDates = calcBreakdown
      .filter((b) => b.isCounted)
      .map((b) => b.date);
    if (allCountedDates.length === 0) {
      // Fallback single-day date if holiday/sunday edge case
      if (startDate.startsWith(monthKey)) {
        allCountedDates.push(startDate);
      }
    }

    const monthCountedDates = allCountedDates.filter((d) => String(d).startsWith(monthKey));
    const totalCountedCount = Math.max(1, allCountedDates.length);
    const monthRatio = monthCountedDates.length / totalCountedCount;

    const totalPaidDaysReq = isUnpaidType
      ? 0
      : v.paid_days !== undefined && v.paid_days !== null
        ? Number(v.paid_days) || 0
        : Math.max(0, roundAmount(totalCalculatedDays - (Number(v.lwp_days ?? 0) || 0)));
    const totalLwpDaysReq = lwpRec
      ? Number(lwpRec.lwpDays) || 0
      : isUnpaidType
        ? totalCalculatedDays
        : Number(v.lwp_days ?? 0) || 0;

    const totalPaidUnitsReq = isUnpaidType
      ? 0
      : v.paid_units !== undefined && v.paid_units !== null
        ? Number(v.paid_units) || 0
        : totalPaidDaysReq;
    const totalLwpUnitsReq = lwpRec
      ? Number(lwpRec.lwpUnits) || 0
      : isUnpaidType
        ? Number(v.lwp_units ?? totalCalculatedDays) || 0
        : Number(v.lwp_units ?? totalLwpDaysReq) || 0;

    const daysInThisMonth =
      isShortLeave || v.session === "first_half" || v.session === "second_half"
        ? String(startDate).startsWith(monthKey)
          ? totalCalculatedDays
          : 0
        : monthCountedDates.length === allCountedDates.length
          ? totalCalculatedDays
          : roundAmount(totalCalculatedDays * monthRatio);

    const unitsTotalReq = roundAmount(totalPaidUnitsReq + totalLwpUnitsReq) || daysInThisMonth;

    let paidUnitsInMonth = 0;
    if (!isUnpaidType) {
      if (v.monthly_paid_breakdown && v.monthly_paid_breakdown[monthKey] !== undefined) {
        paidUnitsInMonth = Number(v.monthly_paid_breakdown[monthKey]) || 0;
      } else {
        paidUnitsInMonth = roundAmount(totalPaidUnitsReq * monthRatio);
      }
    }

    const paidDaysInMonth = isUnpaidType
      ? 0
      : monthCountedDates.length === allCountedDates.length
        ? totalPaidDaysReq
        : roundAmount(totalPaidDaysReq * monthRatio);

    const lwpDaysInMonth =
      monthCountedDates.length === allCountedDates.length
        ? totalLwpDaysReq
        : roundAmount(totalLwpDaysReq * monthRatio);

    const lwpUnitsInMonth =
      monthCountedDates.length === allCountedDates.length
        ? totalLwpUnitsReq
        : roundAmount(totalLwpUnitsReq * monthRatio);

    const lwpSource =
      lwpRec?.lwpSource ||
      v.lwp_source ||
      (isUnpaidType ? "direct_lwp" : totalLwpUnitsReq > 0 ? "balance_exhausted" : null);

    if (isApproved) {
      approvedRequests += 1;
      totalLeaveDaysInMonth = roundAmount(totalLeaveDaysInMonth + daysInThisMonth);
      totalPaidDaysInMonth = roundAmount(totalPaidDaysInMonth + paidDaysInMonth);
      totalLwpDaysInMonth = roundAmount(totalLwpDaysInMonth + lwpDaysInMonth);
    } else {
      pendingRequests += 1;
      totalPendingDaysInMonth = roundAmount(totalPendingDaysInMonth + daysInThisMonth);
    }

    // Tag each counted calendar date with Paid vs LWP role
    const paidDayQuotaCount =
      totalPaidDaysReq <= 0
        ? 0
        : totalLwpDaysReq <= 0
          ? allCountedDates.length
          : Math.min(allCountedDates.length, Math.round(totalPaidDaysReq));

    allCountedDates.forEach((dateKey, idx) => {
      if (!dayEventsMap.has(dateKey)) return;
      let dayPayRole = "paid";
      if (isUnpaidType || totalLwpDaysReq > 0) {
        if (totalPaidDaysReq <= 0) {
          dayPayRole = "lwp";
        } else if (idx >= paidDayQuotaCount) {
          dayPayRole = "lwp";
        } else if (totalPaidDaysReq % 1 !== 0 && idx === paidDayQuotaCount - 1) {
          dayPayRole = "mixed";
        }
      }

      dayEventsMap.get(dateKey).push({
        requestId: reqId,
        userId: applicantId,
        userName,
        userEmail,
        leaveType,
        payType,
        status,
        startDate,
        endDate,
        totalDays: totalCalculatedDays,
        leaveUnit,
        session: v.session || "full_day",
        isShortLeave,
        paidUnits: totalPaidUnitsReq,
        lwpUnits: totalLwpUnitsReq,
        paidDays: totalPaidDaysReq,
        lwpDays: totalLwpDaysReq,
        lwpSource,
        dayPayRole,
        reason: v.reason || "",
        approverRemarks: v.approver_remarks || "",
      });
    });

    // Aggregate by Leave Type for this month
    const typeKey = leaveType.toLowerCase();
    if (!typeSummaryMap.has(typeKey)) {
      typeSummaryMap.set(typeKey, {
        leaveType,
        payType,
        leaveUnit,
        approvedUnits: 0,
        paidUnits: 0,
        lwpUnits: 0,
        pendingUnits: 0,
        daysInMonth: 0,
        requestCount: 0,
      });
    }
    const ts = typeSummaryMap.get(typeKey);
    ts.requestCount += 1;
    if (isApproved) {
      const monthUnits = roundAmount(paidUnitsInMonth + lwpUnitsInMonth) || roundAmount(unitsTotalReq * monthRatio);
      ts.approvedUnits = roundAmount(ts.approvedUnits + monthUnits);
      ts.paidUnits = roundAmount(ts.paidUnits + paidUnitsInMonth);
      ts.lwpUnits = roundAmount(ts.lwpUnits + lwpUnitsInMonth);
      ts.daysInMonth = roundAmount(ts.daysInMonth + daysInThisMonth);
    } else {
      const pendingUnitsMonth = roundAmount(unitsTotalReq * monthRatio) || daysInThisMonth;
      ts.pendingUnits = roundAmount(ts.pendingUnits + pendingUnitsMonth);
    }

    // Aggregate by User for this month
    if (!userSummaryMap.has(applicantId)) {
      userSummaryMap.set(applicantId, {
        userId: applicantId,
        userName,
        userEmail,
        totalLeaveDays: 0,
        paidDays: 0,
        lwpDays: 0,
        pendingDays: 0,
        requestCount: 0,
        _typeMap: new Map(),
      });
    }
    const us = userSummaryMap.get(applicantId);
    us.requestCount += 1;
    if (isApproved) {
      us.totalLeaveDays = roundAmount(us.totalLeaveDays + daysInThisMonth);
      us.paidDays = roundAmount(us.paidDays + paidDaysInMonth);
      us.lwpDays = roundAmount(us.lwpDays + lwpDaysInMonth);
    } else {
      us.pendingDays = roundAmount(us.pendingDays + daysInThisMonth);
    }
    if (!us._typeMap.has(typeKey)) {
      us._typeMap.set(typeKey, {
        leaveType,
        payType,
        leaveUnit,
        units: 0,
        paidUnits: 0,
        lwpUnits: 0,
        pendingUnits: 0,
      });
    }
    const uts = us._typeMap.get(typeKey);
    if (isApproved) {
      const monthUnits = roundAmount(paidUnitsInMonth + lwpUnitsInMonth) || roundAmount(unitsTotalReq * monthRatio);
      uts.units = roundAmount(uts.units + monthUnits);
      uts.paidUnits = roundAmount(uts.paidUnits + paidUnitsInMonth);
      uts.lwpUnits = roundAmount(uts.lwpUnits + lwpUnitsInMonth);
    } else {
      uts.pendingUnits = roundAmount(uts.pendingUnits + (roundAmount(unitsTotalReq * monthRatio) || daysInThisMonth));
    }

    monthRequests.push({
      id: reqId,
      userId: applicantId,
      userName,
      userEmail,
      leaveType,
      payType,
      leaveUnit,
      session: v.session || "full_day",
      isShortLeave,
      status,
      startDate,
      endDate,
      totalDays: totalCalculatedDays,
      daysInMonth: daysInThisMonth,
      paidUnits: totalPaidUnitsReq,
      lwpUnits: totalLwpUnitsReq,
      paidDaysInMonth,
      lwpDaysInMonth,
      lwpSource,
      reason: v.reason || "",
      approverRemarks: v.approver_remarks || "",
      createdAt: row.created_at,
    });
  }

  const calendarDays = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateKey = `${monthKey}-${String(d).padStart(2, "0")}`;
    const dt = new Date(targetYear, targetMonth - 1, d);
    const dayOfWeek = dt.getDay();
    const isWeeklyOff = offDaySet.has(dayOfWeek);
    const holidayName = holidayMap.get(dateKey) || null;
    calendarDays.push({
      day: d,
      date: dateKey,
      dayOfWeek,
      isWeeklyOff,
      isHoliday: Boolean(holidayName),
      holidayName,
      events: dayEventsMap.get(dateKey) || [],
    });
  }

  const byUser = [...userSummaryMap.values()]
    .map((u) => {
      const leaveTypesBreakdown = [...u._typeMap.values()];
      return {
        userId: u.userId,
        userName: u.userName,
        userEmail: u.userEmail,
        totalLeaveDays: u.totalLeaveDays,
        paidDays: u.paidDays,
        lwpDays: u.lwpDays,
        pendingDays: u.pendingDays,
        requestCount: u.requestCount,
        leaveTypesBreakdown,
      };
    })
    .sort((a, b) => a.userName.localeCompare(b.userName));

  return {
    year: targetYear,
    month: targetMonth,
    monthKey,
    daysInMonth,
    monthStartStr,
    monthEndStr,
    canViewAll: Boolean(canViewAll),
    selectedUserId: effectiveUserId,
    users: canViewAll ? [...userDirectory.values()] : [],
    holidays: monthHolidays,
    summary: {
      totalRequests: monthRequests.length,
      approvedRequests,
      pendingRequests,
      totalLeaveDaysInMonth,
      paidDaysInMonth: totalPaidDaysInMonth,
      lwpDaysInMonth: totalLwpDaysInMonth,
      pendingDaysInMonth: totalPendingDaysInMonth,
      uniqueUsersOnLeave: byUser.length,
    },
    byLeaveType: [...typeSummaryMap.values()],
    byUser,
    calendarDays,
    requests: monthRequests,
  };
}

