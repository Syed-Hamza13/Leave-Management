import { useState } from "react";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import Modal from "../../components/ui/Modal.jsx";

export default function UsagePolicyDialog({
  open,
  leaveTypeItem,
  initialPolicy,
  onClose,
  onSave,
  saving,
}) {
  const lt = leaveTypeItem || {};
  const unit = lt.leaveUnit || "days";
  const hasCatalogMonthly =
    lt.accrualFrequency === "monthly" && Number(lt.accrualAmount) > 0;

  const [usageCapMode, setUsageCapMode] = useState(
    initialPolicy?.usageCapMode === "monthly_limit" ? "monthly_limit" : "full_balance"
  );
  const [quotaResetMode, setQuotaResetMode] = useState(
    initialPolicy?.quotaResetMode || "annual_pool"
  );
  const [overflowPolicy, setOverflowPolicy] = useState(
    initialPolicy?.overflowPolicy || "block"
  );

  function handleSubmit(e) {
    e.preventDefault();
    onSave({
      leaveType: lt.leaveType,
      leaveTypeRecordId: lt.recordId ?? null,
      usageCapMode,
      quotaResetMode,
      overflowPolicy,
    });
  }

  const catalogScheduleSummary = hasCatalogMonthly
    ? `${lt.accrualAmount} ${unit}/month (${lt.accrualStartMonth || "Jan"}–${lt.accrualEndMonth || "Dec"})${
        lt.finalAccrualMonth && lt.finalAccrualAmount != null
          ? `, then ${lt.finalAccrualAmount} ${unit} in ${lt.finalAccrualMonth}`
          : ""
      }`
    : `${lt.balance ?? 0} ${unit} (${lt.accrualFrequency || "yearly"})`;

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={`Usage & LWP Rules — ${lt.leaveType || ""}`}
      description="Control monthly usage caps, continuous usage vs monthly limits, and automatic conversion to Leave Without Pay (LWP)."
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-5">
        {/* Read-only Catalog Summary from Leave Balance & Types */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-slate-700">
              Catalog Settings (from Leave Balance & Types)
            </span>
            <Badge tone="neutral">{unit}</Badge>
          </div>
          <p className="text-slate-600">
            Schedule: <span className="font-medium text-slate-900">{catalogScheduleSummary}</span>
            {" · "}
            Carry Forward:{" "}
            <span className="font-medium text-slate-900">{lt.carryForward ? "Yes" : "No"}</span>
          </p>
        </div>

        {/* 1. Monthly Limit vs Full Continuous Balance */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            1. Monthly Usage Limit
          </p>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              usageCapMode === "full_balance"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="usageCapMode"
              checked={usageCapMode === "full_balance"}
              onChange={() => setUsageCapMode("full_balance")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">
                Allow Full Balance Continuously (No Monthly Limit)
              </p>
              <p className="text-xs text-ink-soft">
                Employees can take their entire available balance at once continuously without a
                per-month cap.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              usageCapMode === "monthly_limit"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            } ${!hasCatalogMonthly ? "opacity-60" : ""}`}
          >
            <input
              type="radio"
              name="usageCapMode"
              disabled={!hasCatalogMonthly}
              checked={usageCapMode === "monthly_limit"}
              onChange={() => setUsageCapMode("monthly_limit")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">
                Enforce Monthly Limit from Catalog Accrual
              </p>
              <p className="text-xs text-ink-soft">
                {hasCatalogMonthly
                  ? `Automatically restricts paid usage to ${catalogScheduleSummary}.`
                  : "Set Accrual Frequency = Monthly and Accrual Amount in Leave Balance & Types to use catalog schedule."}
              </p>
            </div>
          </label>
        </div>

        {/* 2. Balance Pool Accounting */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            2. Balance Accounting Mode
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                quotaResetMode === "annual_pool"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="quotaResetMode"
                checked={quotaResetMode === "annual_pool"}
                onChange={() => setQuotaResetMode("annual_pool")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Annual Balance Pool</p>
                <p className="text-xs text-ink-soft">
                  Deducts from yearly balance (e.g. Privilege Leave 35/yr).
                </p>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                quotaResetMode === "monthly_allowance"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="quotaResetMode"
                checked={quotaResetMode === "monthly_allowance"}
                onChange={() => setQuotaResetMode("monthly_allowance")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Monthly Resetting Allowance</p>
                <p className="text-xs text-ink-soft">
                  Fresh allowance every month; unused doesn&apos;t accumulate (e.g. Short Leave 2 hrs/mo).
                </p>
              </div>
            </label>
          </div>
        </div>

        {/* 3. Over-Limit / Excess Conversion */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            3. When Request Exceeds Monthly Limit or Available Balance
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                overflowPolicy === "block"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="overflowPolicy"
                checked={overflowPolicy === "block"}
                onChange={() => setOverflowPolicy("block")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Block Request (Strict)</p>
                <p className="text-xs text-ink-soft">
                  Prevent applying beyond allowed monthly cap or remaining balance.
                </p>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                overflowPolicy === "convert_to_lwp"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="overflowPolicy"
                checked={overflowPolicy === "convert_to_lwp"}
                onChange={() => setOverflowPolicy("convert_to_lwp")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">
                  Convert Extra to Leave Without Pay (LWP)
                </p>
                <p className="text-xs text-ink-soft">
                  Allowed quota goes as Paid {lt.leaveType}; extra {unit} automatically count as LWP.
                </p>
              </div>
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Usage & LWP Rule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
