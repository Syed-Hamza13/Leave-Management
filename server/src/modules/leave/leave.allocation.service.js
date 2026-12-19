import { db } from "../../config/database.js";
import { badRequest } from "../../lib/appError.js";
import { parseJsonColumn, stringifyJsonColumn } from "../../lib/jsonColumn.js";
import { withTransaction } from "../../lib/transactions.js";
import { recordAudit } from "../audit/audit.service.js";
import { findSectionConfigRow } from "../sections/sectionConfig.repository.js";
import { findTableByKey } from "../tables/table.repository.js";
import { findProfileValuesByUserIds } from "../users/user.repository.js";
import { matchRule } from "./leave.ruleEvaluator.js";

const ELIGIBILITY_SETTING_KEY = "leave_eligibility_rules";
const USAGE_POLICIES_SETTING_KEY = "leave_usage_policies";

const MONTH_INDEX = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

export function parseMonthNumber(monthInput, fallback = 1) {
  if (typeof monthInput === "number" && monthInput >= 1 && monthInput <= 12) {
    return monthInput;
  }
  if (typeof monthInput === "string") {
    const trimmed = monthInput.trim().toLowerCase();
    if (MONTH_INDEX[trimmed]) return MONTH_INDEX[trimmed];
    const num = Number(trimmed);
    if (Number.isInteger(num) && num >= 1 && num <= 12) return num;
  }
  return fallback;
}

export function roundAmount(num) {
  const n = Number(num);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function computeClosingBalance({
  allocatedQuota = 0,
  carryForward = 0,
  availed = 0,
}) {
  if (Number(allocatedQuota) < 0) return -1;
  return roundAmount(Number(allocatedQuota) + Number(carryForward) - Number(availed));
}

export function computeUnitDeduction({ leaveUnit = "days", days = 0, session = "full_day" }) {
  const unit = String(leaveUnit || "days").trim().toLowerCase();
  const numericDays = Number(days) || 0;

  if (unit === "hours") {
    if (session === "short_leave") return 2;
    return roundAmount(numericDays * 8);
  }
  if (unit === "months") {
    return roundAmount(numericDays / 30);
  }
  return roundAmount(numericDays);
}

/**
 * Resolves the active Leave Balance & Types catalog table ID.
 */
export async function getLeaveTypesCatalogTableId() {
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
 * Reads active Leave Types & Quota definitions directly from the physical `leave_types` table.
 */
export async function getLeaveTypesCatalog() {
  const [rows] = await db.execute(
    `
      SELECT *
      FROM leave_types
      WHERE status = 'active'
      ORDER BY id ASC
    `
  );

  return rows.map((row) => {
    const custom = parseJsonColumn(row.custom_values, {});
    const accrualFrequency = String(row.accrual_frequency ?? "yearly").trim().toLowerCase();
    return {
      recordId: Number(row.id),
      leaveType: String(row.leave_type || "").trim(),
      balance: Number(row.balance ?? 0),
      leaveUnit: String(row.leave_unit ?? "days").trim().toLowerCase() || "days",
      carryForward: Boolean(row.carry_forward),
      entitlementPeriod: row.entitlement_period ?? "1_year",
      accrualFrequency,
      accrualStartMonth: row.accrual_start_month ?? "January",
      accrualEndMonth: row.accrual_end_month ?? "December",
      accrualAmount: Number(row.accrual_amount ?? 0),
      finalAccrualMonth: row.final_accrual_month ?? null,
      finalAccrualAmount:
        row.final_accrual_amount !== null && row.final_accrual_amount !== undefined
          ? Number(row.final_accrual_amount)
          : null,
      values: {
        ...custom,
        leave_type: String(row.leave_type || "").trim(),
        balance: Number(row.balance ?? 0),
        carry_forward: Boolean(row.carry_forward),
        leave_unit: String(row.leave_unit ?? "days").trim().toLowerCase() || "days",
        entitlement_period: row.entitlement_period ?? "1_year",
        accrual_frequency: accrualFrequency,
        accrual_start_month: row.accrual_start_month ?? "January",
        accrual_end_month: row.accrual_end_month ?? "December",
        accrual_amount: Number(row.accrual_amount ?? 0),
        final_accrual_month: row.final_accrual_month ?? null,
        final_accrual_amount:
          row.final_accrual_amount !== null && row.final_accrual_amount !== undefined
            ? Number(row.final_accrual_amount)
            : null,
      },
    };
  });
}

/**
 * Computes quota when initializing mid-year (prorate vs full).
 */
export function calculateInitialQuota(leaveTypeItem, { mode = "full", effectiveMonth = "January" } = {}) {
  const fullBalance = Number(leaveTypeItem.balance ?? 0);
  if (fullBalance < 0) return -1;
  if (mode !== "prorate") return roundAmount(fullBalance);

  const effectiveIdx = parseMonthNumber(effectiveMonth, 1);
  if (effectiveIdx <= 1) return roundAmount(fullBalance);

  if (leaveTypeItem.accrualFrequency === "monthly" && Number(leaveTypeItem.accrualAmount) > 0) {
    const startIdx = parseMonthNumber(leaveTypeItem.accrualStartMonth, 1);
    const endIdx = parseMonthNumber(leaveTypeItem.accrualEndMonth, 12);
    const effectiveStart = Math.max(effectiveIdx, startIdx);
    const monthlyCount = effectiveStart <= endIdx ? endIdx - effectiveStart + 1 : 0;
    let total = monthlyCount * Number(leaveTypeItem.accrualAmount);

    if (leaveTypeItem.finalAccrualMonth && leaveTypeItem.finalAccrualAmount !== null) {
      const finalIdx = parseMonthNumber(leaveTypeItem.finalAccrualMonth, 0);
      if (finalIdx >= effectiveIdx) {
        total += Number(leaveTypeItem.finalAccrualAmount);
      }
    }

    if (fullBalance > 0) {
      total = Math.min(fullBalance, total);
    }
    return roundAmount(total);
  }

  const remainingMonths = Math.max(1, 12 - effectiveIdx + 1);
  const rawProrated = (fullBalance * remainingMonths) / 12;

  if (leaveTypeItem.leaveUnit === "days") {
    return Math.round(rawProrated * 2) / 2;
  }
  return roundAmount(rawProrated);
}

/**
 * Loads active users with custom profile attributes and role keys for rule matching.
 */
export async function loadActiveUsersWithProfiles() {
  const [userRows] = await db.execute(
    `
      SELECT id, email, first_name, last_name, status
      FROM users
      WHERE status = 'active'
      ORDER BY first_name ASC, last_name ASC, id ASC
    `
  );

  if (userRows.length === 0) return [];

  const userIds = userRows.map((u) => Number(u.id));
  const placeholders = userIds.map(() => "?").join(", ");

  const [profileMap, roleResult] = await Promise.all([
    findProfileValuesByUserIds(userIds),
    db.execute(
      `
        SELECT ur.user_id, r.role_key, r.label
        FROM user_roles ur
        INNER JOIN roles r ON r.id = ur.role_id
        WHERE ur.user_id IN (${placeholders})
      `,
      userIds
    ),
  ]);

  const roleRows = roleResult[0] || [];
  const rolesByUser = new Map();
  for (const r of roleRows) {
    const uid = Number(r.user_id);
    if (!rolesByUser.has(uid)) rolesByUser.set(uid, []);
    rolesByUser.get(uid).push(r.role_key);
  }

  return userRows.map((u) => {
    const uid = Number(u.id);
    const roles = rolesByUser.get(uid) || [];
    const fullName = [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.email;
    return {
      id: uid,
      email: u.email,
      firstName: u.first_name,
      lastName: u.last_name,
      fullName,
      status: u.status,
      role: roles[0] || null,
      roles,
      values: profileMap.get(uid) || {},
    };
  });
}

export async function getEligibilityRules() {
  const [rows] = await db.execute(
    `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
    [ELIGIBILITY_SETTING_KEY]
  );

  if (rows.length === 0) return [];
  const parsed = parseJsonColumn(rows[0].setting_value, []);
  return Array.isArray(parsed) ? parsed : [];
}

export async function saveEligibilityRules(rules, actorUserId = null) {
  await withTransaction(async (conn) => {
    await conn.execute(
      `
        INSERT INTO app_settings (setting_key, setting_value, is_secret, updated_by)
        VALUES (?, ?, 0, ?)
        ON DUPLICATE KEY UPDATE
          setting_value = VALUES(setting_value),
          updated_by = VALUES(updated_by)
      `,
      [ELIGIBILITY_SETTING_KEY, stringifyJsonColumn(rules), actorUserId]
    );

    await recordAudit({
      connection: conn,
      action: "leave.eligibility.update",
      entityType: "app_settings",
      entityId: ELIGIBILITY_SETTING_KEY,
      summary: { ruleCount: rules.length },
      actorUserId,
    });
  });

  return getEligibilityRules();
}

export function findEligibilityRuleForType(rules, leaveTypeItem) {
  const typeKey = String(leaveTypeItem?.leaveType ?? leaveTypeItem ?? "").trim().toLowerCase();
  const recordId = leaveTypeItem?.recordId ? Number(leaveTypeItem.recordId) : null;

  return (
    (rules || []).find(
      (r) =>
        (recordId && Number(r.leaveTypeRecordId) === recordId) ||
        String(r.leaveType || "").trim().toLowerCase() === typeKey
    ) || null
  );
}

export async function getUsagePolicies() {
  const [rows] = await db.execute(
    `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
    [USAGE_POLICIES_SETTING_KEY]
  );

  if (rows.length === 0) return [];
  const parsed = parseJsonColumn(rows[0].setting_value, []);
  return Array.isArray(parsed) ? parsed : [];
}

export async function saveUsagePolicies(policies, actorUserId = null) {
  await withTransaction(async (conn) => {
    await conn.execute(
      `
        INSERT INTO app_settings (setting_key, setting_value, is_secret, updated_by)
        VALUES (?, ?, 0, ?)
        ON DUPLICATE KEY UPDATE
          setting_value = VALUES(setting_value),
          updated_by = VALUES(updated_by)
      `,
      [USAGE_POLICIES_SETTING_KEY, stringifyJsonColumn(policies), actorUserId]
    );

    await recordAudit({
      connection: conn,
      action: "leave.usage_policy.update",
      entityType: "app_settings",
      entityId: USAGE_POLICIES_SETTING_KEY,
      summary: { policyCount: policies.length },
      actorUserId,
    });
  });

  return getUsagePolicies();
}

export function findUsagePolicyForType(policies, leaveTypeItem) {
  const typeName = String(leaveTypeItem?.leaveType ?? leaveTypeItem ?? "").trim();
  const typeKey = typeName.toLowerCase();
  const recordId = leaveTypeItem?.recordId ? Number(leaveTypeItem.recordId) : null;

  const saved = (policies || []).find(
    (p) =>
      (recordId && Number(p.leaveTypeRecordId) === recordId) ||
      String(p.leaveType || "").trim().toLowerCase() === typeKey
  );

  return {
    leaveType: saved?.leaveType || typeName,
    leaveTypeRecordId: saved?.leaveTypeRecordId ?? recordId ?? null,
    usageCapMode:
      saved?.usageCapMode === "monthly_limit" ? "monthly_limit" : "full_balance",
    quotaResetMode: saved?.quotaResetMode || "annual_pool",
    overflowPolicy: saved?.overflowPolicy || "block",
  };
}

/**
 * Resolves the monthly usage cap (in the leave type's native unit) for a specific month (1-12),
 * or null if continuous/full-balance usage is allowed with no monthly cap.
 */
export function resolveMonthlyCapForMonth(lt, usagePolicy, monthNum) {
  const mode = usagePolicy?.usageCapMode || "full_balance";
  if (mode !== "monthly_limit") return null;

  // "monthly_limit": derive directly from catalog's accrual schedule columns
  if (!lt) return null;

  if (lt.finalAccrualMonth && lt.finalAccrualAmount !== null) {
    const finalIdx = parseMonthNumber(lt.finalAccrualMonth, 0);
    if (monthNum === finalIdx) {
      return Number(lt.finalAccrualAmount);
    }
  }

  if (Number(lt.accrualAmount) > 0) {
    const startIdx = parseMonthNumber(lt.accrualStartMonth, 1);
    const endIdx = parseMonthNumber(lt.accrualEndMonth, 12);
    if (monthNum >= startIdx && monthNum <= endIdx) {
      return Number(lt.accrualAmount);
    }
    return 0;
  }

  return null;
}

export function isApplicantEligibleForLeaveType(rule, applicant) {
  if (!rule || rule.eligibilityMode !== "conditions") return true;
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  if (conditions.length === 0) return true;

  return matchRule(
    {
      status: "active",
      combinator: rule.combinator || "AND",
      conditions,
    },
    { requestData: {}, applicant }
  );
}

export async function previewEligibilityRule({ eligibilityMode = "all", combinator = "AND", conditions = [] }) {
  const users = await loadActiveUsersWithProfiles();
  const rule = { eligibilityMode, combinator, conditions };

  const matchedUsers = users.filter((u) => isApplicantEligibleForLeaveType(rule, u));

  return {
    totalActiveUsers: users.length,
    matchedCount: matchedUsers.length,
    matchedUsers: matchedUsers.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
    })),
  };
}

function mapBalanceRow(row) {
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    leaveTypeRecordId: row.leave_type_record_id ? Number(row.leave_type_record_id) : null,
    leaveType: row.leave_type,
    year: Number(row.year),
    leaveUnit: row.leave_unit || "days",
    allocatedQuota: Number(row.allocated_quota ?? 0),
    carryForward: Number(row.carry_forward ?? 0),
    availed: Number(row.availed ?? 0),
    closingBalance: Number(row.closing_balance ?? 0),
    isEligible: Boolean(row.is_eligible),
    isOverridden: Boolean(row.is_overridden),
    sourceMode: row.source_mode || "full",
    effectiveMonth: row.effective_month || null,
    notes: row.notes || "",
    updatedAt: row.updated_at,
  };
}

export async function getAllocationOverview({ year = new Date().getFullYear() } = {}) {
  const targetYear = Number(year) || new Date().getFullYear();

  const [leaveTypes, eligibilityRules, usagePolicies, users, balanceResult] = await Promise.all([
    getLeaveTypesCatalog(),
    getEligibilityRules(),
    getUsagePolicies(),
    loadActiveUsersWithProfiles(),
    db.execute(
      `
        SELECT *
        FROM user_leave_balances
        WHERE year = ?
        ORDER BY user_id ASC, leave_type ASC
      `,
      [targetYear]
    ),
  ]);

  const balanceRows = (balanceResult[0] || []).map(mapBalanceRow);
  const userMap = new Map(users.map((u) => [u.id, u]));

  const enrichedBalances = balanceRows.map((row) => {
    const user = userMap.get(row.userId);
    return {
      ...row,
      userName: user?.fullName || `User #${row.userId}`,
      userEmail: user?.email || "",
    };
  });

  const enrichedLeaveTypes = leaveTypes.map((lt) => {
    const rule = findEligibilityRuleForType(eligibilityRules, lt);
    const usagePolicy = findUsagePolicyForType(usagePolicies, lt);
    const matchedUsers = users.filter((u) => isApplicantEligibleForLeaveType(rule, u));
    return {
      ...lt,
      eligibilityRule: rule || {
        leaveType: lt.leaveType,
        leaveTypeRecordId: lt.recordId,
        eligibilityMode: "all",
        combinator: "AND",
        conditions: [],
      },
      usagePolicy,
      eligibleCount: matchedUsers.length,
      totalActiveUsers: users.length,
      matchedUserIds: matchedUsers.map((u) => u.id),
    };
  });

  return {
    year: targetYear,
    leaveTypes: enrichedLeaveTypes,
    eligibilityRules,
    usagePolicies,
    users: users.map((u) => ({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      roles: u.roles,
      values: u.values,
    })),
    balances: enrichedBalances,
  };
}

/**
 * Bulk-initializes or syncs per-user leave balances based on eligibility rules and onboarding mode.
 */
export async function initializeUserBalances({
  year = new Date().getFullYear(),
  mode = "full",
  effectiveMonth = "January",
  userIds = null,
  leaveTypesFilter = null,
  overwriteExisting = false,
  syncIneligible = true,
  actorUserId = null,
}) {
  const targetYear = Number(year) || new Date().getFullYear();
  const [catalog, rules, allUsers, existingResult] = await Promise.all([
    getLeaveTypesCatalog(),
    getEligibilityRules(),
    loadActiveUsersWithProfiles(),
    db.execute(`SELECT * FROM user_leave_balances WHERE year = ?`, [targetYear]),
  ]);

  if (catalog.length === 0) {
    throw badRequest(
      "No leave types found in Leave Balance & Types. Please add at least one leave type first.",
      { code: "NO_LEAVE_TYPES" }
    );
  }

  const userFilterSet =
    Array.isArray(userIds) && userIds.length > 0 ? new Set(userIds.map(Number)) : null;
  const typeFilterSet =
    Array.isArray(leaveTypesFilter) && leaveTypesFilter.length > 0
      ? new Set(leaveTypesFilter.map((t) => String(t).trim().toLowerCase()))
      : null;

  const targetUsers = userFilterSet
    ? allUsers.filter((u) => userFilterSet.has(u.id))
    : allUsers;
  const targetCatalog = typeFilterSet
    ? catalog.filter((lt) => typeFilterSet.has(lt.leaveType.toLowerCase()))
    : catalog;

  const existingMap = new Map();
  for (const r of existingResult[0] || []) {
    existingMap.set(`${Number(r.user_id)}::${String(r.leave_type).toLowerCase()}`, mapBalanceRow(r));
  }

  let createdCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;
  let markedIneligibleCount = 0;

  await withTransaction(async (conn) => {
    for (const user of targetUsers) {
      for (const lt of targetCatalog) {
        const rule = findEligibilityRuleForType(rules, lt);
        const eligible = isApplicantEligibleForLeaveType(rule, user);
        const key = `${user.id}::${lt.leaveType.toLowerCase()}`;
        const existing = existingMap.get(key);

        if (!eligible) {
          if (existing && syncIneligible && !existing.isOverridden && existing.isEligible) {
            await conn.execute(
              `UPDATE user_leave_balances SET is_eligible = 0, updated_by = ? WHERE id = ?`,
              [actorUserId, existing.id]
            );
            markedIneligibleCount += 1;
          } else {
            skippedCount += 1;
          }
          continue;
        }

        const quota = calculateInitialQuota(lt, { mode, effectiveMonth });

        if (!existing) {
          const closing = computeClosingBalance({
            allocatedQuota: quota,
            carryForward: 0,
            availed: 0,
          });

          await conn.execute(
            `
              INSERT INTO user_leave_balances (
                user_id, leave_type_record_id, leave_type, year, leave_unit,
                allocated_quota, carry_forward, availed,
                closing_balance, is_eligible, is_overridden,
                source_mode, effective_month, created_by, updated_by
              )
              VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, 1, 0, ?, ?, ?, ?)
            `,
            [
              user.id,
              lt.recordId,
              lt.leaveType,
              targetYear,
              lt.leaveUnit,
              quota,
              closing,
              mode,
              mode === "prorate" ? String(effectiveMonth) : null,
              actorUserId,
              actorUserId,
            ]
          );
          createdCount += 1;
          continue;
        }

        if (overwriteExisting || !existing.isEligible) {
          const nextQuota = overwriteExisting ? quota : existing.allocatedQuota;
          const closing = computeClosingBalance({
            allocatedQuota: nextQuota,
            carryForward: existing.carryForward,
            availed: existing.availed,
          });

          await conn.execute(
            `
              UPDATE user_leave_balances
              SET leave_type_record_id = ?,
                  leave_unit = ?,
                  allocated_quota = ?,
                  closing_balance = ?,
                  is_eligible = 1,
                  source_mode = ?,
                  effective_month = ?,
                  updated_by = ?
              WHERE id = ?
            `,
            [
              lt.recordId,
              lt.leaveUnit,
              nextQuota,
              closing,
              overwriteExisting ? mode : existing.sourceMode,
              overwriteExisting && mode === "prorate" ? String(effectiveMonth) : existing.effectiveMonth,
              actorUserId,
              existing.id,
            ]
          );
          updatedCount += 1;
        } else {
          skippedCount += 1;
        }
      }
    }

    await recordAudit({
      connection: conn,
      action: "leave.balances.initialize",
      entityType: "user_leave_balances",
      entityId: String(targetYear),
      summary: {
        year: targetYear,
        mode,
        effectiveMonth,
        overwriteExisting,
        createdCount,
        updatedCount,
        skippedCount,
        markedIneligibleCount,
      },
      actorUserId,
    });
  });

  return {
    year: targetYear,
    createdCount,
    updatedCount,
    skippedCount,
    markedIneligibleCount,
  };
}

/**
 * Creates or updates a single user's leave balance record (manual/mid-year override).
 */
export async function upsertUserBalance({
  userId,
  leaveType,
  year = new Date().getFullYear(),
  allocatedQuota,
  carryForward,
  availed,
  targetRemainingBalance = null,
  isEligible = true,
  notes = "",
  actorUserId = null,
}) {
  const targetYear = Number(year) || new Date().getFullYear();
  const uid = Number(userId);
  const catalog = await getLeaveTypesCatalog();
  const lt = catalog.find(
    (item) => item.leaveType.toLowerCase() === String(leaveType || "").trim().toLowerCase()
  );

  const resolvedLeaveType = lt?.leaveType || String(leaveType || "").trim();
  if (!resolvedLeaveType) {
    throw badRequest("Leave type is required.");
  }

  const [existingRows] = await db.execute(
    `SELECT * FROM user_leave_balances WHERE user_id = ? AND leave_type = ? AND year = ? LIMIT 1`,
    [uid, resolvedLeaveType, targetYear]
  );

  const existing = existingRows.length > 0 ? mapBalanceRow(existingRows[0]) : null;

  const nextAllocated =
    allocatedQuota !== undefined && allocatedQuota !== null
      ? Number(allocatedQuota)
      : existing
        ? existing.allocatedQuota
        : Number(lt?.balance ?? 0);

  const nextCarry =
    carryForward !== undefined && carryForward !== null
      ? Number(carryForward)
      : existing
        ? existing.carryForward
        : 0;

  let nextAvailed =
    availed !== undefined && availed !== null
      ? roundAmount(Math.max(0, Number(availed)))
      : existing
        ? existing.availed
        : 0;

  if (
    targetRemainingBalance !== undefined &&
    targetRemainingBalance !== null &&
    nextAllocated >= 0
  ) {
    nextAvailed = roundAmount(
      Math.max(0, nextAllocated + nextCarry - Number(targetRemainingBalance))
    );
  }

  const closing = computeClosingBalance({
    allocatedQuota: nextAllocated,
    carryForward: nextCarry,
    availed: nextAvailed,
  });

  await withTransaction(async (conn) => {
    if (!existing) {
      await conn.execute(
        `
          INSERT INTO user_leave_balances (
            user_id, leave_type_record_id, leave_type, year, leave_unit,
            allocated_quota, carry_forward, availed,
            closing_balance, is_eligible, is_overridden,
            source_mode, notes, created_by, updated_by
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'manual', ?, ?, ?)
        `,
        [
          uid,
          lt?.recordId ?? null,
          resolvedLeaveType,
          targetYear,
          lt?.leaveUnit || "days",
          nextAllocated,
          nextCarry,
          nextAvailed,
          closing,
          isEligible ? 1 : 0,
          notes || null,
          actorUserId,
          actorUserId,
        ]
      );
    } else {
      await conn.execute(
        `
          UPDATE user_leave_balances
          SET leave_type_record_id = COALESCE(?, leave_type_record_id),
              leave_unit = ?,
              allocated_quota = ?,
              carry_forward = ?,
              availed = ?,
              closing_balance = ?,
              is_eligible = ?,
              is_overridden = 1,
              notes = ?,
              updated_by = ?
          WHERE id = ?
        `,
        [
          lt?.recordId ?? null,
          lt?.leaveUnit || existing.leaveUnit,
          nextAllocated,
          nextCarry,
          nextAvailed,
          closing,
          isEligible ? 1 : 0,
          notes || null,
          actorUserId,
          existing.id,
        ]
      );
    }

    await recordAudit({
      connection: conn,
      action: "leave.balance.adjust",
      entityType: "user_leave_balances",
      entityId: `${uid}:${resolvedLeaveType}:${targetYear}`,
      summary: {
        userId: uid,
        leaveType: resolvedLeaveType,
        year: targetYear,
        allocatedQuota: nextAllocated,
        carryForward: nextCarry,
        availed: nextAvailed,
        closingBalance: closing,
        isEligible: Boolean(isEligible),
      },
      actorUserId,
    });
  });

  const [updated] = await db.execute(
    `SELECT * FROM user_leave_balances WHERE user_id = ? AND leave_type = ? AND year = ? LIMIT 1`,
    [uid, resolvedLeaveType, targetYear]
  );

  return updated.length > 0 ? mapBalanceRow(updated[0]) : null;
}

/**
 * Bulk-adjusts mid-year balances (availed / closingBalance) across multiple entries.
 */
export async function bulkUpsertUserBalances({
  year = new Date().getFullYear(),
  entries = [],
  actorUserId = null,
}) {
  const results = [];
  for (const entry of entries) {
    const saved = await upsertUserBalance({
      userId: entry.userId,
      leaveType: entry.leaveType,
      year,
      allocatedQuota: entry.allocatedQuota,
      carryForward: entry.carryForward,
      availed: entry.availed,
      targetRemainingBalance: entry.targetRemainingBalance,
      isEligible: entry.isEligible ?? true,
      notes: entry.notes || "Mid-year balance initialization",
      actorUserId,
    });
    if (saved) results.push(saved);
  }
  return results;
}

async function loadUserMonthlyPaidUnitsForMonth(userId, targetYm) {
  const byType = new Map();
  const requestsTable = await findTableByKey("leave_requests");
  if (!requestsTable || requestsTable.status !== "active") return byType;

  const [rows] = await db.execute(
    `
      SELECT data
      FROM table_records
      WHERE table_id = ?
        AND status = 'active'
        AND CAST(JSON_UNQUOTE(JSON_EXTRACT(data, '$.applicant')) AS UNSIGNED) = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(data, '$.status')) IN ('Approved', 'Pending Approval')
    `,
    [Number(requestsTable.id), Number(userId)]
  );

  for (const r of rows) {
    const v = parseJsonColumn(r.data, {});
    const ltKey = String(v.leave_type || "").trim().toLowerCase();
    if (!ltKey) continue;

    if (v.monthly_paid_breakdown && typeof v.monthly_paid_breakdown === "object") {
      const mUnits = Number(v.monthly_paid_breakdown[targetYm] || 0);
      if (mUnits > 0) {
        byType.set(ltKey, roundAmount((byType.get(ltKey) || 0) + mUnits));
      }
      continue;
    }

    if (String(v.start_date || "").slice(0, 7) === targetYm) {
      const units = computeUnitDeduction({
        leaveUnit: v.leave_unit || (ltKey.includes("short") ? "hours" : "days"),
        days: Number(v.days ?? 0),
        session: v.session || "full_day",
      });
      if (units > 0) {
        byType.set(ltKey, roundAmount((byType.get(ltKey) || 0) + units));
      }
    }
  }

  return byType;
}

/**
 * Returns the logged-in user's eligible leave types + current balances for applying leave.
 */
export async function getMyLeaveBalances({
  applicant,
  year = new Date().getFullYear(),
  month = null,
}) {
  const now = new Date();
  const targetYear = Number(year) || now.getFullYear();
  const targetMonth =
    Number.isFinite(Number(month)) && Number(month) >= 1 && Number(month) <= 12
      ? Number(month)
      : now.getMonth() + 1;
  const targetYm = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;

  const [catalog, rules, usagePolicies, existingResult] = await Promise.all([
    getLeaveTypesCatalog(),
    getEligibilityRules(),
    getUsagePolicies(),
    db.execute(
      `SELECT * FROM user_leave_balances WHERE user_id = ? AND year = ?`,
      [applicant.id, targetYear]
    ),
  ]);

  const hasMonthlyAllowanceType = catalog.some(
    (lt) => findUsagePolicyForType(usagePolicies, lt).quotaResetMode === "monthly_allowance"
  );
  const monthlyUsedMap = hasMonthlyAllowanceType
    ? await loadUserMonthlyPaidUnitsForMonth(applicant.id, targetYm)
    : new Map();

  const existingByType = new Map(
    (existingResult[0] || []).map((r) => [
      String(r.leave_type).trim().toLowerCase(),
      mapBalanceRow(r),
    ])
  );

  const available = [];
  for (const lt of catalog) {
    const rule = findEligibilityRuleForType(rules, lt);
    const usagePolicy = findUsagePolicyForType(usagePolicies, lt);
    const ruleEligible = isApplicantEligibleForLeaveType(rule, applicant);
    const alloc = existingByType.get(lt.leaveType.toLowerCase()) || null;

    // Respect explicit admin override on user row; otherwise follow dynamic eligibility rule
    const effectiveEligible = alloc
      ? alloc.isOverridden
        ? alloc.isEligible
        : ruleEligible && alloc.isEligible
      : ruleEligible;

    if (!effectiveEligible) continue;

    let allocatedQuota = alloc ? alloc.allocatedQuota : lt.balance;
    let closingBalance = alloc ? alloc.closingBalance : lt.balance;
    let availed = alloc?.availed ?? 0;
    const isUnlimited = Number(allocatedQuota) < 0;
    const isMonthlyAllowance = !isUnlimited && usagePolicy.quotaResetMode === "monthly_allowance";

    if (isMonthlyAllowance) {
      const monthCap =
        resolveMonthlyCapForMonth(lt, usagePolicy, targetMonth) ??
        Number(alloc?.allocatedQuota ?? lt.balance ?? 0);
      const usedThisMonth = monthlyUsedMap.get(lt.leaveType.toLowerCase()) || 0;
      allocatedQuota = monthCap;
      availed = usedThisMonth;
      closingBalance = Math.max(0, roundAmount(monthCap - usedThisMonth));
    }

    available.push({
      leaveTypeRecordId: lt.recordId,
      leaveType: lt.leaveType,
      leaveUnit: alloc?.leaveUnit || lt.leaveUnit || "days",
      year: targetYear,
      month: targetMonth,
      allocatedQuota,
      carryForward: alloc?.carryForward ?? 0,
      availed,
      closingBalance,
      isUnlimited,
      isMonthlyAllowance,
      isInitialized: Boolean(alloc),
      isEligible: true,
      usagePolicy,
    });
  }

  return available;
}
