import { useMemo, useState } from "react";

import Button from "../../components/ui/Button.jsx";
import Checkbox from "../../components/ui/Checkbox.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Select from "../../components/ui/Select.jsx";
import { MONTH_OPTIONS } from "../../components/ui/calendarOptions.js";

function estimateProrated(lt, effectiveMonth) {
  const full = Number(lt.balance ?? 0);
  if (full < 0) return "Unlimited";
  const monthIdx =
    MONTH_OPTIONS.findIndex((m) => m.value === effectiveMonth) + 1 || 1;
  if (monthIdx <= 1) return full;

  if (lt.accrualFrequency === "monthly" && Number(lt.accrualAmount) > 0) {
    const startIdx =
      MONTH_OPTIONS.findIndex((m) => m.value === lt.accrualStartMonth) + 1 || 1;
    const endIdx =
      MONTH_OPTIONS.findIndex((m) => m.value === lt.accrualEndMonth) + 1 || 12;
    const effectiveStart = Math.max(monthIdx, startIdx);
    const months = effectiveStart <= endIdx ? endIdx - effectiveStart + 1 : 0;
    let total = months * Number(lt.accrualAmount);
    if (lt.finalAccrualMonth && lt.finalAccrualAmount !== null) {
      const finalIdx =
        MONTH_OPTIONS.findIndex((m) => m.value === lt.finalAccrualMonth) + 1 || 0;
      if (finalIdx >= monthIdx) total += Number(lt.finalAccrualAmount);
    }
    if (full > 0) total = Math.min(full, total);
    return Math.round(total * 100) / 100;
  }

  const remaining = Math.max(1, 12 - monthIdx + 1);
  const raw = (full * remaining) / 12;
  return lt.leaveUnit === "days"
    ? Math.round(raw * 2) / 2
    : Math.round(raw * 100) / 100;
}

/**
 * Bulk-initializes or syncs per-user leave allocations across eligible users
 * with full-year or mid-year prorated quotas.
 */
export default function InitializeBalancesDialog({
  open,
  year,
  leaveTypes = [],
  users = [],
  onClose,
  onInitialize,
  saving,
}) {
  const [mode, setMode] = useState("full");
  const [effectiveMonth, setEffectiveMonth] = useState(
    MONTH_OPTIONS[new Date().getMonth()]?.value || "January"
  );
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [syncIneligible, setSyncIneligible] = useState(true);
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [selectedTypes, setSelectedTypes] = useState(() =>
    leaveTypes
      .filter((lt) => lt.leaveCategory !== "special" && lt.payType !== "unpaid")
      .map((lt) => lt.leaveType)
  );

  const previewRows = useMemo(
    () =>
      leaveTypes
        .filter((lt) => selectedTypes.includes(lt.leaveType))
        .map((lt) => ({
          ...lt,
          computed:
            mode === "prorate"
              ? estimateProrated(lt, effectiveMonth)
              : lt.balance < 0
                ? "Unlimited"
                : lt.balance,
        })),
    [leaveTypes, selectedTypes, mode, effectiveMonth]
  );

  function toggleType(name) {
    setSelectedTypes((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  }

  function toggleUser(id) {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function handleSubmit(e) {
    e.preventDefault();
    const includeSpecial = selectedTypes.some(
      (name) => leaveTypes.find((lt) => lt.leaveType === name)?.leaveCategory === "special"
    );
    onInitialize({
      year,
      mode,
      effectiveMonth,
      userIds: selectedUserIds.length > 0 ? selectedUserIds : null,
      leaveTypesFilter: selectedTypes.length > 0 ? selectedTypes : null,
      includeSpecial,
      overwriteExisting,
      syncIneligible,
    });
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={`Initialize / Assign Leave Balances (${year})`}
      description="Automatically create balance records for eligible employees based on your Leave Balance & Types and Eligibility Rules."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 ${
              mode === "full"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="initMode"
              checked={mode === "full"}
              onChange={() => setMode("full")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">Full Annual Quota</p>
              <p className="text-xs text-ink-soft">
                Assign full configured balance for each leave type.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 ${
              mode === "prorate"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="initMode"
              checked={mode === "prorate"}
              onChange={() => setMode("prorate")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">Mid-Year Prorated Quota</p>
              <p className="text-xs text-ink-soft">
                Calculate remaining quota from an effective start month using accrual settings.
              </p>
            </div>
          </label>
        </div>

        {mode === "prorate" ? (
          <Select
            id="effective-start-month"
            label="Effective Start Month (Onboarding / Go-live Month)"
            value={effectiveMonth}
            options={MONTH_OPTIONS}
            onChange={(e) => setEffectiveMonth(e.target.value)}
          />
        ) : null}

        <div className="space-y-2 rounded-card border border-line bg-surface-sunken p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-ink-soft">
            Leave Types & Quota Preview
          </p>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {leaveTypes.map((lt) => {
              const checked = selectedTypes.includes(lt.leaveType);
              const previewItem = previewRows.find((r) => r.leaveType === lt.leaveType);
              return (
                <label
                  key={lt.leaveType}
                  className="flex cursor-pointer items-center justify-between gap-2 rounded border border-line bg-surface px-3 py-1.5 text-xs"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleType(lt.leaveType)}
                      className="h-3.5 w-3.5 accent-indigo-600"
                    />
                    <span className="font-medium text-ink">{lt.leaveType}</span>
                    {lt.payType === "unpaid" && (
                      <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                        Unpaid (LWP)
                      </span>
                    )}
                    {lt.leaveCategory === "special" && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                        Special
                      </span>
                    )}
                    <span className="text-ink-muted">
                      ({lt.eligibleCount}/{lt.totalActiveUsers} eligible)
                    </span>
                  </span>
                  <span className="font-semibold text-indigo-700">
                    {checked && previewItem
                      ? `${previewItem.computed} ${lt.leaveUnit}`
                      : "Skipped"}
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 rounded-card border border-line bg-surface p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-ink">
              Target Employees ({selectedUserIds.length === 0 ? "All active users" : `${selectedUserIds.length} selected`})
            </p>
            {selectedUserIds.length > 0 ? (
              <button
                type="button"
                className="text-xs text-brand hover:underline"
                onClick={() => setSelectedUserIds([])}
              >
                Select all
              </button>
            ) : null}
          </div>
          <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
            {users.map((u) => {
              const selected = selectedUserIds.includes(u.id);
              return (
                <button
                  type="button"
                  key={u.id}
                  onClick={() => toggleUser(u.id)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                    selected
                      ? "border-indigo-400 bg-indigo-100 font-semibold text-indigo-800"
                      : "border-line bg-surface-sunken text-ink-soft hover:bg-surface"
                  }`}
                >
                  {selected ? "✓ " : ""}
                  {u.fullName}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Checkbox
            id="overwrite-existing"
            label="Overwrite allocated quota for already-initialized rows"
            checked={overwriteExisting}
            onChange={(e) => setOverwriteExisting(e.target.checked)}
          />
          <Checkbox
            id="sync-ineligible"
            label="Sync eligibility (mark users who no longer match rules as excluded)"
            checked={syncIneligible}
            onChange={(e) => setSyncIneligible(e.target.checked)}
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={selectedTypes.length === 0}>
            Initialize Leave Balances
          </Button>
        </div>
      </form>
    </Modal>
  );
}
