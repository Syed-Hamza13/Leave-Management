import { db } from "../../config/database.js";
import { parseJsonColumn } from "../../lib/jsonColumn.js";
import { findSectionConfigRow } from "../sections/sectionConfig.repository.js";
import { findTableByKey } from "../tables/table.repository.js";
import {
  computeClosingBalance,
  computeUnitDeduction,
  findEligibilityRuleForType,
  findUsagePolicyForType,
  getEligibilityRules,
  getLeaveTypesCatalog,
  getUsagePolicies,
  isApplicantEligibleForLeaveType,
  resolveEffectiveUsagePolicy,
  resolveMonthlyCapForMonth,
  roundAmount,
} from "./leave.allocation.service.js";

const MONTH_LABELS = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function formatUnitLabel(unit) {
  const s = String(unit || "days").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Days";
}

function getMonthLabelFromYm(ym) {
  const m = Number(String(ym || "").slice(5, 7));
  return MONTH_LABELS[m] || ym;
}

function resolveTargetYear(startDate) {
  const y = Number(String(startDate || "").slice(0, 4));
  return Number.isFinite(y) && y > 2000 ? y : new Date().getFullYear();
}

/**
 * Splits totalUnits across YYYY-MM buckets using counted breakdown dates or date span fallback.
 */
function buildRequestMonthBuckets({ startDate, endDate, breakdown, totalUnits, leaveUnit }) {
  const fallbackYm = String(startDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
  const map = new Map();

  if (totalUnits <= 0) return map;

  if (String(leaveUnit || "").toLowerCase() === "hours" || !Array.isArray(breakdown) || breakdown.length === 0) {
    // Legacy or simple date range span across months if different months
    const startYm = String(startDate || "").slice(0, 7);
    const endYm = String(endDate || startDate || "").slice(0, 7);
    if (!startYm || !endYm || startYm === endYm || String(leaveUnit || "").toLowerCase() === "hours") {
      map.set(fallbackYm, roundAmount(totalUnits));
      return map;
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
      map.set(fallbackYm, roundAmount(totalUnits));
      return map;
    }

    const counts = new Map();
    let totalCount = 0;
    const cursor = new Date(start);
    while (cursor <= end) {
      const ym = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      counts.set(ym, (counts.get(ym) || 0) + 1);
      totalCount += 1;
      cursor.setDate(cursor.getDate() + 1);
    }

    let allocated = 0;
    const entries = [...counts.entries()];
    entries.forEach(([ym, cnt], idx) => {
      const share =
        idx === entries.length - 1
          ? roundAmount(totalUnits - allocated)
          : roundAmount((totalUnits * cnt) / totalCount);
      allocated = roundAmount(allocated + share);
      map.set(ym, share);
    });
    return map;
  }

  const counted = breakdown.filter((d) => d.isCounted);
  if (counted.length === 0) {
    map.set(fallbackYm, roundAmount(totalUnits));
    return map;
  }

  const countsByYm = new Map();
  for (const d of counted) {
    const ym = String(d.date || "").slice(0, 7) || fallbackYm;
    countsByYm.set(ym, (countsByYm.get(ym) || 0) + 1);
  }

  const entries = [...countsByYm.entries()];
  const totalCounted = counted.length;
  let allocated = 0;

  entries.forEach(([ym, cnt], idx) => {
    const share =
      idx === entries.length - 1
        ? roundAmount(totalUnits - allocated)
        : roundAmount((totalUnits * cnt) / totalCounted);
    allocated = roundAmount(allocated + share);
    map.set(ym, share);
  });

  return map;
}

/**
 * Loads paid units already applied (Pending Approval / Approved) by user & leave type per month.
 */
async function loadActiveUsageByMonth({ userId, leaveType, leaveUnit, year }) {
  const usedByMonth = new Map();
  let pendingPaidInYear = 0;

  const requestsTable = await findTableByKey("leave_requests");
  if (!requestsTable || requestsTable.status !== "active") {
    return { usedByMonth, pendingPaidInYear };
  }

  const [rows] = await db.execute(
    `
      SELECT data
      FROM table_records
      WHERE table_id = ?
        AND status = 'active'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(data, '$.applicant')) AS UNSIGNED) = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')) IN ('Approved', 'Pending Approval')
        AND LOWER(JSON_UNQUOTE(JSON_EXTRACT(data, '$.leave_type'))) = LOWER(?)
    `,
    [Number(requestsTable.id), Number(userId), leaveType]
  );

  const yearPrefix = `${year}-`;

  for (const row of rows) {
    const val = parseJsonColumn(row.data, {});
    const isPending = val.status === "Pending Approval";

    if (val.monthly_paid_breakdown && typeof val.monthly_paid_breakdown === "object") {
      for (const [ym, rawUnits] of Object.entries(val.monthly_paid_breakdown)) {
        if (!String(ym).startsWith(yearPrefix)) continue;
        const u = Number(rawUnits) || 0;
        if (u <= 0) continue;
        usedByMonth.set(ym, roundAmount((usedByMonth.get(ym) || 0) + u));
        if (isPending) pendingPaidInYear = roundAmount(pendingPaidInYear + u);
      }
      continue;
    }

    if (!String(val.start_date || "").startsWith(yearPrefix)) continue;

    const paidUnits =
      val.paid_units !== undefined && val.paid_units !== null
        ? Number(val.paid_units) || 0
        : computeUnitDeduction({
            leaveUnit,
            days: Number(val.days ?? 0),
            session: val.session || "full_day",
          });

    if (paidUnits <= 0) continue;

    const buckets = buildRequestMonthBuckets({
      startDate: val.start_date,
      endDate: val.end_date,
      breakdown: null,
      totalUnits: paidUnits,
      leaveUnit,
    });

    for (const [ym, u] of buckets.entries()) {
      if (!ym.startsWith(yearPrefix)) continue;
      usedByMonth.set(ym, roundAmount((usedByMonth.get(ym) || 0) + u));
      if (isPending) pendingPaidInYear = roundAmount(pendingPaidInYear + u);
    }
  }

  return { usedByMonth, pendingPaidInYear };
}

/**
 * Resolves the active Leave Balance & Types catalog table ID.
 */
export async function getLeaveBalanceTableId() {
  const sectionRow = await findSectionConfigRow("leave-balance");
  if (sectionRow && sectionRow.setting_value) {
    const parsed = parseJsonColumn(sectionRow.setting_value, null);
    if (parsed && parsed.tableId) {
      return Number(parsed.tableId);
    }
  }

  const table =
    (await findTableByKey("leave_balances")) ||
    (await findTableByKey("leave_balance"));

  return table && table.status === "active" ? Number(table.id) : null;
}

/**
 * Checks eligibility, monthly usage limits, LWP conversion, and remaining balance for a leave request.
 */
export async function checkLeaveBalance({
  userId,
  leaveType,
  days,
  session = "full_day",
  applicant = null,
  startDate = null,
  endDate = null,
  breakdown = null,
}) {
  const currentYear = resolveTargetYear(startDate);
  const normalizedType = String(leaveType || "").trim();

  const [catalog, rules, usagePolicies, allocResult] = await Promise.all([
    getLeaveTypesCatalog(),
    getEligibilityRules(),
    getUsagePolicies(),
    db.execute(
      `
        SELECT *
        FROM user_leave_balances
        WHERE user_id = ?
          AND LOWER(leave_type) = LOWER(?)
          AND year = ?
        LIMIT 1
      `,
      [userId, normalizedType, currentYear]
    ),
  ]);

  const lt = catalog.find(
    (item) => item.leaveType.toLowerCase() === normalizedType.toLowerCase()
  );
  const alloc = allocResult[0]?.[0] || null;
  const rule = lt
    ? findEligibilityRuleForType(rules, lt)
    : findEligibilityRuleForType(rules, normalizedType);
  const rawUsagePolicy = findUsagePolicyForType(usagePolicies, lt || normalizedType);
  const usagePolicy = resolveEffectiveUsagePolicy(rawUsagePolicy, currentYear);

  let effectiveEligible = true;
  if (alloc && alloc.is_overridden) {
    effectiveEligible = Boolean(alloc.is_eligible);
  } else if (rule && applicant) {
    effectiveEligible =
      isApplicantEligibleForLeaveType(rule, applicant) &&
      (alloc ? Boolean(alloc.is_eligible) : true);
  } else if (alloc) {
    effectiveEligible = Boolean(alloc.is_eligible);
  }

  if (!effectiveEligible) {
    return {
      hasBalance: false,
      isEligible: false,
      availableDays: 0,
      balanceRecord: alloc,
      message: `You are not eligible to apply for ${normalizedType}.`,
    };
  }

  const leaveUnit = alloc?.leave_unit || lt?.leaveUnit || "days";
  const deductionAmount = computeUnitDeduction({ leaveUnit, days, session });
  const unitLabel = formatUnitLabel(leaveUnit);
  const isUnpaidLeave = lt?.payType === "unpaid" || usagePolicy?.payType === "unpaid";

  if (isUnpaidLeave) {
    const unpaidDays = Number(days) || 0;
    return {
      hasBalance: true,
      isEligible: true,
      isUnlimited: true,
      isUnpaidLeave: true,
      lwpSource: "direct_lwp",
      availableDays: null,
      deductionAmount,
      paidUnits: 0,
      lwpUnits: deductionAmount,
      paidDays: 0,
      lwpDays: unpaidDays,
      hasLwpOverflow: true,
      monthlyBreakdown: {},
      leaveUnit,
      usagePolicy,
      balanceRecord: alloc,
      message: `Unpaid Leave (LWP): ${deductionAmount} ${unitLabel} will be recorded under Leave Without Pay (salary deduction applies).`,
    };
  }

  const isUnlimited = alloc
    ? Number(alloc.allocated_quota ?? 0) < 0
    : lt
      ? Number(lt.balance) < 0
      : true;

  if (isUnlimited) {
    return {
      hasBalance: true,
      isEligible: true,
      isUnlimited: true,
      isUnpaidLeave: false,
      lwpSource: null,
      availableDays: null,
      deductionAmount,
      paidUnits: deductionAmount,
      lwpUnits: 0,
      paidDays: Number(days) || 0,
      lwpDays: 0,
      hasLwpOverflow: false,
      monthlyBreakdown: Object.fromEntries(
        buildRequestMonthBuckets({
          startDate,
          endDate,
          breakdown,
          totalUnits: deductionAmount,
          leaveUnit,
        })
      ),
      leaveUnit,
      usagePolicy,
      balanceRecord: alloc,
      message: "Unlimited balance.",
    };
  }

  const { usedByMonth, pendingPaidInYear } = await loadActiveUsageByMonth({
    userId,
    leaveType: lt?.leaveType || normalizedType,
    leaveUnit,
    year: currentYear,
  });

  const reqByMonth = buildRequestMonthBuckets({
    startDate,
    endDate,
    breakdown,
    totalUnits: deductionAmount,
    leaveUnit,
  });

  const quotaResetMode = usagePolicy.quotaResetMode || "annual_pool";
  const baseClosing = alloc
    ? Number(alloc.closing_balance ?? 0)
    : lt
      ? Number(lt.balance ?? 0)
      : 0;

  let annualPoolRemaining =
    quotaResetMode === "monthly_allowance"
      ? Infinity
      : Math.max(0, roundAmount(baseClosing - pendingPaidInYear));

  const monthlyBreakdown = {};
  let paidUnits = 0;
  let exceededMonthlyLimit = false;
  let firstLimitMonth = null;
  let firstLimitCap = null;
  let firstLimitAlreadyUsed = 0;

  for (const [ym, reqUnits] of [...reqByMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const monthNum = Number(ym.slice(5, 7)) || 1;
    let monthCap = resolveMonthlyCapForMonth(lt, usagePolicy, monthNum);
    if (quotaResetMode === "monthly_allowance" && monthCap === null) {
      monthCap = Number(alloc?.allocated_quota ?? lt?.balance ?? 0);
    }

    const alreadyUsed = usedByMonth.get(ym) || 0;
    const monthRemaining =
      monthCap === null ? Infinity : Math.max(0, roundAmount(monthCap - alreadyUsed));

    if (reqUnits > monthRemaining && firstLimitMonth === null) {
      exceededMonthlyLimit = true;
      firstLimitMonth = ym;
      firstLimitCap = monthCap;
      firstLimitAlreadyUsed = alreadyUsed;
    }

    const allowedForMonth = roundAmount(
      Math.max(0, Math.min(reqUnits, monthRemaining, annualPoolRemaining))
    );

    if (allowedForMonth > 0) {
      monthlyBreakdown[ym] = allowedForMonth;
      paidUnits = roundAmount(paidUnits + allowedForMonth);
      if (annualPoolRemaining !== Infinity) {
        annualPoolRemaining = Math.max(0, roundAmount(annualPoolRemaining - allowedForMonth));
      }
    }
  }

  const lwpUnits = Math.max(0, roundAmount(deductionAmount - paidUnits));
  const numericDays = Number(days) || 0;
  const paidDays =
    deductionAmount > 0 ? roundAmount((numericDays * paidUnits) / deductionAmount) : 0;
  const lwpDays = roundAmount(Math.max(0, numericDays - paidDays));

  const convertToLwp = usagePolicy.overflowPolicy === "convert_to_lwp";

  // Display available figure
  let displayAvailable = baseClosing;
  if (quotaResetMode === "monthly_allowance") {
    const firstYm = [...reqByMonth.keys()][0] || String(startDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
    const firstM = Number(firstYm.slice(5, 7)) || 1;
    const cap = resolveMonthlyCapForMonth(lt, usagePolicy, firstM) ?? Number(alloc?.allocated_quota ?? lt?.balance ?? 0);
    displayAvailable = Math.max(0, roundAmount(cap - (usedByMonth.get(firstYm) || 0)));
  }

  if (lwpUnits <= 0) {
    const policyHint =
      usagePolicy.usageCapMode !== "full_balance" && firstLimitCap === null
        ? ` (Monthly limit active)`
        : !alloc && lt && quotaResetMode !== "monthly_allowance"
          ? " (Default policy quota; not individually initialized yet)"
          : "";
    const availableLabel =
      quotaResetMode === "monthly_allowance"
        ? `Available this month: ${displayAvailable} ${unitLabel}`
        : `Available balance: ${displayAvailable} ${unitLabel}`;

    return {
      hasBalance: true,
      isEligible: true,
      availableDays: displayAvailable,
      deductionAmount,
      paidUnits,
      lwpUnits: 0,
      paidDays,
      lwpDays: 0,
      hasLwpOverflow: false,
      monthlyBreakdown,
      leaveUnit,
      usagePolicy,
      balanceRecord: alloc,
      message: `${availableLabel} (This request uses ${deductionAmount} ${unitLabel})${policyHint}.`,
    };
  }

  // Exceeded either monthly limit or annual remaining balance
  const limitContext = exceededMonthlyLimit
    ? `Monthly limit for ${getMonthLabelFromYm(firstLimitMonth)} is ${firstLimitCap} ${unitLabel} (${firstLimitAlreadyUsed} ${unitLabel} already used/pending)`
    : quotaResetMode === "monthly_allowance"
      ? `Monthly allowance available is ${displayAvailable} ${unitLabel}`
      : `Available balance is ${Math.max(0, roundAmount(baseClosing - pendingPaidInYear))} ${unitLabel}`;

  if (convertToLwp) {
    const lwpSource = exceededMonthlyLimit ? "monthly_limit_overflow" : "balance_exhausted";
    return {
      hasBalance: true,
      isEligible: true,
      isUnpaidLeave: false,
      lwpSource,
      availableDays: displayAvailable,
      deductionAmount,
      paidUnits,
      lwpUnits,
      paidDays,
      lwpDays,
      hasLwpOverflow: true,
      exceededMonthlyLimit,
      monthlyBreakdown,
      leaveUnit,
      usagePolicy,
      balanceRecord: alloc,
      message: `${limitContext}. ${paidUnits} ${unitLabel} covered by ${lt?.leaveType || normalizedType}; extra ${lwpUnits} ${unitLabel} will go to Leave Without Pay (LWP).`,
    };
  }

  return {
    hasBalance: false,
    isEligible: true,
    availableDays: displayAvailable,
    deductionAmount,
    paidUnits,
    lwpUnits,
    paidDays,
    lwpDays,
    hasLwpOverflow: false,
    exceededMonthlyLimit,
    monthlyBreakdown,
    leaveUnit,
    usagePolicy,
    balanceRecord: alloc,
    message: `Request exceeds allowed limit: ${limitContext}. Requested ${deductionAmount} ${unitLabel}, max covered is ${paidUnits} ${unitLabel}.`,
  };
}

/**
 * Deducts approved paid leave units from user_leave_balances within a transaction.
 */
export async function deductLeaveBalance(
  executor,
  {
    userId,
    leaveType,
    days,
    session = "full_day",
    deductionUnits = null,
    year = null,
    actorUserId = null,
  }
) {
  const currentYear = Number(year) || new Date().getFullYear();
  const normalizedType = String(leaveType || "").trim();

  const [rows] = await executor.execute(
    `
      SELECT *
      FROM user_leave_balances
      WHERE user_id = ?
        AND LOWER(leave_type) = LOWER(?)
        AND year = ?
      LIMIT 1
    `,
    [userId, normalizedType, currentYear]
  );

  if (rows.length > 0) {
    const row = rows[0];
    const deductionAmount =
      deductionUnits !== null && deductionUnits !== undefined
        ? roundAmount(Number(deductionUnits))
        : computeUnitDeduction({
            leaveUnit: row.leave_unit || "days",
            days,
            session,
          });
    if (deductionAmount <= 0) {
      return {
        availed: Number(row.availed ?? 0),
        closingBalance: Number(row.closing_balance ?? 0),
        leaveUnit: row.leave_unit,
      };
    }
    const nextAvailed = roundAmount(Number(row.availed ?? 0) + deductionAmount);
    const nextClosing = computeClosingBalance({
      allocatedQuota: Number(row.allocated_quota ?? 0),
      carryForward: Number(row.carry_forward ?? 0),
      availed: nextAvailed,
    });

    await executor.execute(
      `
        UPDATE user_leave_balances
        SET availed = ?, closing_balance = ?, updated_by = ?
        WHERE id = ?
      `,
      [nextAvailed, nextClosing, actorUserId, row.id]
    );

    return { availed: nextAvailed, closingBalance: nextClosing, leaveUnit: row.leave_unit };
  }

  const catalog = await getLeaveTypesCatalog();
  const lt = catalog.find(
    (item) => item.leaveType.toLowerCase() === normalizedType.toLowerCase()
  );

  if (!lt) return null;

  const deductionAmount =
    deductionUnits !== null && deductionUnits !== undefined
      ? roundAmount(Number(deductionUnits))
      : computeUnitDeduction({
          leaveUnit: lt.leaveUnit || "days",
          days,
          session,
        });

  if (deductionAmount <= 0) {
    return {
      availed: 0,
      closingBalance: Number(lt.balance ?? 0),
      leaveUnit: lt.leaveUnit,
    };
  }

  const closing = computeClosingBalance({
    allocatedQuota: lt.balance,
    carryForward: 0,
    availed: deductionAmount,
  });

  await executor.execute(
    `
      INSERT INTO user_leave_balances (
        user_id, leave_type_record_id, leave_type, year, leave_unit,
        allocated_quota, carry_forward, availed,
        closing_balance, is_eligible, is_overridden,
        source_mode, created_by, updated_by
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 1, 0, 'full', ?, ?)
    `,
    [
      userId,
      lt.recordId,
      lt.leaveType,
      currentYear,
      lt.leaveUnit,
      lt.balance,
      deductionAmount,
      closing,
      actorUserId,
      actorUserId,
    ]
  );

  return { availed: deductionAmount, closingBalance: closing, leaveUnit: lt.leaveUnit };
}

/**
 * Records an approved LWP occurrence in `leave_lwp_records` and refreshes `user_leave_balances.lwp_taken`.
 */
export async function recordLwpEntry(
  executor,
  {
    userId,
    leaveRequestId,
    leaveType,
    startDate,
    endDate = null,
    leaveUnit = "days",
    lwpDays = 0,
    lwpUnits = 0,
    lwpSource = "balance_exhausted",
    reason = null,
    notes = null,
    approvedBy = null,
    approvedAt = new Date(),
    actorUserId = null,
  }
) {
  const numericUnits = roundAmount(Number(lwpUnits) || 0);
  const numericDays = roundAmount(Number(lwpDays) || 0);
  if (numericUnits <= 0 && numericDays <= 0) {
    return null;
  }

  const resolvedStart = String(startDate || "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  const resolvedEnd = String(endDate || resolvedStart).slice(0, 10);
  const targetYear = resolveTargetYear(resolvedStart);
  const normalizedType = String(leaveType || "Leave Without Pay").trim();

  const [ltRows] = await executor.execute(
    `SELECT id, leave_type, leave_unit, pay_type FROM leave_types WHERE LOWER(leave_type) = LOWER(?) AND status = 'active' LIMIT 1`,
    [normalizedType]
  );
  const lt = ltRows[0] || null;
  const resolvedLeaveType = lt?.leave_type || normalizedType;
  const resolvedLeaveTypeId = lt?.id ? Number(lt.id) : null;
  const resolvedUnit = leaveUnit || lt?.leave_unit || "days";
  const resolvedSource =
    lwpSource === "direct_lwp" || lwpSource === "monthly_limit_overflow" || lwpSource === "balance_exhausted"
      ? lwpSource
      : lt?.pay_type === "unpaid"
        ? "direct_lwp"
        : "balance_exhausted";

  const formattedApprovedAt = approvedAt
    ? new Date(approvedAt).toISOString().slice(0, 19).replace("T", " ")
    : null;

  await executor.execute(
    `
      INSERT INTO leave_lwp_records (
        user_id, leave_request_id, leave_type_record_id, leave_type, year,
        start_date, end_date, leave_unit, lwp_days, lwp_units, lwp_source,
        reason, notes, approved_by, approved_at, created_by
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        leave_type_record_id = VALUES(leave_type_record_id),
        leave_type = VALUES(leave_type),
        year = VALUES(year),
        start_date = VALUES(start_date),
        end_date = VALUES(end_date),
        leave_unit = VALUES(leave_unit),
        lwp_days = VALUES(lwp_days),
        lwp_units = VALUES(lwp_units),
        lwp_source = VALUES(lwp_source),
        reason = VALUES(reason),
        notes = VALUES(notes),
        approved_by = VALUES(approved_by),
        approved_at = VALUES(approved_at)
    `,
    [
      Number(userId),
      Number(leaveRequestId),
      resolvedLeaveTypeId,
      resolvedLeaveType,
      targetYear,
      resolvedStart,
      resolvedEnd,
      resolvedUnit,
      numericDays,
      numericUnits > 0 ? numericUnits : numericDays,
      resolvedSource,
      reason ? String(reason).slice(0, 1000) : null,
      notes ? String(notes).slice(0, 500) : null,
      approvedBy ? Number(approvedBy) : null,
      formattedApprovedAt,
      actorUserId ? Number(actorUserId) : Number(userId),
    ]
  );

  // Sync aggregate lwp_taken onto user_leave_balances when a matching row exists
  const [aggRows] = await executor.execute(
    `
      SELECT COALESCE(SUM(lwp_units), 0) AS total_lwp
      FROM leave_lwp_records
      WHERE user_id = ? AND LOWER(leave_type) = LOWER(?) AND year = ?
    `,
    [Number(userId), resolvedLeaveType, targetYear]
  );
  const totalLwp = roundAmount(Number(aggRows[0]?.total_lwp ?? 0));

  await executor.execute(
    `
      UPDATE user_leave_balances
      SET lwp_taken = ?, updated_by = ?
      WHERE user_id = ? AND LOWER(leave_type) = LOWER(?) AND year = ?
    `,
    [totalLwp, actorUserId, Number(userId), resolvedLeaveType, targetYear]
  );

  return {
    leaveRequestId: Number(leaveRequestId),
    year: targetYear,
    lwpDays: numericDays,
    lwpUnits: numericUnits > 0 ? numericUnits : numericDays,
    lwpSource: resolvedSource,
    totalLwpForType: totalLwp,
  };
}
