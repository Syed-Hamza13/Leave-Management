import { useMemo, useState } from "react";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import ConfirmDialog from "../../components/ui/ConfirmDialog.jsx";
import DataTable from "../../components/ui/DataTable.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import SearchInput from "../../components/ui/SearchInput.jsx";
import Select from "../../components/ui/Select.jsx";
import TextInput from "../../components/ui/TextInput.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { formatDateDDMMYYYY } from "../../lib/dates.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";

function fmtNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export default function CarryForwardTab({
  defaultToYear,
  isSuperAdmin,
  onExecuted,
}) {
  const toast = useToast();
  const [toYear, setToYear] = useState(defaultToYear);
  const fromYear = toYear - 1;

  const [search, setSearch] = useState("");
  const [leaveTypeFilter, setLeaveTypeFilter] = useState("all");
  const [onlyNonZero, setOnlyNonZero] = useState(false);
  const [overrides, setOverrides] = useState({}); // pairKey -> string value
  const [notes, setNotes] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const {
    data: previewRes,
    loading,
    reload,
  } = useAsyncData(
    `leave-cf-preview-${fromYear}-${toYear}`,
    () => leaveApi.previewCarryForward({ fromYear, toYear })
  );

  const { run: runExecute, pending: executing } = useMutation();

  const preview = previewRes?.data || {};
  const policySummary = useMemo(() => preview.policySummary || [], [preview.policySummary]);
  const items = useMemo(() => preview.items || [], [preview.items]);
  const existingRun = preview.existingRun || null;
  const pendingRequestsInFromYear = Number(preview.pendingRequestsInFromYear ?? 0);

  const transitionOptions = useMemo(() => {
    const base = new Date().getFullYear();
    const ys = Array.from(new Set([base - 1, base, base + 1, base + 2, toYear])).sort(
      (a, b) => a - b
    );
    return ys
      .filter((y) => y >= 2021)
      .map((y) => ({
        value: String(y),
        label: `${y - 1} → ${y}`,
      }));
  }, [toYear]);

  const leaveTypeOptions = useMemo(() => {
    const names = Array.from(new Set(items.map((i) => i.leaveType).filter(Boolean)));
    return [
      { value: "all", label: "All Leave Types" },
      ...names.map((n) => ({ value: n, label: n })),
    ];
  }, [items]);

  const enrichedItems = useMemo(() => {
    return items.map((item) => {
      const hasOverride = Object.prototype.hasOwnProperty.call(overrides, item.key);
      let carriedForward = item.carriedForward;
      if (hasOverride) {
        const parsed = Number(overrides[item.key]);
        if (Number.isFinite(parsed)) {
          carriedForward = Math.max(0, Math.min(item.previousRemaining, parsed));
        }
      }
      const dissolvedAmount = Math.max(
        0,
        Number((item.previousRemaining - carriedForward).toFixed(2))
      );
      const newClosingBalance =
        Number(item.newAllocatedQuota) < 0
          ? -1
          : Math.max(
              0,
              Number(
                (
                  Number(item.newAllocatedQuota) +
                  carriedForward -
                  Number(item.toYearAvailed || 0)
                ).toFixed(2)
              )
            );
      return {
        ...item,
        effectiveCarriedForward: carriedForward,
        effectiveDissolved: dissolvedAmount,
        effectiveNewClosingBalance: newClosingBalance,
        isEdited: hasOverride,
      };
    });
  }, [items, overrides]);

  const liveTotals = useMemo(() => {
    let totalPrev = 0;
    let totalCf = 0;
    let totalDissolved = 0;
    for (const row of enrichedItems) {
      totalPrev += Number(row.previousRemaining || 0);
      totalCf += Number(row.effectiveCarriedForward || 0);
      totalDissolved += Number(row.effectiveDissolved || 0);
    }
    return {
      totalPrev: Number(totalPrev.toFixed(2)),
      totalCf: Number(totalCf.toFixed(2)),
      totalDissolved: Number(totalDissolved.toFixed(2)),
    };
  }, [enrichedItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedItems.filter((row) => {
      if (leaveTypeFilter !== "all" && row.leaveType !== leaveTypeFilter) return false;
      if (
        onlyNonZero &&
        row.previousRemaining === 0 &&
        row.effectiveCarriedForward === 0 &&
        row.effectiveDissolved === 0
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (row.userName || "").toLowerCase().includes(q) ||
        (row.userEmail || "").toLowerCase().includes(q) ||
        (row.leaveType || "").toLowerCase().includes(q)
      );
    });
  }, [enrichedItems, search, leaveTypeFilter, onlyNonZero]);

  async function handleExecuteRollover() {
    const overrideList = Object.entries(overrides)
      .map(([pairKey, val]) => {
        const match = items.find((i) => i.key === pairKey);
        if (!match) return null;
        const n = Number(val);
        if (!Number.isFinite(n)) return null;
        return {
          userId: match.userId,
          leaveType: match.leaveType,
          carriedForward: Math.max(0, Math.min(match.previousRemaining, n)),
        };
      })
      .filter(Boolean);

    const outcome = await runExecute(() =>
      leaveApi.executeCarryForward({
        fromYear,
        toYear,
        notes: notes.trim(),
        overrides: overrideList,
      })
    );

    setConfirmOpen(false);
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to execute Year-End Carry Forward."));
      return;
    }

    toast.success(`Year-End Carry Forward (${fromYear} → ${toYear}) applied successfully.`);
    setOverrides({});
    await reload();
    if (onExecuted) onExecuted(toYear);
  }

  const columns = [
    {
      key: "employee",
      header: "Employee",
      render: (row) => (
        <div className="min-w-[150px]">
          <div className="font-medium text-slate-900">{row.userName}</div>
          {row.userEmail && <div className="text-xs text-slate-500">{row.userEmail}</div>}
        </div>
      ),
    },
    {
      key: "leaveType",
      header: "Leave Type",
      render: (row) => (
        <div className="space-y-0.5 min-w-[140px]">
          <div className="font-medium text-slate-800">{row.leaveType}</div>
          <div className="text-[11px] text-slate-500">
            {row.allowsCarryForward
              ? [
                  row.maxCarryForwardLimit != null
                    ? `Max CF: ${fmtNum(row.maxCarryForwardLimit)}`
                    : "No CF limit",
                  row.maxAccumulationCap != null
                    ? `Cap: ${fmtNum(row.maxAccumulationCap)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "CF Off (dissolves)"}
          </div>
        </div>
      ),
    },
    {
      key: "previousRemaining",
      header: `${fromYear} Remaining`,
      render: (row) => (
        <span className="font-semibold text-slate-700">
          {fmtNum(row.previousRemaining)} {row.leaveUnit}
        </span>
      ),
    },
    {
      key: "carriedForward",
      header: "Carry Forward",
      render: (row) =>
        isSuperAdmin ? (
          <div className="flex items-center justify-center gap-1.5">
            <input
              type="number"
              min={0}
              max={row.previousRemaining}
              step="0.5"
              value={
                Object.prototype.hasOwnProperty.call(overrides, row.key)
                  ? overrides[row.key]
                  : String(row.carriedForward)
              }
              onChange={(e) =>
                setOverrides((prev) => ({
                  ...prev,
                  [row.key]: e.target.value,
                }))
              }
              aria-label={`Carry forward for ${row.userName} ${row.leaveType}`}
              className={`w-20 rounded border px-2 py-1 text-center text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                row.isEdited
                  ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                  : "border-slate-300 bg-white text-slate-900"
              }`}
            />
          </div>
        ) : (
          <span className="font-semibold text-emerald-700">
            {fmtNum(row.effectiveCarriedForward)} {row.leaveUnit}
          </span>
        ),
    },
    {
      key: "dissolved",
      header: "Will Dissolve",
      render: (row) => (
        <Badge tone={row.effectiveDissolved > 0 ? "warning" : "neutral"}>
          {fmtNum(row.effectiveDissolved)} {row.leaveUnit}
        </Badge>
      ),
    },
    {
      key: "newAllocatedQuota",
      header: `${toYear} Quota`,
      render: (row) => (
        <span className="text-slate-700 font-medium">
          {row.newAllocatedQuota < 0
            ? "Unlimited"
            : `${fmtNum(row.newAllocatedQuota)} ${row.leaveUnit}`}
        </span>
      ),
    },
    {
      key: "newClosingBalance",
      header: `${toYear} New Total`,
      render: (row) => (
        <Badge tone="success">
          {row.effectiveNewClosingBalance < 0
            ? "Unlimited"
            : `${fmtNum(row.effectiveNewClosingBalance)} ${row.leaveUnit}`}
        </Badge>
      ),
    },
  ];

  if (loading) {
    return <LoadingState label={`Calculating ${fromYear} → ${toYear} Carry Forward preview...`} />;
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3 overflow-hidden">
      {/* Rollover Control Header */}
      <div className="shrink-0 bg-white rounded-lg border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-40">
              <Select
                id="cf-transition-year"
                label="Rollover Year"
                value={String(toYear)}
                options={transitionOptions}
                onChange={(e) => {
                  setToYear(Number(e.target.value));
                  setOverrides({});
                }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs pt-4">
              <Badge tone="neutral">
                {fromYear} Unused: {fmtNum(liveTotals.totalPrev)}
              </Badge>
              <Badge tone="success">
                Carry Forward: {fmtNum(liveTotals.totalCf)}
              </Badge>
              <Badge tone={liveTotals.totalDissolved > 0 ? "warning" : "neutral"}>
                Dissolving: {fmtNum(liveTotals.totalDissolved)}
              </Badge>
              <Badge tone="info">
                Mode:{" "}
                {preview.executionMode === "automatic"
                  ? "Automatic"
                  : "Super Admin Approval"}
              </Badge>
              {existingRun?.status === "completed" && (
                <Badge tone="success">
                  Executed {formatDateDDMMYYYY(existingRun.executedAt)}
                </Badge>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin ? (
              <Button
                variant="primary"
                disabled={items.length === 0 || executing}
                onClick={() => setConfirmOpen(true)}
              >
                {existingRun?.status === "completed"
                  ? `Re-apply Carry Forward (${fromYear} → ${toYear})`
                  : `Approve & Execute (${fromYear} → ${toYear})`}
              </Button>
            ) : (
              <Badge tone="warning">Super Admin approval required to execute</Badge>
            )}
          </div>
        </div>

        {/* Effective Policy Summary for Target Year */}
        {policySummary.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
            <span className="font-semibold text-slate-600">{toYear} Rules:</span>
            {policySummary.map((p) => (
              <span
                key={p.leaveType}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700"
              >
                <span className="font-medium">{p.leaveType}:</span>
                {p.allowsCarryForward ? (
                  <span>
                    Max CF {p.maxCarryForward != null ? fmtNum(p.maxCarryForward) : "Unlimited"}
                    {p.maxAccumulationCap != null
                      ? ` / Cap ${fmtNum(p.maxAccumulationCap)}`
                      : ""}
                  </span>
                ) : (
                  <span className="text-amber-700">Dissolves (No CF)</span>
                )}
                {p.isScheduledRuleApplied && (
                  <Badge tone="info">Scheduled {p.appliedFromYear}+</Badge>
                )}
              </span>
            ))}
          </div>
        )}

        {/* Warnings */}
        {pendingRequestsInFromYear > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Warning:</strong> There {pendingRequestsInFromYear === 1 ? "is" : "are"}{" "}
            <strong>{pendingRequestsInFromYear}</strong> Pending Approval leave request(s) in{" "}
            <strong>{fromYear}</strong>. Consider approving or rejecting them before finalizing{" "}
            {fromYear} → {toYear} balances.
          </div>
        )}

        {/* Search & Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <SearchInput
            id="cf-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee or leave type..."
          />
          <Select
            id="cf-leave-type"
            aria-label="Filter leave type"
            value={leaveTypeFilter}
            options={leaveTypeOptions}
            onChange={(e) => setLeaveTypeFilter(e.target.value)}
          />
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none px-2">
            <input
              type="checkbox"
              checked={onlyNonZero}
              onChange={(e) => setOnlyNonZero(e.target.checked)}
              className="h-4 w-4 accent-indigo-600 rounded"
            />
            Show only rows with {fromYear} unused balance
          </label>
        </div>
      </div>

      {/* Preview Table (Only Table Scrolls) */}
      {filteredItems.length === 0 ? (
        <EmptyState
          title="No Carry Forward Preview Entries"
          description={`No active leave balance entries found for ${fromYear} → ${toYear} matching your filters.`}
        />
      ) : (
        <DataTable
          columns={columns}
          rows={filteredItems}
          rowKey="key"
          className="flex-1 min-h-0"
        />
      )}

      {/* Super Admin Execute Confirmation */}
      {confirmOpen && (
        <ConfirmDialog
          open={confirmOpen}
          title={`Execute Carry Forward (${fromYear} → ${toYear})`}
          message={`This will initialize/update ${toYear} employee balances with ${fmtNum(
            liveTotals.totalCf
          )} carried-forward unit(s) and dissolve ${fmtNum(
            liveTotals.totalDissolved
          )} excess unit(s) across ${preview.summary?.totalEmployees ?? 0} employee(s).`}
          detail={
            <div className="mt-2">
              <TextInput
                id="cf-execute-notes"
                label="Rollover Audit Notes (Optional)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={`e.g. Approved ${fromYear} → ${toYear} carry forward after HR review`}
                maxLength={500}
              />
            </div>
          }
          confirmLabel={
            existingRun?.status === "completed"
              ? "Re-apply Carry Forward"
              : "Approve & Execute"
          }
          confirmVariant="primary"
          loading={executing}
          onConfirm={handleExecuteRollover}
          onClose={() => !executing && setConfirmOpen(false)}
        />
      )}
    </div>
  );
}
