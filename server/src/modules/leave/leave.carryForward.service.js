import { db } from "../../config/database.js";
import { badRequest } from "../../lib/appError.js";
import { withTransaction } from "../../lib/transactions.js";
import { recordAudit } from "../audit/audit.service.js";
import { dispatchNotifications } from "../notifications/notifications.service.js";
import { getGeneralSettings } from "../settings/settings.service.js";
import { findTableByKey } from "../tables/table.repository.js";
import {
  calculateInitialQuota,
  computeClosingBalance,
  findEligibilityRuleForType,
  findUsagePolicyForType,
  getEligibilityRules,
  getLeaveTypesCatalog,
  getUsagePolicies,
  isApplicantEligibleForLeaveType,
  loadActiveUsersWithProfiles,
  resolveEffectiveUsagePolicy,
  roundAmount,
} from "./leave.allocation.service.js";
import { getTodayDateKey } from "./leave.calculator.js";
import { findLeaveSettings } from "./leave.repository.js";

/**
 * Counts active Pending Approval leave requests overlapping fromYear so Super Admin
 * is warned before finalizing year-end carry forward.
 */
async function countPendingRequestsInYear(fromYear) {
  const requestsTable = await findTableByKey("leave_requests");
  if (!requestsTable || requestsTable.status !== "active") return 0;

  const yearPrefix = `${Number(fromYear)}-`;
  const [rows] = await db.execute(
    `
      SELECT COUNT(*) AS cnt
      FROM table_records
      WHERE table_id = ?
        AND status = 'active'
        AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')) = 'Pending Approval'
        AND (
          JSON_UNQUOTE(JSON_EXTRACT(data, '$.start_date')) LIKE ?
          OR JSON_UNQUOTE(JSON_EXTRACT(data, '$.end_date')) LIKE ?
        )
    `,
    [Number(requestsTable.id), `${yearPrefix}%`, `${yearPrefix}%`]
  );
  return Number(rows[0]?.cnt ?? 0);
}

/**
 * Returns status for a (fromYear -> toYear) carry-forward rollover.
 */
export async function getCarryForwardStatus({
  fromYear = new Date().getFullYear() - 1,
  toYear = new Date().getFullYear(),
} = {}) {
  const fromY = Number(fromYear);
  const toY = Number(toYear) || fromY + 1;

  const [runRows, prevCountRows, leaveSettings] = await Promise.all([
    db.execute(
      `SELECT * FROM leave_carry_forward_runs WHERE from_year = ? AND to_year = ? LIMIT 1`,
      [fromY, toY]
    ),
    db.execute(
      `SELECT COUNT(*) AS cnt FROM user_leave_balances WHERE year = ?`,
      [fromY]
    ),
    findLeaveSettings(),
  ]);

  const runRow = runRows[0]?.[0] || null;
  const hasPreviousYearBalances = Number(prevCountRows[0]?.[0]?.cnt ?? 0) > 0;

  return {
    fromYear: fromY,
    toYear: toY,
    isCompleted: Boolean(runRow && runRow.status === "completed"),
    hasPreviousYearBalances,
    executionMode: leaveSettings.carryForwardExecutionMode || "notify_admin_approval",
    reminderEnabled: leaveSettings.carryForwardReminderEnabled !== false,
    run: runRow
      ? {
          id: Number(runRow.id),
          fromYear: Number(runRow.from_year),
          toYear: Number(runRow.to_year),
          executionMode: runRow.execution_mode,
          status: runRow.status,
          totalEmployees: Number(runRow.total_employees ?? 0),
          totalEntries: Number(runRow.total_entries ?? 0),
          totalCarriedForward: Number(runRow.total_carried_forward ?? 0),
          totalDissolved: Number(runRow.total_dissolved ?? 0),
          notes: runRow.notes || "",
          executedBy: runRow.executed_by ? Number(runRow.executed_by) : null,
          executedAt: runRow.executed_at,
        }
      : null,
  };
}

/**
 * Computes a complete preview of Year-End Carry Forward from `fromYear` into `toYear`,
 * resolving any scheduled policy rules configured for `toYear` (effectiveFromYear <= toYear).
 */
export async function previewYearEndCarryForward({
  fromYear = new Date().getFullYear() - 1,
  toYear = null,
} = {}) {
  const fromY = Number(fromYear) || new Date().getFullYear() - 1;
  const toY = Number(toYear) || fromY + 1;

  if (toY !== fromY + 1) {
    throw badRequest("Target rollover year must immediately follow the source year (e.g. 2026 → 2027).");
  }

  const [
    catalog,
    rules,
    usagePolicies,
    users,
    leaveSettings,
    fromBalResult,
    toBalResult,
    runResult,
    entriesResult,
    pendingRequestsCount,
  ] = await Promise.all([
    getLeaveTypesCatalog(),
    getEligibilityRules(),
    getUsagePolicies(),
    loadActiveUsersWithProfiles(),
    findLeaveSettings(),
    db.execute(`SELECT * FROM user_leave_balances WHERE year = ?`, [fromY]),
    db.execute(`SELECT * FROM user_leave_balances WHERE year = ?`, [toY]),
    db.execute(
      `SELECT * FROM leave_carry_forward_runs WHERE from_year = ? AND to_year = ? LIMIT 1`,
      [fromY, toY]
    ),
    db.execute(
      `SELECT * FROM leave_carry_forward_entries WHERE from_year = ? AND to_year = ? ORDER BY user_id ASC, leave_type ASC`,
      [fromY, toY]
    ),
    countPendingRequestsInYear(fromY),
  ]);

  const fromByPair = new Map(
    (fromBalResult[0] || []).map((r) => [
      `${Number(r.user_id)}::${String(r.leave_type).trim().toLowerCase()}`,
      r,
    ])
  );
  const toByPair = new Map(
    (toBalResult[0] || []).map((r) => [
      `${Number(r.user_id)}::${String(r.leave_type).trim().toLowerCase()}`,
      r,
    ])
  );
  const recordedEntryByPair = new Map(
    (entriesResult[0] || []).map((r) => [
      `${Number(r.user_id)}::${String(r.leave_type).trim().toLowerCase()}`,
      r,
    ])
  );

  const items = [];
  const effectivePolicySummaries = [];
  const employeeIdSet = new Set();
  let totalPreviousRemaining = 0;
  let totalCarriedForward = 0;
  let totalDissolved = 0;

  for (const lt of catalog) {
    if (lt.payType === "unpaid") continue;
    const rawPolicy = findUsagePolicyForType(usagePolicies, lt);
    const effPolicy = resolveEffectiveUsagePolicy(rawPolicy, toY);
    const rule = findEligibilityRuleForType(rules, lt);

    const isSpecial = lt.leaveCategory === "special";
    const allowsCarryForward = Boolean(lt.carryForward);
    const maxCfLimit = allowsCarryForward ? effPolicy.maxCarryForward ?? null : 0;
    const maxAccumCap = effPolicy.maxAccumulationCap ?? null;

    effectivePolicySummaries.push({
      leaveType: lt.leaveType,
      leaveTypeRecordId: lt.recordId,
      leaveUnit: lt.leaveUnit,
      leaveCategory: lt.leaveCategory,
      allowsCarryForward,
      maxCarryForward: maxCfLimit,
      maxAccumulationCap: maxAccumCap,
      isScheduledRuleApplied: Boolean(effPolicy.isScheduledPolicyApplied),
      appliedFromYear: effPolicy.appliedFromYear || null,
    });

    for (const user of users) {
      const pairKey = `${user.id}::${lt.leaveType.toLowerCase()}`;
      const fromRow = fromByPair.get(pairKey) || null;
      const toRow = toByPair.get(pairKey) || null;
      const recordedEntry = recordedEntryByPair.get(pairKey) || null;

      if (isSpecial && !fromRow && !toRow) continue;

      const ruleEligible = isApplicantEligibleForLeaveType(rule, user);
      const isEligibleInToYear = toRow
        ? toRow.is_overridden
          ? Boolean(toRow.is_eligible)
          : Boolean(toRow.is_eligible) && ruleEligible
        : fromRow?.is_overridden
          ? Boolean(fromRow.is_eligible)
          : ruleEligible;

      if (!fromRow && !isEligibleInToYear) continue;

      const rawPrevRemaining = fromRow ? Number(fromRow.closing_balance ?? 0) : 0;
      const isUnlimitedFrom = fromRow && Number(fromRow.allocated_quota ?? 0) < 0;
      const previousRemaining = isUnlimitedFrom ? 0 : Math.max(0, roundAmount(rawPrevRemaining));

      const baseNewAllocated = toRow
        ? Number(toRow.allocated_quota ?? 0)
        : isEligibleInToYear
          ? calculateInitialQuota(lt, { mode: "full" })
          : 0;

      let carriedForward = 0;
      let dissolvedAmount = previousRemaining;

      if (allowsCarryForward && previousRemaining > 0 && isEligibleInToYear && baseNewAllocated >= 0) {
        let carry = previousRemaining;
        if (maxCfLimit !== null && maxCfLimit !== undefined) {
          carry = Math.min(carry, Math.max(0, Number(maxCfLimit)));
        }
        if (maxAccumCap !== null && maxAccumCap !== undefined) {
          const roomUnderCap = Math.max(0, roundAmount(Number(maxAccumCap) - baseNewAllocated));
          carry = Math.min(carry, roomUnderCap);
        }
        carriedForward = roundAmount(Math.max(0, carry));
        dissolvedAmount = roundAmount(Math.max(0, previousRemaining - carriedForward));
      }

      if (recordedEntry) {
        carriedForward = Number(recordedEntry.carried_forward ?? carriedForward);
        dissolvedAmount = Number(recordedEntry.dissolved_amount ?? dissolvedAmount);
      }

      const toAvailed = toRow ? Number(toRow.availed ?? 0) : 0;
      const newClosingBalance = computeClosingBalance({
        allocatedQuota: baseNewAllocated,
        carryForward: carriedForward,
        availed: toAvailed,
      });

      employeeIdSet.add(user.id);
      totalPreviousRemaining = roundAmount(totalPreviousRemaining + previousRemaining);
      totalCarriedForward = roundAmount(totalCarriedForward + carriedForward);
      totalDissolved = roundAmount(totalDissolved + dissolvedAmount);

      items.push({
        key: pairKey,
        userId: user.id,
        userName: user.fullName,
        userEmail: user.email,
        leaveTypeRecordId: lt.recordId,
        leaveType: lt.leaveType,
        leaveUnit: lt.leaveUnit || "days",
        isEligibleInToYear,
        allowsCarryForward,
        maxCarryForwardLimit: maxCfLimit,
        maxAccumulationCap: maxAccumCap,
        previousRemaining,
        carriedForward,
        dissolvedAmount,
        newAllocatedQuota: baseNewAllocated,
        toYearAvailed: toAvailed,
        newClosingBalance,
        hasExistingToRow: Boolean(toRow),
        wasAlreadyRecorded: Boolean(recordedEntry),
      });
    }
  }

  const runRow = runResult[0]?.[0] || null;

  return {
    fromYear: fromY,
    toYear: toY,
    executionMode: leaveSettings.carryForwardExecutionMode || "notify_admin_approval",
    pendingRequestsInFromYear: pendingRequestsCount,
    existingRun: runRow
      ? {
          id: Number(runRow.id),
          fromYear: Number(runRow.from_year),
          toYear: Number(runRow.to_year),
          executionMode: runRow.execution_mode,
          status: runRow.status,
          totalEmployees: Number(runRow.total_employees ?? 0),
          totalEntries: Number(runRow.total_entries ?? 0),
          totalCarriedForward: Number(runRow.total_carried_forward ?? 0),
          totalDissolved: Number(runRow.total_dissolved ?? 0),
          notes: runRow.notes || "",
          executedBy: runRow.executed_by ? Number(runRow.executed_by) : null,
          executedAt: runRow.executed_at,
        }
      : null,
    policySummary: effectivePolicySummaries,
    summary: {
      totalEmployees: employeeIdSet.size,
      totalEntries: items.length,
      totalPreviousRemaining,
      totalCarriedForward,
      totalDissolved,
    },
    items,
  };
}

/**
 * Executes Year-End Carry Forward from `fromYear` into `toYear`, initializing
 * missing target-year balance rows, applying carry-forward + optional overrides,
 * recording dissolved balances, and writing permanent run/entry audit rows.
 */
export async function executeYearEndCarryForward({
  fromYear,
  toYear,
  overrides = [],
  notes = "",
  actorUserId = null,
  executionMode = "notify_admin_approval",
}) {
  const fromY = Number(fromYear);
  const toY = Number(toYear) || fromY + 1;

  const preview = await previewYearEndCarryForward({ fromYear: fromY, toYear: toY });

  const overrideMap = new Map();
  for (const ov of overrides || []) {
    overrideMap.set(
      `${Number(ov.userId)}::${String(ov.leaveType || "").trim().toLowerCase()}`,
      Math.max(0, roundAmount(Number(ov.carriedForward) || 0))
    );
  }

  const finalItems = preview.items.map((item) => {
    const hasOverride = overrideMap.has(item.key);
    let carried = hasOverride ? overrideMap.get(item.key) : item.carriedForward;
    if (hasOverride && item.previousRemaining > 0) {
      carried = Math.min(carried, item.previousRemaining);
    }
    const dissolved = roundAmount(Math.max(0, item.previousRemaining - carried));
    const closing = computeClosingBalance({
      allocatedQuota: item.newAllocatedQuota,
      carryForward: carried,
      availed: item.toYearAvailed,
    });
    return {
      ...item,
      carriedForward: carried,
      dissolvedAmount: dissolved,
      newClosingBalance: closing,
      wasOverridden: hasOverride,
    };
  });

  const employeeSet = new Set(finalItems.map((i) => i.userId));
  const totalCarried = roundAmount(
    finalItems.reduce((sum, i) => sum + i.carriedForward, 0)
  );
  const totalDissolved = roundAmount(
    finalItems.reduce((sum, i) => sum + i.dissolvedAmount, 0)
  );

  await withTransaction(async (conn) => {
    await conn.execute(
      `
        INSERT INTO leave_carry_forward_runs (
          from_year, to_year, execution_mode, status,
          total_employees, total_entries, total_carried_forward, total_dissolved,
          notes, executed_by, executed_at
        )
        VALUES (?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON DUPLICATE KEY UPDATE
          execution_mode = VALUES(execution_mode),
          status = 'completed',
          total_employees = VALUES(total_employees),
          total_entries = VALUES(total_entries),
          total_carried_forward = VALUES(total_carried_forward),
          total_dissolved = VALUES(total_dissolved),
          notes = VALUES(notes),
          executed_by = VALUES(executed_by),
          executed_at = CURRENT_TIMESTAMP
      `,
      [
        fromY,
        toY,
        executionMode === "automatic" ? "automatic" : "notify_admin_approval",
        employeeSet.size,
        finalItems.length,
        totalCarried,
        totalDissolved,
        notes || null,
        actorUserId,
      ]
    );

    const [runRows] = await conn.execute(
      `SELECT id FROM leave_carry_forward_runs WHERE from_year = ? AND to_year = ? LIMIT 1`,
      [fromY, toY]
    );
    const runId = Number(runRows[0].id);

    for (const item of finalItems) {
      if (item.hasExistingToRow) {
        await conn.execute(
          `
            UPDATE user_leave_balances
            SET carry_forward = ?,
                closing_balance = ?,
                updated_by = ?
            WHERE user_id = ? AND LOWER(leave_type) = LOWER(?) AND year = ?
          `,
          [
            item.carriedForward,
            item.newClosingBalance,
            actorUserId,
            item.userId,
            item.leaveType,
            toY,
          ]
        );
      } else if (item.isEligibleInToYear) {
        await conn.execute(
          `
            INSERT INTO user_leave_balances (
              user_id, leave_type_record_id, leave_type, year, leave_unit,
              allocated_quota, carry_forward, availed, lwp_taken,
              closing_balance, is_eligible, is_overridden,
              source_mode, notes, created_by, updated_by
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, 0, 'full', ?, ?, ?)
          `,
          [
            item.userId,
            item.leaveTypeRecordId,
            item.leaveType,
            toY,
            item.leaveUnit,
            item.newAllocatedQuota,
            item.carriedForward,
            item.newClosingBalance,
            `Year-end carry forward from ${fromY}`,
            actorUserId,
            actorUserId,
          ]
        );
      }

      if (item.previousRemaining > 0 || item.carriedForward > 0 || item.dissolvedAmount > 0) {
        await conn.execute(
          `
            INSERT INTO leave_carry_forward_entries (
              run_id, from_year, to_year, user_id, leave_type_record_id, leave_type,
              leave_unit, previous_remaining, carried_forward, dissolved_amount,
              new_allocated_quota, new_closing_balance, max_carry_forward_limit,
              max_accumulation_cap, was_overridden, notes
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              run_id = VALUES(run_id),
              previous_remaining = VALUES(previous_remaining),
              carried_forward = VALUES(carried_forward),
              dissolved_amount = VALUES(dissolved_amount),
              new_allocated_quota = VALUES(new_allocated_quota),
              new_closing_balance = VALUES(new_closing_balance),
              max_carry_forward_limit = VALUES(max_carry_forward_limit),
              max_accumulation_cap = VALUES(max_accumulation_cap),
              was_overridden = VALUES(was_overridden),
              notes = VALUES(notes)
          `,
          [
            runId,
            fromY,
            toY,
            item.userId,
            item.leaveTypeRecordId,
            item.leaveType,
            item.leaveUnit,
            item.previousRemaining,
            item.carriedForward,
            item.dissolvedAmount,
            item.newAllocatedQuota,
            item.newClosingBalance,
            item.maxCarryForwardLimit,
            item.maxAccumulationCap,
            item.wasOverridden ? 1 : 0,
            item.dissolvedAmount > 0
              ? `Dissolved ${item.dissolvedAmount} ${item.leaveUnit} per policy limit`
              : null,
          ]
        );
      }
    }

    await recordAudit({
      connection: conn,
      action: "leave.carry_forward.execute",
      entityType: "leave_carry_forward_runs",
      entityId: `${fromY}->${toY}`,
      summary: {
        fromYear: fromY,
        toYear: toY,
        executionMode,
        totalEmployees: employeeSet.size,
        totalCarriedForward: totalCarried,
        totalDissolved,
      },
      actorUserId,
    });
  });

  return previewYearEndCarryForward({ fromYear: fromY, toYear: toY });
}

async function loadSuperAdminUserIds() {
  const [rows] = await db.execute(
    `
      SELECT DISTINCT ur.user_id
      FROM user_roles ur
      INNER JOIN roles r ON r.id = ur.role_id
      INNER JOIN users u ON u.id = ur.user_id
      WHERE r.role_key = 'super_admin'
        AND u.status = 'active'
    `
  );
  return rows.map((r) => Number(r.user_id)).filter((id) => id > 0);
}

/**
 * Checks on server startup and periodically whether a new calendar year has begun
 * with unrolled previous-year balances. Either notifies Super Admin for review/approval
 * (recommended default) or executes automatic rollover if configured.
 */
export async function checkAndProcessYearEndRollover() {
  const general = await getGeneralSettings();
  const todayKey = getTodayDateKey(general?.timezone);
  const currentYear = Number(String(todayKey).slice(0, 4)) || new Date().getFullYear();
  const fromYear = currentYear - 1;

  const status = await getCarryForwardStatus({ fromYear, toYear: currentYear });
  if (status.isCompleted || !status.hasPreviousYearBalances) {
    return { checked: true, action: "none", fromYear, toYear: currentYear };
  }

  const superAdminIds = await loadSuperAdminUserIds();
  const leaveSettings = await findLeaveSettings();

  if (status.executionMode === "automatic") {
    const result = await executeYearEndCarryForward({
      fromYear,
      toYear: currentYear,
      actorUserId: null,
      executionMode: "automatic",
      notes: `Automatic year-change rollover (${fromYear} → ${currentYear})`,
    });

    if (superAdminIds.length > 0 && leaveSettings.carryForwardReminderEnabled !== false) {
      await withTransaction(async (conn) => {
        await dispatchNotifications(conn, {
          userIds: superAdminIds,
          title: `Automatic Carry Forward Completed (${fromYear} → ${currentYear})`,
          message: `${result.summary.totalCarriedForward} unit(s) carried forward and ${result.summary.totalDissolved} dissolved across ${result.summary.totalEmployees} employee(s). Click to view details.`,
          category: "leave_carry_forward",
          eventType: "rollover_completed",
          entityType: "leave_carry_forward",
          entityId: currentYear,
          linkUrl: `/leave/allocations?tab=carry-forward&year=${currentYear}`,
          metadata: { fromYear, toYear: currentYear, mode: "automatic" },
          createdBy: null,
        });
      });
    }

    return { checked: true, action: "auto_executed", fromYear, toYear: currentYear };
  }

  if (superAdminIds.length > 0 && status.reminderEnabled) {
    const [existingNotifs] = await db.execute(
      `
        SELECT id
        FROM notifications
        WHERE category = 'leave_carry_forward'
          AND event_type = 'rollover_review_needed'
          AND entity_id = ?
        LIMIT 1
      `,
      [currentYear]
    );

    if (existingNotifs.length === 0) {
      await withTransaction(async (conn) => {
        await dispatchNotifications(conn, {
          userIds: superAdminIds,
          title: `Year-End Carry Forward Review Needed (${fromYear} → ${currentYear})`,
          message: `Happy New Year ${currentYear}! Please review ${fromYear} remaining leave balances, apply any adjustments, and run Carry Forward into ${currentYear}.`,
          category: "leave_carry_forward",
          eventType: "rollover_review_needed",
          entityType: "leave_carry_forward",
          entityId: currentYear,
          linkUrl: `/leave/allocations?tab=carry-forward&year=${currentYear}`,
          metadata: { fromYear, toYear: currentYear, mode: "notify_admin_approval" },
          createdBy: null,
        });
      });
      return { checked: true, action: "notified_super_admin", fromYear, toYear: currentYear };
    }
  }

  return { checked: true, action: "pending_admin_review", fromYear, toYear: currentYear };
}
