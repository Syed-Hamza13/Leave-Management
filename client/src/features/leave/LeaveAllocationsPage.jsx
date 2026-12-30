import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import DataTable from "../../components/ui/DataTable.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import SearchInput from "../../components/ui/SearchInput.jsx";
import Select from "../../components/ui/Select.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { formatDateDDMMYYYY, formatDateRangeDDMMYYYY } from "../../lib/dates.js";
import { PERMISSIONS } from "../../lib/permissions.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";
import { usePermissions } from "../permissions/PermissionsContext.js";

import AdjustBalanceDialog from "./AdjustBalanceDialog.jsx";
import CarryForwardTab from "./CarryForwardTab.jsx";
import EligibilityRuleDialog from "./EligibilityRuleDialog.jsx";
import InitializeBalancesDialog from "./InitializeBalancesDialog.jsx";
import LwpHistoryModal from "./LwpHistoryModal.jsx";
import { formatLwpSourceLabel, lwpSourceTone } from "./lwpUtils.js";
import MidYearBulkDialog from "./MidYearBulkDialog.jsx";
import UsagePolicyDialog from "./UsagePolicyDialog.jsx";

function formatNumber(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function summarizeConditions(rule) {
  if (!rule || rule.eligibilityMode !== "conditions") {
    return "Applies to all active employees";
  }
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  if (conditions.length === 0) {
    return "Conditional mode enabled (no filters added yet — applies to all)";
  }
  const joinWord = rule.combinator === "OR" ? " OR " : " AND ";
  return conditions
    .map((c) => {
      const fieldLabel = c.field || c.key || "Field";
      if (c.operator === "empty") return `${fieldLabel} is empty`;
      if (c.operator === "not_empty") return `${fieldLabel} is not empty`;
      const valStr = Array.isArray(c.value)
        ? c.value.join(", ")
        : c.value != null
          ? String(c.value)
          : "";
      return `${fieldLabel} ${c.operator || "eq"} ${valStr}`.trim();
    })
    .join(joinWord);
}

export default function LeaveAllocationsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();

  const canManage =
    can(PERMISSIONS.SETTINGS_MANAGE) ||
    can(PERMISSIONS.TABLES_MANAGE) ||
    can(PERMISSIONS.FORMS_MANAGE) ||
    can(PERMISSIONS.ORGANIZATION_MANAGE);
  const isSuperAdmin = can(PERMISSIONS.SETTINGS_MANAGE);

  const currentYear = new Date().getFullYear();
  const urlTab = searchParams.get("tab");
  const urlYear = Number(searchParams.get("year"));
  const activeTab = ["balances", "lwp", "eligibility", "carry-forward"].includes(urlTab)
    ? urlTab
    : "balances";

  const [selectedYear, setSelectedYear] = useState(currentYear);
  const year =
    Number.isFinite(urlYear) && urlYear >= 2020 ? urlYear : selectedYear;

  function setActiveTab(nextTab) {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", nextTab);
        return next;
      },
      { replace: true }
    );
  }

  function setYear(nextYear) {
    setSelectedYear(nextYear);
    if (searchParams.has("year")) {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set("year", String(nextYear));
          return next;
        },
        { replace: true }
      );
    }
  }

  const [search, setSearch] = useState("");
  const [userFilter, setUserFilter] = useState("all");
  const [leaveTypeFilter, setLeaveTypeFilter] = useState("all");
  const [eligibilityFilter, setEligibilityFilter] = useState("all");
  const [lwpSourceFilter, setLwpSourceFilter] = useState("all");
  const [lwpHistoryDialog, setLwpHistoryDialog] = useState({
    open: false,
    title: "",
    subtitle: "",
    records: [],
  });

  const [initDialogOpen, setInitDialogOpen] = useState(false);
  const [bulkDialogOpen, setBulkDialogOpen] = useState(false);
  const [adjustDialog, setAdjustDialog] = useState({ open: false, row: null });
  const [eligibilityDialog, setEligibilityDialog] = useState({
    open: false,
    leaveTypeItem: null,
    initialRule: null,
  });
  const [usageDialog, setUsageDialog] = useState({
    open: false,
    leaveTypeItem: null,
    initialPolicy: null,
  });

  const {
    data: allocationsRes,
    loading,
    reload,
  } = useAsyncData(
    `leave-allocations-${year}`,
    () => leaveApi.getAllocations({ year })
  );

  const { run: runMutation, pending: saving } = useMutation();

  const overview = allocationsRes?.data || {};
  const leaveTypes = useMemo(() => overview.leaveTypes || [], [overview.leaveTypes]);
  const eligibilityRules = useMemo(
    () => overview.eligibilityRules || [],
    [overview.eligibilityRules]
  );
  const usagePolicies = useMemo(
    () => overview.usagePolicies || [],
    [overview.usagePolicies]
  );
  const users = useMemo(() => overview.users || [], [overview.users]);
  const balances = useMemo(() => overview.balances || [], [overview.balances]);
  const lwpRecords = useMemo(() => overview.lwpRecords || [], [overview.lwpRecords]);

  const yearOptions = useMemo(() => {
    const base = new Date().getFullYear();
    const list = [];
    for (let y = base - 2; y <= base + 2; y += 1) {
      list.push({ value: String(y), label: String(y) });
    }
    return list;
  }, []);

  const userFilterOptions = useMemo(
    () => [
      { value: "all", label: "All Employees" },
      ...users.map((u) => ({
        value: String(u.id),
        label: u.fullName ? `${u.fullName} (${u.email})` : u.email,
      })),
    ],
    [users]
  );

  const leaveTypeFilterOptions = useMemo(
    () => [
      { value: "all", label: "All Leave Types" },
      ...leaveTypes.map((lt) => ({
        value: lt.leaveType,
        label: lt.leaveType,
      })),
    ],
    [leaveTypes]
  );

  const allAllocationRows = useMemo(() => {
    const leaveTypeByName = new Map(
      leaveTypes.map((lt) => [String(lt.leaveType || "").trim().toLowerCase(), lt])
    );
    const seen = new Set();
    const list = [];

    for (const row of balances) {
      const typeKey = String(row.leaveType || "").trim().toLowerCase();
      const lt = leaveTypeByName.get(typeKey);
      seen.add(`${row.userId}::${typeKey}`);

      const ruleEligible =
        lt && Array.isArray(lt.matchedUserIds) ? lt.matchedUserIds.includes(row.userId) : true;
      const effectiveEligible = row.isOverridden
        ? Boolean(row.isEligible)
        : Boolean(row.isEligible && ruleEligible);

      list.push({
        ...row,
        isEligible: effectiveEligible,
      });
    }

    for (const lt of leaveTypes) {
      if (lt.payType === "unpaid") continue;
      const typeKey = String(lt.leaveType || "").trim().toLowerCase();
      const matchedSet = Array.isArray(lt.matchedUserIds) ? new Set(lt.matchedUserIds) : null;
      if (!matchedSet) continue;

      for (const u of users) {
        const key = `${u.id}::${typeKey}`;
        if (seen.has(key)) continue;
        if (matchedSet.has(u.id)) continue;

        list.push({
          id: `rule-excluded-${u.id}-${lt.recordId || lt.leaveType}`,
          userId: u.id,
          userName: u.fullName || u.email || `User #${u.id}`,
          userEmail: u.email || "",
          leaveTypeRecordId: lt.recordId ?? null,
          leaveType: lt.leaveType,
          year,
          leaveUnit: lt.leaveUnit || "days",
          allocatedQuota: 0,
          carryForward: 0,
          availed: 0,
          lwpTaken: 0,
          lwpDays: 0,
          lwpCount: 0,
          closingBalance: 0,
          isEligible: false,
          isOverridden: false,
          isRuleExcluded: true,
          sourceMode: "rule",
          effectiveMonth: null,
          notes: "Excluded by eligibility rule",
        });
      }
    }

    // Also include LWP summary rows when an employee has approved LWP on an uninitialized type (e.g. Direct Leave Without Pay)
    const directLwpGroups = new Map();
    for (const rec of lwpRecords) {
      const typeKey = String(rec.leaveType || "").trim().toLowerCase();
      const pairKey = `${rec.userId}::${typeKey}`;
      if (seen.has(pairKey)) continue;
      const cur = directLwpGroups.get(pairKey) || {
        rec,
        units: 0,
        days: 0,
        count: 0,
      };
      cur.units = Math.round((cur.units + (Number(rec.lwpUnits) || 0)) * 100) / 100;
      cur.days = Math.round((cur.days + (Number(rec.lwpDays) || 0)) * 100) / 100;
      cur.count += 1;
      directLwpGroups.set(pairKey, cur);
    }

    for (const [pairKey, grp] of directLwpGroups.entries()) {
      const { rec, units, days, count } = grp;
      seen.add(pairKey);
      list.push({
        id: `lwp-summary-${rec.userId}-${rec.leaveType}`,
        userId: rec.userId,
        userName: rec.userName || `User #${rec.userId}`,
        userEmail: rec.userEmail || "",
        leaveTypeRecordId: rec.leaveTypeRecordId ?? null,
        leaveType: rec.leaveType,
        payType: "unpaid",
        year,
        leaveUnit: rec.leaveUnit || "days",
        allocatedQuota: -1,
        carryForward: 0,
        availed: 0,
        lwpTaken: units,
        lwpDays: days,
        lwpCount: count,
        closingBalance: -1,
        isEligible: true,
        isOverridden: false,
        isSyntheticLwpRow: true,
        sourceMode: "lwp",
        effectiveMonth: null,
        notes: "Direct Leave Without Pay",
      });
    }

    return list.sort((a, b) => {
      const userCmp = String(a.userName || "").localeCompare(String(b.userName || ""));
      if (userCmp !== 0) return userCmp;
      return String(a.leaveType || "").localeCompare(String(b.leaveType || ""));
    });
  }, [balances, leaveTypes, users, year, lwpRecords]);

  const filteredLwpRecords = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return lwpRecords.filter((rec) => {
      if (userFilter !== "all" && String(rec.userId) !== String(userFilter)) return false;
      if (leaveTypeFilter !== "all" && rec.leaveType !== leaveTypeFilter) return false;
      if (lwpSourceFilter !== "all" && rec.lwpSource !== lwpSourceFilter) return false;

      if (!needle) return true;
      return [
        rec.userName,
        rec.userEmail,
        rec.leaveType,
        rec.reason,
        rec.notes,
        rec.startDate,
        rec.endDate,
        formatDateDDMMYYYY(rec.startDate),
        formatDateDDMMYYYY(rec.endDate),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [lwpRecords, search, userFilter, leaveTypeFilter, lwpSourceFilter]);

  const filteredLwpTotalDays = useMemo(
    () =>
      Math.round(
        filteredLwpRecords.reduce((sum, r) => sum + (Number(r.lwpDays) || 0), 0) * 100
      ) / 100,
    [filteredLwpRecords]
  );

  const filteredBalances = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allAllocationRows.filter((row) => {
      if (userFilter !== "all" && String(row.userId) !== String(userFilter)) return false;
      if (leaveTypeFilter !== "all" && row.leaveType !== leaveTypeFilter) return false;
      if (eligibilityFilter === "eligible" && !row.isEligible) return false;
      if (eligibilityFilter === "ineligible" && row.isEligible) return false;

      if (!needle) return true;
      return [row.userName, row.userEmail, row.leaveType, row.notes]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [allAllocationRows, search, userFilter, leaveTypeFilter, eligibilityFilter]);

  async function handleInitialize(payload) {
    const outcome = await runMutation(() => leaveApi.initializeBalances(payload));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to initialize leave balances."));
      return;
    }
    const res = outcome.data?.data || {};
    toast.success(
      `Initialized ${year}: ${res.createdCount ?? 0} created, ${res.updatedCount ?? 0} updated, ${res.markedIneligibleCount ?? 0} ineligible.`
    );
    setInitDialogOpen(false);
    reload();
  }

  async function handleSaveAdjust(payload) {
    const outcome = await runMutation(() => leaveApi.adjustBalance(payload));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to save leave balance adjustment."));
      return;
    }
    toast.success("Leave balance updated.");
    setAdjustDialog({ open: false, row: null });
    reload();
  }

  async function handleSaveBulk(payload) {
    const outcome = await runMutation(() => leaveApi.bulkAdjustBalances(payload));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to apply mid-year bulk balances."));
      return;
    }
    const res = outcome.data?.data || {};
    toast.success(
      `Mid-year balances saved (${res.updatedCount ?? payload.entries?.length ?? 0} entries).`
    );
    setBulkDialogOpen(false);
    reload();
  }

  async function handleSaveEligibility(ruleObj) {
    const others = eligibilityRules.filter(
      (r) =>
        String(r.leaveType).toLowerCase() !== String(ruleObj.leaveType).toLowerCase() &&
        (ruleObj.leaveTypeRecordId == null ||
          String(r.leaveTypeRecordId) !== String(ruleObj.leaveTypeRecordId))
    );
    const nextRules = [...others, ruleObj];

    const outcome = await runMutation(() => leaveApi.saveEligibility(nextRules));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to save eligibility rule."));
      return;
    }
    toast.success(`Eligibility rule saved for ${ruleObj.leaveType}.`);
    setEligibilityDialog({ open: false, leaveTypeItem: null, initialRule: null });
    reload();
  }

  async function handleSaveUsagePolicy(policyObj) {
    const others = usagePolicies.filter(
      (p) =>
        String(p.leaveType).toLowerCase() !== String(policyObj.leaveType).toLowerCase() &&
        (policyObj.leaveTypeRecordId == null ||
          String(p.leaveTypeRecordId) !== String(policyObj.leaveTypeRecordId))
    );
    const nextPolicies = [...others, policyObj];

    const outcome = await runMutation(() => leaveApi.saveUsagePolicies(nextPolicies));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to save usage & LWP rule."));
      return;
    }
    toast.success(`Usage & LWP policy saved for ${policyObj.leaveType}.`);
    setUsageDialog({ open: false, leaveTypeItem: null, initialPolicy: null });
    reload();
  }

  function openEmployeeLwpHistory(row) {
    const matching = lwpRecords.filter(
      (rec) =>
        Number(rec.userId) === Number(row.userId) &&
        String(rec.leaveType || "").trim().toLowerCase() ===
          String(row.leaveType || "").trim().toLowerCase()
    );
    const displayRecords =
      matching.length > 0
        ? matching
        : lwpRecords.filter((rec) => Number(rec.userId) === Number(row.userId));

    setLwpHistoryDialog({
      open: true,
      title: `LWP History — ${row.userName || `User #${row.userId}`} (${year})`,
      subtitle:
        matching.length > 0
          ? `Exact LWP dates recorded under ${row.leaveType} in ${year}.`
          : `All Leave Without Pay (LWP) dates recorded in ${year}.`,
      records: displayRecords,
    });
  }

  const columns = [
    {
      key: "employee",
      header: "Employee",
      render: (row) => (
        <div className="min-w-[160px]">
          <div className="font-medium text-slate-900">{row.userName || `User #${row.userId}`}</div>
          {row.userEmail && <div className="text-xs text-slate-500">{row.userEmail}</div>}
        </div>
      ),
    },
    {
      key: "leaveType",
      header: "Leave Type",
      render: (row) => (
        <div className="space-y-1">
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <span className="font-medium text-slate-800">{row.leaveType}</span>
            {row.leaveUnit && <Badge tone="neutral">{row.leaveUnit}</Badge>}
          </div>
          <div className="flex items-center justify-center gap-1 flex-wrap">
            {row.payType === "unpaid" ? (
              <Badge tone="danger">Unpaid (LWP)</Badge>
            ) : (
              <Badge tone={row.isEligible ? "success" : "danger"}>
                {row.isEligible ? "Eligible" : "Not Eligible"}
              </Badge>
            )}
            {row.isOverridden && <Badge tone="info">Override</Badge>}
          </div>
        </div>
      ),
    },
    {
      key: "allocatedQuota",
      header: "Allocated",
      render: (row) => {
        if (row.payType === "unpaid" || row.isSyntheticLwpRow) {
          return <span className="text-xs text-slate-500">Unpaid (No Cap)</span>;
        }
        const isUnlimited = Number(row.allocatedQuota) === -1;
        return (
          <div>
            <span className="font-semibold text-slate-900">
              {isUnlimited ? "Unlimited" : formatNumber(row.allocatedQuota)}
            </span>
            {Number(row.carryForward) > 0 && (
              <div className="text-[11px] text-indigo-600">
                +{formatNumber(row.carryForward)} CF
              </div>
            )}
            {row.sourceMode === "prorate" && row.effectiveMonth && (
              <div className="text-[11px] text-slate-500">Prorated ({row.effectiveMonth})</div>
            )}
          </div>
        );
      },
    },
    {
      key: "availed",
      header: "Availed",
      render: (row) =>
        row.payType === "unpaid" || row.isSyntheticLwpRow ? (
          <span className="text-slate-400">—</span>
        ) : (
          <span className="text-slate-700">{formatNumber(row.availed)}</span>
        ),
    },
    {
      key: "closingBalance",
      header: "Remaining",
      render: (row) => {
        if (row.payType === "unpaid" || row.isSyntheticLwpRow) {
          return <Badge tone="neutral">Unpaid</Badge>;
        }
        const isUnlimited = Number(row.allocatedQuota) === -1;
        if (isUnlimited) {
          return <Badge tone="info">Unlimited</Badge>;
        }
        if (!row.isEligible) {
          return <span className="text-xs font-medium text-rose-600">Ineligible</span>;
        }
        const rem = Number(row.closingBalance) || 0;
        const tone = rem > 0 ? "success" : rem === 0 ? "neutral" : "danger";
        return <Badge tone={tone}>{formatNumber(rem)}</Badge>;
      },
    },
    {
      key: "lwpTaken",
      header: "LWP Taken",
      render: (row) => {
        const lwpVal = Number(row.lwpTaken) || 0;
        if (lwpVal <= 0) {
          return <span className="text-xs text-slate-400">0</span>;
        }
        return (
          <button
            type="button"
            onClick={() => openEmployeeLwpHistory(row)}
            className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-900 hover:bg-amber-200 transition-colors cursor-pointer"
            title="Click to see exact LWP dates"
          >
            <span>
              {formatNumber(lwpVal)} {row.leaveUnit || "days"}
            </span>
            <span className="text-[10px] underline">View</span>
          </button>
        );
      },
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: "Actions",
            render: (row) =>
              row.isSyntheticLwpRow ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openEmployeeLwpHistory(row)}
                >
                  View Dates
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setAdjustDialog({ open: true, row })}
                >
                  Adjust
                </Button>
              ),
          },
        ]
      : []),
  ];

  const lwpColumns = [
    {
      key: "employee",
      header: "Employee",
      render: (row) => (
        <div className="min-w-[150px]">
          <div className="font-medium text-slate-900">{row.userName || `User #${row.userId}`}</div>
          {row.userEmail && <div className="text-xs text-slate-500">{row.userEmail}</div>}
        </div>
      ),
    },
    {
      key: "dates",
      header: "LWP Dates",
      render: (row) => (
        <span className="text-sm font-medium text-slate-800 whitespace-nowrap">
          {formatDateRangeDDMMYYYY(row.startDate, row.endDate)}
        </span>
      ),
    },
    {
      key: "leaveType",
      header: "Leave Type",
      render: (row) => <span className="font-medium text-slate-800">{row.leaveType}</span>,
    },
    {
      key: "lwpDays",
      header: "LWP Charged",
      render: (row) => (
        <Badge tone="danger">
          {formatNumber(row.lwpUnits ?? row.lwpDays)} {row.leaveUnit || "days"}
        </Badge>
      ),
    },
    {
      key: "lwpSource",
      header: "Why LWP Applied",
      render: (row) => (
        <Badge tone={lwpSourceTone(row.lwpSource)}>{formatLwpSourceLabel(row.lwpSource)}</Badge>
      ),
    },
    {
      key: "reason",
      header: "Reason / Notes",
      render: (row) => (
        <span className="text-xs text-slate-600 line-clamp-2 max-w-[240px]">
          {row.reason || row.notes || "—"}
        </span>
      ),
    },
    {
      key: "approvedAt",
      header: "Approved On",
      render: (row) => (
        <div className="text-xs text-slate-500 whitespace-nowrap">
          <div>{formatDateDDMMYYYY(row.approvedAt)}</div>
          {row.approvedByName && (
            <div className="text-[11px] text-slate-400">by {row.approvedByName}</div>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full w-full min-w-0 max-w-full gap-4 overflow-hidden">
      {/* Top Toolbar: Tabs + Year + Actions */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3">
        <nav className="flex items-center space-x-6">
          <button
            type="button"
            className={`pb-2 text-sm font-semibold transition-colors border-b-2 ${
              activeTab === "balances"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("balances")}
          >
            Employee Leave Balances ({allAllocationRows.length})
          </button>

          <button
            type="button"
            className={`pb-2 text-sm font-semibold transition-colors border-b-2 ${
              activeTab === "lwp"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("lwp")}
          >
            LWP History ({lwpRecords.length})
          </button>

          <button
            type="button"
            className={`pb-2 text-sm font-semibold transition-colors border-b-2 ${
              activeTab === "eligibility"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("eligibility")}
          >
            Eligibility & Usage Rules ({leaveTypes.length})
          </button>

          {canManage && (
            <button
              type="button"
              className={`pb-2 text-sm font-semibold transition-colors border-b-2 ${
                activeTab === "carry-forward"
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-700"
              }`}
              onClick={() => setActiveTab("carry-forward")}
            >
              Year-End Carry Forward
            </button>
          )}
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <div className="w-28">
            <Select
              id="alloc-year"
              aria-label="Allocation Year"
              value={String(year)}
              options={yearOptions}
              onChange={(e) => setYear(Number(e.target.value))}
            />
          </div>

          <Link to={`/leave/requests?tab=team&year=${year}`}>
            <Button variant="secondary">Team Calendar &amp; Report</Button>
          </Link>

          {canManage && (
            <>
              <Button variant="secondary" onClick={() => setInitDialogOpen(true)}>
                Initialize Year
              </Button>
              <Button variant="secondary" onClick={() => setBulkDialogOpen(true)}>
                Mid-Year Bulk Setup
              </Button>
              <Button
                variant="primary"
                onClick={() => setAdjustDialog({ open: true, row: null })}
              >
                + Adjust / Add
              </Button>
            </>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading leave allocations..." />
      ) : activeTab === "balances" ? (
        <div className="flex flex-col flex-1 min-h-0 gap-4 overflow-hidden">
          {/* Filters */}
          <div className="shrink-0 bg-white rounded-lg border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search employee, email, leave type..."
            />
            <Select
              value={userFilter}
              options={userFilterOptions}
              onChange={(e) => setUserFilter(e.target.value)}
            />
            <Select
              value={leaveTypeFilter}
              options={leaveTypeFilterOptions}
              onChange={(e) => setLeaveTypeFilter(e.target.value)}
            />
            <Select
              value={eligibilityFilter}
              options={[
                { value: "all", label: "All Eligibility States" },
                { value: "eligible", label: "Eligible Only" },
                { value: "ineligible", label: "Ineligible Only" },
              ]}
              onChange={(e) => setEligibilityFilter(e.target.value)}
            />
          </div>

          {allAllocationRows.length === 0 ? (
            <EmptyState
              title={`No Leave Balances Initialized for ${year}`}
              description="Run Initialize Year to assign annual or prorated quotas based on Leave Balance & Types and Eligibility Rules, or use Mid-Year Bulk Setup if onboarding mid-year."
              action={
                canManage ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="primary" onClick={() => setInitDialogOpen(true)}>
                      Initialize {year} Balances
                    </Button>
                    <Button variant="secondary" onClick={() => setBulkDialogOpen(true)}>
                      Mid-Year Bulk Setup
                    </Button>
                  </div>
                ) : null
              }
            />
          ) : filteredBalances.length === 0 ? (
            <EmptyState
              title="No matching balances"
              description="Try clearing one of the filters to view employee leave allocations."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setUserFilter("all");
                    setLeaveTypeFilter("all");
                    setEligibilityFilter("all");
                  }}
                >
                  Clear Filters
                </Button>
              }
            />
          ) : (
            <DataTable
              columns={columns}
              rows={filteredBalances}
              rowKey="id"
              className="flex-1 min-h-0"
            />
          )}
        </div>
      ) : activeTab === "lwp" ? (
        <div className="flex flex-col flex-1 min-h-0 gap-4 overflow-hidden">
          {/* LWP Filters & Summary */}
          <div className="shrink-0 bg-white rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search employee, date, reason..."
              />
              <Select
                value={userFilter}
                options={userFilterOptions}
                onChange={(e) => setUserFilter(e.target.value)}
              />
              <Select
                value={leaveTypeFilter}
                options={leaveTypeFilterOptions}
                onChange={(e) => setLeaveTypeFilter(e.target.value)}
              />
              <Select
                value={lwpSourceFilter}
                options={[
                  { value: "all", label: "All LWP Reasons" },
                  { value: "direct_lwp", label: "Direct Unpaid Leave" },
                  { value: "monthly_limit_overflow", label: "Monthly Limit Exceeded" },
                  { value: "balance_exhausted", label: "Paid Balance Exhausted" },
                ]}
                onChange={(e) => setLwpSourceFilter(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-1 border-t border-slate-100">
              <span>
                Showing <strong>{filteredLwpRecords.length}</strong> LWP entry(s) in{" "}
                <strong>{year}</strong>
              </span>
              <span className="font-semibold text-rose-700">
                Total LWP Days: {formatNumber(filteredLwpTotalDays)} day(s)
              </span>
            </div>
          </div>

          {lwpRecords.length === 0 ? (
            <EmptyState
              title={`No Leave Without Pay Records for ${year}`}
              description="When employees take Unpaid (LWP) leaves or exceed paid monthly limits/balances, exact dates and counts are logged here."
            />
          ) : filteredLwpRecords.length === 0 ? (
            <EmptyState
              title="No matching LWP entries"
              description="Try clearing one of the filters to view recorded LWP leaves."
              action={
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setUserFilter("all");
                    setLeaveTypeFilter("all");
                    setLwpSourceFilter("all");
                  }}
                >
                  Clear Filters
                </Button>
              }
            />
          ) : (
            <DataTable
              columns={lwpColumns}
              rows={filteredLwpRecords}
              rowKey="id"
              className="flex-1 min-h-0"
            />
          )}
        </div>
      ) : activeTab === "carry-forward" ? (
        <CarryForwardTab
          key={
            urlTab === "carry-forward" && Number.isFinite(urlYear) && urlYear >= 2021
              ? urlYear
              : year + 1
          }
          defaultToYear={
            urlTab === "carry-forward" && Number.isFinite(urlYear) && urlYear >= 2021
              ? urlYear
              : year + 1
          }
          isSuperAdmin={isSuperAdmin}
          onExecuted={(executedToYear) => {
            setYear(executedToYear);
            reload();
          }}
        />
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1 pb-4">
          <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-4 py-3 text-sm text-indigo-900">
            Configure who is eligible for each leave type using any employee profile column (for
            example Gender, Staff Type, Department, Center, or Role). Conditional rules work
            automatically during year initialization and when employees apply for leave.
          </div>

          {leaveTypes.length === 0 ? (
            <EmptyState
              title="No Leave Types Found"
              description="Add leave types inside Leave Balance & Types first so you can configure eligibility and allocations."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {leaveTypes.map((lt) => {
                const rule = lt.eligibilityRule || {
                  leaveType: lt.leaveType,
                  leaveTypeRecordId: lt.recordId,
                  eligibilityMode: "all",
                  combinator: "AND",
                  conditions: [],
                };
                const isConditional = rule.eligibilityMode === "conditions";
                const usagePolicy = {
                  leaveType: lt.leaveType,
                  leaveTypeRecordId: lt.recordId,
                  leaveCategory: lt.leaveCategory || "regular",
                  payType: lt.payType || "paid",
                  usageCapMode: "full_balance",
                  quotaResetMode: "annual_pool",
                  overflowPolicy: "block",
                  reasonMode: "optional",
                  reasonRequiredAfterDays: 2,
                  noticeMode: "by_duration",
                  noticeThresholdDays: 6,
                  noticeDaysNormal: 2,
                  noticeDaysLong: 7,
                  noticeAction: "warn",
                  noticeMessageTemplate: null,
                  ...(lt.usagePolicy || {}),
                };
                const isSpecial = (lt.leaveCategory || usagePolicy.leaveCategory) === "special";
                const isUnpaid = (lt.payType || usagePolicy.payType) === "unpaid";
                const capLabel =
                  usagePolicy.usageCapMode === "monthly_limit"
                    ? "Monthly Cap (Accrual)"
                    : "Full Balance Allowed";
                const isAutoLwp = usagePolicy.overflowPolicy === "convert_to_lwp";
                const reasonLabel =
                  usagePolicy.reasonMode === "always_required"
                    ? "Reason: Mandatory"
                    : usagePolicy.reasonMode === "above_days"
                      ? `Reason: Mandatory > ${usagePolicy.reasonRequiredAfterDays ?? 2}d`
                      : "Reason: Optional";
                const noticeLabel =
                  usagePolicy.noticeMode === "none"
                    ? "Notice: None"
                    : usagePolicy.noticeMode === "fixed"
                      ? `Notice: ${usagePolicy.noticeDaysNormal ?? 0}d (${usagePolicy.noticeAction === "block" ? "Block" : "Warn"})`
                      : `Notice: ≤${usagePolicy.noticeThresholdDays ?? 6}d→${usagePolicy.noticeDaysNormal ?? 2}d / >${usagePolicy.noticeThresholdDays ?? 6}d→${usagePolicy.noticeDaysLong ?? 7}d (${usagePolicy.noticeAction === "block" ? "Block" : "Warn"})`;

                return (
                  <div
                    key={lt.recordId || lt.leaveType}
                    className="bg-white rounded-lg border border-slate-200 p-5 flex flex-col justify-between gap-4 shadow-sm"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-semibold text-slate-900">{lt.leaveType}</h3>
                            <Badge tone={isUnpaid ? "danger" : "success"}>
                              {isUnpaid ? "Unpaid (LWP)" : "Paid"}
                            </Badge>
                            <Badge tone={isSpecial ? "warning" : "neutral"}>
                              {isSpecial ? "Special / Event" : "Regular"}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Annual Quota:{" "}
                            <span className="font-medium text-slate-700">
                              {Number(lt.balance) === -1
                                ? "Unlimited"
                                : `${lt.balance ?? 0} ${lt.leaveUnit || "Days"}`}
                            </span>
                            {lt.accrualFrequency && (
                              <>
                                {" · "}Accrual:{" "}
                                <span className="font-medium text-slate-700">
                                  {lt.accrualFrequency}
                                  {lt.accrualFrequency === "monthly" && lt.accrualAmount > 0
                                    ? ` (${lt.accrualAmount}${
                                        lt.finalAccrualMonth && lt.finalAccrualAmount != null
                                          ? `, ${lt.finalAccrualMonth}: ${lt.finalAccrualAmount}`
                                          : ""
                                      })`
                                    : ""}
                                </span>
                              </>
                            )}
                            {lt.carryForward && (
                              <>
                                {" · "}Carry Forward:{" "}
                                <span className="font-medium text-slate-700">Yes</span>
                              </>
                            )}
                          </p>
                        </div>

                        <Badge tone={isConditional ? "info" : "success"}>
                          {isConditional ? "Conditional" : "All Employees"}
                        </Badge>
                      </div>

                      <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                        {summarizeConditions(rule)}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isUnpaid ? (
                          <Badge tone="danger">Logs Directly to LWP</Badge>
                        ) : (
                          <>
                            <Badge
                              tone={usagePolicy.usageCapMode === "full_balance" ? "neutral" : "info"}
                            >
                              {capLabel}
                            </Badge>
                            {usagePolicy.quotaResetMode === "monthly_allowance" && (
                              <Badge tone="neutral">Resets Monthly</Badge>
                            )}
                            <Badge tone={isAutoLwp ? "warning" : "neutral"}>
                              {isAutoLwp ? "Excess -> Auto LWP" : "Excess -> Blocked"}
                            </Badge>
                          </>
                        )}
                        <Badge tone={usagePolicy.reasonMode === "optional" ? "neutral" : "info"}>
                          {reasonLabel}
                        </Badge>
                        <Badge
                          tone={
                            usagePolicy.noticeMode === "none"
                              ? "neutral"
                              : usagePolicy.noticeAction === "block"
                                ? "danger"
                                : "info"
                          }
                        >
                          {noticeLabel}
                        </Badge>
                        <Badge tone={usagePolicy.sandwichEnabled !== false ? "info" : "neutral"}>
                          {usagePolicy.sandwichEnabled !== false
                            ? "Sandwich: Follows Global"
                            : "Sandwich: Exempt"}
                        </Badge>
                        {!isUnpaid && lt.carryForward && (
                          <Badge tone="success">
                            {usagePolicy.maxCarryForward != null
                              ? `Max CF: ${formatNumber(usagePolicy.maxCarryForward)}`
                              : "CF: Unlimited"}
                            {usagePolicy.maxAccumulationCap != null
                              ? ` · Cap: ${formatNumber(usagePolicy.maxAccumulationCap)}`
                              : ""}
                          </Badge>
                        )}
                        {usagePolicy.scheduledPolicy?.effectiveFromYear && (
                          <Badge tone="warning">
                            Scheduled ({usagePolicy.scheduledPolicy.effectiveFromYear}+)
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-xs font-medium text-slate-600">
                        Matches{" "}
                        <span className="text-slate-900 font-semibold">{lt.eligibleCount}</span> of{" "}
                        {lt.totalActiveUsers} active employees
                      </span>

                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setUsageDialog({
                                open: true,
                                leaveTypeItem: lt,
                                initialPolicy: usagePolicy,
                              })
                            }
                          >
                            Usage & LWP Rules
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() =>
                              setEligibilityDialog({
                                open: true,
                                leaveTypeItem: lt,
                                initialRule: rule,
                              })
                            }
                          >
                            Configure Eligibility
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Dialogs */}
      {initDialogOpen && (
        <InitializeBalancesDialog
          open={initDialogOpen}
          year={year}
          leaveTypes={leaveTypes}
          users={users}
          onClose={() => setInitDialogOpen(false)}
          onInitialize={handleInitialize}
          saving={saving}
        />
      )}

      {bulkDialogOpen && (
        <MidYearBulkDialog
          open={bulkDialogOpen}
          year={year}
          leaveTypes={leaveTypes}
          users={users}
          balances={balances}
          onClose={() => setBulkDialogOpen(false)}
          onSaveBulk={handleSaveBulk}
          saving={saving}
        />
      )}

      {adjustDialog.open && (
        <AdjustBalanceDialog
          open={adjustDialog.open}
          row={adjustDialog.row}
          year={year}
          users={users}
          leaveTypes={leaveTypes}
          onClose={() => setAdjustDialog({ open: false, row: null })}
          onSave={handleSaveAdjust}
          saving={saving}
        />
      )}

      {eligibilityDialog.open && (
        <EligibilityRuleDialog
          open={eligibilityDialog.open}
          leaveTypeItem={eligibilityDialog.leaveTypeItem}
          initialRule={eligibilityDialog.initialRule}
          onClose={() =>
            setEligibilityDialog({ open: false, leaveTypeItem: null, initialRule: null })
          }
          onSave={handleSaveEligibility}
          saving={saving}
        />
      )}

      {usageDialog.open && (
        <UsagePolicyDialog
          open={usageDialog.open}
          leaveTypeItem={usageDialog.leaveTypeItem}
          initialPolicy={usageDialog.initialPolicy}
          onClose={() =>
            setUsageDialog({ open: false, leaveTypeItem: null, initialPolicy: null })
          }
          onSave={handleSaveUsagePolicy}
          saving={saving}
        />
      )}

      {lwpHistoryDialog.open && (
        <LwpHistoryModal
          open={lwpHistoryDialog.open}
          title={lwpHistoryDialog.title}
          subtitle={lwpHistoryDialog.subtitle}
          records={lwpHistoryDialog.records}
          onClose={() =>
            setLwpHistoryDialog({ open: false, title: "", subtitle: "", records: [] })
          }
        />
      )}
    </div>
  );
}
