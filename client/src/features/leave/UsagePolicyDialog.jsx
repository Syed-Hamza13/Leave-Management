import { useRef, useState } from "react";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import Modal from "../../components/ui/Modal.jsx";
import NumberInput from "../../components/ui/NumberInput.jsx";
import TextInput from "../../components/ui/TextInput.jsx";
import Toggle from "../../components/ui/Toggle.jsx";
import { formatDateDDMMYYYY } from "../../lib/dates.js";

function formatDayOffsetLabel(daysAhead) {
  const n = Math.max(0, Number(daysAhead) || 0);
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  const formatted = formatDateDDMMYYYY(d);
  if (n === 0) return `Today (${formatted})`;
  if (n === 1) return `Tomorrow (${formatted})`;
  return `${formatted} (${n} days ahead)`;
}

function describeNoticeTiming(daysAhead) {
  const n = Math.max(0, Number(daysAhead) || 0);
  if (n === 0) return "Same-day application allowed";
  if (n === 1) return "Apply at least 1 day ahead (from tomorrow)";
  return `Apply at least ${n} days in advance`;
}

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
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;
  const hasCatalogMonthly =
    lt.accrualFrequency === "monthly" && Number(lt.accrualAmount) > 0;

  const initialScheduled = initialPolicy?.scheduledPolicy || null;

  const [applyTiming, setApplyTiming] = useState("immediate");
  const [effectiveFromYear, setEffectiveFromYear] = useState(
    String(
      initialScheduled?.effectiveFromYear && Number(initialScheduled.effectiveFromYear) > currentYear
        ? initialScheduled.effectiveFromYear
        : nextYear
    )
  );
  const [scheduledCleared, setScheduledCleared] = useState(false);

  const [leaveCategory, setLeaveCategory] = useState(
    initialPolicy?.leaveCategory === "special" || lt.leaveCategory === "special"
      ? "special"
      : "regular"
  );
  const [payType, setPayType] = useState(
    initialPolicy?.payType === "unpaid" || lt.payType === "unpaid"
      ? "unpaid"
      : "paid"
  );
  const [usageCapMode, setUsageCapMode] = useState(
    initialPolicy?.usageCapMode === "monthly_limit" ? "monthly_limit" : "full_balance"
  );
  const [quotaResetMode, setQuotaResetMode] = useState(
    initialPolicy?.quotaResetMode || "annual_pool"
  );
  const [overflowPolicy, setOverflowPolicy] = useState(
    initialPolicy?.overflowPolicy || "block"
  );
  const [sandwichEnabled, setSandwichEnabled] = useState(
    initialPolicy?.sandwichEnabled !== false
  );
  const [maxCarryForward, setMaxCarryForward] = useState(
    initialPolicy?.maxCarryForward !== null && initialPolicy?.maxCarryForward !== undefined
      ? String(initialPolicy.maxCarryForward)
      : ""
  );
  const [maxAccumulationCap, setMaxAccumulationCap] = useState(
    initialPolicy?.maxAccumulationCap !== null &&
      initialPolicy?.maxAccumulationCap !== undefined
      ? String(initialPolicy.maxAccumulationCap)
      : ""
  );
  const [reasonMode, setReasonMode] = useState(
    initialPolicy?.reasonMode || "optional"
  );
  const [reasonRequiredAfterDays, setReasonRequiredAfterDays] = useState(
    initialPolicy?.reasonRequiredAfterDays !== null &&
      initialPolicy?.reasonRequiredAfterDays !== undefined
      ? String(initialPolicy.reasonRequiredAfterDays)
      : "2"
  );
  const [noticeMode, setNoticeMode] = useState(
    initialPolicy?.noticeMode || "by_duration"
  );
  const [noticeThresholdDays, setNoticeThresholdDays] = useState(
    initialPolicy?.noticeThresholdDays !== null &&
      initialPolicy?.noticeThresholdDays !== undefined
      ? String(initialPolicy.noticeThresholdDays)
      : "6"
  );
  const [noticeDaysNormal, setNoticeDaysNormal] = useState(
    initialPolicy?.noticeDaysNormal !== null &&
      initialPolicy?.noticeDaysNormal !== undefined
      ? String(initialPolicy.noticeDaysNormal)
      : "2"
  );
  const [noticeDaysLong, setNoticeDaysLong] = useState(
    initialPolicy?.noticeDaysLong !== null &&
      initialPolicy?.noticeDaysLong !== undefined
      ? String(initialPolicy.noticeDaysLong)
      : "7"
  );
  const [noticeAction, setNoticeAction] = useState(
    initialPolicy?.noticeAction === "block" ? "block" : "warn"
  );
  const [noticeMessageTemplate, setNoticeMessageTemplate] = useState(
    initialPolicy?.noticeMessageTemplate || ""
  );

  function readCurrentCoreFields() {
    return {
      usageCapMode,
      quotaResetMode,
      overflowPolicy,
      sandwichEnabled: Boolean(sandwichEnabled),
      maxCarryForward:
        maxCarryForward.trim() === "" ? null : Math.max(0, Number(maxCarryForward) || 0),
      maxAccumulationCap:
        maxAccumulationCap.trim() === ""
          ? null
          : Math.max(0, Number(maxAccumulationCap) || 0),
      reasonMode,
      reasonRequiredAfterDays:
        reasonMode === "above_days" ? Math.max(0, Number(reasonRequiredAfterDays) || 0) : null,
      noticeMode,
      noticeThresholdDays:
        noticeMode === "by_duration" ? Math.max(0, Number(noticeThresholdDays) || 0) : null,
      noticeDaysNormal:
        noticeMode !== "none" ? Math.max(0, Number(noticeDaysNormal) || 0) : null,
      noticeDaysLong:
        noticeMode === "by_duration" ? Math.max(0, Number(noticeDaysLong) || 0) : null,
      noticeAction,
      noticeMessageTemplate: noticeMessageTemplate.trim() || null,
    };
  }

  function applyCoreFields(src = {}) {
    setUsageCapMode(src.usageCapMode === "monthly_limit" ? "monthly_limit" : "full_balance");
    setQuotaResetMode(src.quotaResetMode || "annual_pool");
    setOverflowPolicy(src.overflowPolicy || "block");
    setSandwichEnabled(src.sandwichEnabled !== false);
    setMaxCarryForward(
      src.maxCarryForward !== null && src.maxCarryForward !== undefined
        ? String(src.maxCarryForward)
        : ""
    );
    setMaxAccumulationCap(
      src.maxAccumulationCap !== null && src.maxAccumulationCap !== undefined
        ? String(src.maxAccumulationCap)
        : ""
    );
    setReasonMode(src.reasonMode || "optional");
    setReasonRequiredAfterDays(
      src.reasonRequiredAfterDays !== null && src.reasonRequiredAfterDays !== undefined
        ? String(src.reasonRequiredAfterDays)
        : "2"
    );
    setNoticeMode(src.noticeMode || "by_duration");
    setNoticeThresholdDays(
      src.noticeThresholdDays !== null && src.noticeThresholdDays !== undefined
        ? String(src.noticeThresholdDays)
        : "6"
    );
    setNoticeDaysNormal(
      src.noticeDaysNormal !== null && src.noticeDaysNormal !== undefined
        ? String(src.noticeDaysNormal)
        : "2"
    );
    setNoticeDaysLong(
      src.noticeDaysLong !== null && src.noticeDaysLong !== undefined
        ? String(src.noticeDaysLong)
        : "7"
    );
    setNoticeAction(src.noticeAction === "block" ? "block" : "warn");
    setNoticeMessageTemplate(src.noticeMessageTemplate || "");
  }

  const immediateDraftRef = useRef(null);
  const scheduledDraftRef = useRef(initialScheduled);

  function handleTimingSwitch(nextTiming) {
    if (nextTiming === applyTiming) return;
    if (nextTiming === "scheduled") {
      immediateDraftRef.current = readCurrentCoreFields();
      const target = scheduledDraftRef.current || immediateDraftRef.current;
      applyCoreFields(target);
      setScheduledCleared(false);
    } else {
      scheduledDraftRef.current = {
        effectiveFromYear: Math.max(nextYear, Number(effectiveFromYear) || nextYear),
        ...readCurrentCoreFields(),
      };
      if (immediateDraftRef.current) {
        applyCoreFields(immediateDraftRef.current);
      }
    }
    setApplyTiming(nextTiming);
  }

  function handleSubmit(e) {
    e.preventDefault();
    const formCore = readCurrentCoreFields();

    if (applyTiming === "scheduled") {
      const baseImmediate = immediateDraftRef.current || {
        usageCapMode: initialPolicy?.usageCapMode === "monthly_limit" ? "monthly_limit" : "full_balance",
        quotaResetMode: initialPolicy?.quotaResetMode || "annual_pool",
        overflowPolicy: initialPolicy?.overflowPolicy || "block",
        sandwichEnabled: initialPolicy?.sandwichEnabled !== false,
        maxCarryForward: initialPolicy?.maxCarryForward ?? null,
        maxAccumulationCap: initialPolicy?.maxAccumulationCap ?? null,
        reasonMode: initialPolicy?.reasonMode || "optional",
        reasonRequiredAfterDays: initialPolicy?.reasonRequiredAfterDays ?? null,
        noticeMode: initialPolicy?.noticeMode || "by_duration",
        noticeThresholdDays: initialPolicy?.noticeThresholdDays ?? null,
        noticeDaysNormal: initialPolicy?.noticeDaysNormal ?? null,
        noticeDaysLong: initialPolicy?.noticeDaysLong ?? null,
        noticeAction: initialPolicy?.noticeAction === "block" ? "block" : "warn",
        noticeMessageTemplate: initialPolicy?.noticeMessageTemplate || null,
      };
      onSave({
        leaveType: lt.leaveType,
        leaveTypeRecordId: lt.recordId ?? null,
        leaveCategory,
        payType,
        ...baseImmediate,
        scheduledPolicy: {
          effectiveFromYear: Math.max(nextYear, Number(effectiveFromYear) || nextYear),
          ...formCore,
        },
      });
      return;
    }

    onSave({
      leaveType: lt.leaveType,
      leaveTypeRecordId: lt.recordId ?? null,
      leaveCategory,
      payType,
      ...formCore,
      scheduledPolicy: scheduledCleared ? null : scheduledDraftRef.current || null,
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

        {/* Queued Schedule Notice */}
        {initialScheduled && !scheduledCleared && applyTiming === "immediate" && (
          <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Scheduled Rule Queued ({initialScheduled.effectiveFromYear}+):</strong>{" "}
              Sandwich {initialScheduled.sandwichEnabled !== false ? "On" : "Off"}
              {initialScheduled.maxCarryForward != null
                ? ` · Max CF: ${initialScheduled.maxCarryForward}`
                : ""}
              {initialScheduled.maxAccumulationCap != null
                ? ` · Max Cap: ${initialScheduled.maxAccumulationCap}`
                : ""}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => handleTimingSwitch("scheduled")}
              >
                Edit {initialScheduled.effectiveFromYear}+ Schedule
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  scheduledDraftRef.current = null;
                  setScheduledCleared(true);
                }}
              >
                Clear Schedule
              </Button>
            </div>
          </div>
        )}

        {/* Apply Timing Switcher */}
        <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Policy Effective Timing
              </p>
              <p className="text-[11px] text-slate-500">
                Customize active rules now or queue new rules cleanly for upcoming years without disturbing {currentYear}.
              </p>
            </div>
            <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleTimingSwitch("immediate")}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  applyTiming === "immediate"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Apply Immediately ({currentYear})
              </button>
              <button
                type="button"
                onClick={() => handleTimingSwitch("scheduled")}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  applyTiming === "scheduled"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Schedule Upcoming Year ({nextYear}+)
              </button>
            </div>
          </div>

          {applyTiming === "scheduled" && (
            <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-indigo-800">Effective From Year:</span>
              <div className="w-28">
                <NumberInput
                  id="policy-effective-year"
                  aria-label="Policy effective from year"
                  min={nextYear}
                  max={2100}
                  step="1"
                  value={effectiveFromYear}
                  onChange={(e) => setEffectiveFromYear(e.target.value)}
                />
              </div>
              <span className="text-slate-600">
                Changes saved below will keep <strong>{currentYear}</strong> intact and take effect from{" "}
                <strong>Jan {Math.max(nextYear, Number(effectiveFromYear) || nextYear)}</strong>.
              </span>
            </div>
          )}
        </div>

        {/* 0. Leave Category & Pay Type */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Pay Type (Paid vs Leave Without Pay)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                payType === "paid"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="payType"
                checked={payType === "paid"}
                onChange={() => setPayType("paid")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Paid Leave</p>
                <p className="text-xs text-ink-soft">
                  Deducts from allocated leave balance; overflow can optionally convert to LWP.
                </p>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                payType === "unpaid"
                  ? "border-rose-500 bg-rose-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="payType"
                checked={payType === "unpaid"}
                onChange={() => setPayType("unpaid")}
                className="mt-1 accent-rose-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Unpaid (Leave Without Pay / LWP)</p>
                <p className="text-xs text-ink-soft">
                  Every approved day/hour is logged directly in the LWP ledger for salary deduction.
                </p>
              </div>
            </label>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            Leave Category
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                leaveCategory === "regular"
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="leaveCategory"
                checked={leaveCategory === "regular"}
                onChange={() => setLeaveCategory("regular")}
                className="mt-1 accent-indigo-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Regular / Routine Leave</p>
                <p className="text-xs text-ink-soft">
                  Included in yearly balance initialization & everyday My Leave Balances strip.
                </p>
              </div>
            </label>

            <label
              className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
                leaveCategory === "special"
                  ? "border-amber-500 bg-amber-50/70"
                  : "border-line bg-surface hover:bg-surface-sunken"
              }`}
            >
              <input
                type="radio"
                name="leaveCategory"
                checked={leaveCategory === "special"}
                onChange={() => setLeaveCategory("special")}
                className="mt-1 accent-amber-600"
              />
              <div>
                <p className="text-sm font-semibold text-ink">Special / Event-Based Leave</p>
                <p className="text-xs text-ink-soft">
                  Excluded from routine initialization & everyday cards (e.g. Maternity, Paternity).
                </p>
              </div>
            </label>
          </div>
        </div>

        {payType === "unpaid" ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900">
            <strong>Unpaid (LWP) Type Active:</strong> Requests for {lt.leaveType || "this leave"} do
            not consume any paid quota and are recorded directly in Employee LWP History with dates.
            Reason and Advance Notice rules below still apply.
          </div>
        ) : (
          <>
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

        {/* 3B. Year-End Carry Forward Limits */}
        <div className="space-y-3 rounded-lg border border-emerald-200/80 bg-emerald-50/30 p-3.5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Year-End Carry Forward Caps &amp; Dissolution
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              {lt.carryForward
                ? "Remaining balance up to Max Carry Forward moves to next year; any excess above these limits dissolves automatically at year-end."
                : "Note: 'Carry Forward' is currently No in Leave Balance & Types, so unused balance dissolves at year-end unless enabled in catalog or overridden by Super Admin."}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <NumberInput
              id="max-carry-forward"
              label={`Max Carry Forward / Year (${unit})`}
              min={0}
              max={3650}
              step="0.5"
              value={maxCarryForward}
              onChange={(e) => setMaxCarryForward(e.target.value)}
              placeholder="Unlimited (leave blank)"
              hint="Leave blank for no per-year cap; set e.g. 15 or 30 to dissolve excess above cap."
            />
            <NumberInput
              id="max-accumulation-cap"
              label={`Max Total Accumulated Balance (${unit})`}
              min={0}
              max={3650}
              step="0.5"
              value={maxAccumulationCap}
              onChange={(e) => setMaxAccumulationCap(e.target.value)}
              placeholder="No ceiling (leave blank)"
              hint="Optional ceiling (New Quota + Carried Forward cannot exceed this cap)."
            />
          </div>
        </div>
          </>
        )}

        {/* Sandwich Sunday & Holiday Rule (Per Leave Type) */}
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">
              Apply Sandwich Sunday &amp; Holiday Rule
            </p>
            <p className="text-xs text-ink-soft">
              When Global Sandwich Rule is enabled in Leave Rules Settings, sandwiched Sundays/holidays count on longer {lt.leaveType || "leave"} requests exceeding the configured threshold.
            </p>
          </div>
          <Toggle
            checked={sandwichEnabled}
            onChange={setSandwichEnabled}
            label={sandwichEnabled ? "Enabled" : "Exempt"}
          />
        </div>

        {/* 4. Reason Box Requirement */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            4. Reason Field Requirement (When Applying)
          </p>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              reasonMode === "optional"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="reasonMode"
              checked={reasonMode === "optional"}
              onChange={() => setReasonMode("optional")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">Optional (Disabled)</p>
              <p className="text-xs text-ink-soft">
                Reason is never mandatory regardless of leave duration.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              reasonMode === "always_required"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="reasonMode"
              checked={reasonMode === "always_required"}
              onChange={() => setReasonMode("always_required")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">Always Mandatory</p>
              <p className="text-xs text-ink-soft">
                Employee must always enter a reason for {lt.leaveType}.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              reasonMode === "above_days"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="reasonMode"
              checked={reasonMode === "above_days"}
              onChange={() => setReasonMode("above_days")}
              className="mt-1 accent-indigo-600"
            />
            <div className="flex-1 space-y-2">
              <div>
                <p className="text-sm font-semibold text-ink">
                  Optional up to day limit, Mandatory above limit
                </p>
                <p className="text-xs text-ink-soft">
                  Require a reason only when the request exceeds a chosen number of days.
                </p>
              </div>
              {reasonMode === "above_days" && (
                <div
                  className="rounded border border-indigo-200 bg-white p-2.5 space-y-2 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-700 font-medium">Reason is optional up to</span>
                    <div className="w-24">
                      <NumberInput
                        id="reason-required-after-days"
                        aria-label="Reason optional up to days"
                        min={0}
                        max={365}
                        step="0.5"
                        value={reasonRequiredAfterDays}
                        onChange={(e) => setReasonRequiredAfterDays(e.target.value)}
                      />
                    </div>
                    <span className="text-slate-700 font-medium">days</span>
                  </div>
                  <p className="text-[11px] text-indigo-800 bg-indigo-50 rounded px-2 py-1">
                    <strong>Effect:</strong> 1 to {Number(reasonRequiredAfterDays) || 0} days →
                    Reason optional · More than {Number(reasonRequiredAfterDays) || 0} days →
                    Reason mandatory
                  </p>
                </div>
              )}
            </div>
          </label>
        </div>

        {/* 5. Advance Notice Policy */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
            5. Advance Notice Policy
          </p>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              noticeMode === "none"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="noticeMode"
              checked={noticeMode === "none"}
              onChange={() => setNoticeMode("none")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">No Advance Notice Required</p>
              <p className="text-xs text-ink-soft">
                Employees can apply on the same day or anytime without notice restriction.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              noticeMode === "fixed"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="noticeMode"
              checked={noticeMode === "fixed"}
              onChange={() => setNoticeMode("fixed")}
              className="mt-1 accent-indigo-600"
            />
            <div className="flex-1 space-y-2">
              <div>
                <p className="text-sm font-semibold text-ink">Same Notice Days for Any Duration</p>
                <p className="text-xs text-ink-soft">
                  Same advance notice applies whether employee takes 1 day or 10 days.
                </p>
              </div>
              {noticeMode === "fixed" && (
                <div
                  className="rounded border border-indigo-200 bg-white p-2.5 space-y-2 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-700 font-medium">Must apply at least</span>
                    <div className="w-24">
                      <NumberInput
                        id="notice-days-fixed"
                        aria-label="Required days in advance"
                        min={0}
                        max={365}
                        step="1"
                        value={noticeDaysNormal}
                        onChange={(e) => setNoticeDaysNormal(e.target.value)}
                      />
                    </div>
                    <span className="text-slate-700 font-medium">day(s) in advance</span>
                  </div>
                  <p className="text-[11px] text-indigo-800 bg-indigo-50 rounded px-2 py-1">
                    <strong>If applying today:</strong> Earliest leave start date allowed is{" "}
                    <strong>{formatDayOffsetLabel(noticeDaysNormal)}</strong> (
                    {describeNoticeTiming(noticeDaysNormal)}).
                  </p>
                </div>
              )}
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              noticeMode === "by_duration"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="noticeMode"
              checked={noticeMode === "by_duration"}
              onChange={() => setNoticeMode("by_duration")}
              className="mt-1 accent-indigo-600"
            />
            <div className="flex-1 space-y-2.5">
              <div>
                <p className="text-sm font-semibold text-ink">
                  Different Notice Based on Number of Days
                </p>
                <p className="text-xs text-ink-soft">
                  Allow fewer days in advance for smaller requests, and require earlier notice when
                  requesting more days.
                </p>
              </div>
              {noticeMode === "by_duration" && (
                <div
                  className="rounded border border-indigo-200 bg-white p-3 space-y-3 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  {/* Row 1: Up to Day Limit */}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-700">For 1 to</span>
                      <div className="w-20">
                        <NumberInput
                          id="notice-threshold-days"
                          aria-label="Up to how many days"
                          min={1}
                          max={365}
                          step="1"
                          value={noticeThresholdDays}
                          onChange={(e) => setNoticeThresholdDays(e.target.value)}
                        />
                      </div>
                      <span className="font-medium text-slate-700">days → apply at least</span>
                      <div className="w-20">
                        <NumberInput
                          id="notice-days-short"
                          aria-label="Advance notice days up to day limit"
                          min={0}
                          max={365}
                          step="1"
                          value={noticeDaysNormal}
                          onChange={(e) => setNoticeDaysNormal(e.target.value)}
                        />
                      </div>
                      <span className="font-medium text-slate-700">day(s) ahead</span>
                    </div>
                  </div>

                  {/* Row 2: Above Day Limit */}
                  <div className="space-y-1 border-t border-slate-100 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-700">
                        For more than{" "}
                        <strong className="text-slate-900">
                          {Math.max(1, Number(noticeThresholdDays) || 1)}
                        </strong>{" "}
                        days → apply at least
                      </span>
                      <div className="w-20">
                        <NumberInput
                          id="notice-days-long"
                          aria-label="Advance notice days above day limit"
                          min={0}
                          max={365}
                          step="1"
                          value={noticeDaysLong}
                          onChange={(e) => setNoticeDaysLong(e.target.value)}
                        />
                      </div>
                      <span className="font-medium text-slate-700">day(s) ahead</span>
                    </div>
                  </div>

                  {/* Live Plain-English Summary */}
                  <div className="rounded bg-indigo-50 border border-indigo-100 px-3 py-2 text-[11px] text-indigo-900 space-y-1">
                    <p className="font-semibold">What this means (If applying today):</p>
                    <p>
                      •{" "}
                      <strong>
                        1–{Math.max(1, Number(noticeThresholdDays) || 1)} day request:
                      </strong>{" "}
                      {describeNoticeTiming(noticeDaysNormal)} — Earliest start date:{" "}
                      <strong>{formatDayOffsetLabel(noticeDaysNormal)}</strong>
                    </p>
                    <p>
                      •{" "}
                      <strong>
                        More than {Math.max(1, Number(noticeThresholdDays) || 1)} days request:
                      </strong>{" "}
                      {describeNoticeTiming(noticeDaysLong)} — Earliest start date:{" "}
                      <strong>{formatDayOffsetLabel(noticeDaysLong)}</strong>
                    </p>
                    <p className="text-indigo-700">
                      Tip: Put <strong>0</strong> = same day allowed · <strong>1</strong> = apply
                      from tomorrow · <strong>2+</strong> = 2+ days ahead.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </label>

          {noticeMode !== "none" && (
            <div className="space-y-3 rounded-card border border-line bg-surface-sunken p-3">
              <p className="text-xs font-semibold text-ink">
                When advance notice condition is not met:
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded border p-2.5 text-xs transition-colors ${
                    noticeAction === "warn"
                      ? "border-amber-400 bg-amber-50/70"
                      : "border-line bg-surface"
                  }`}
                >
                  <input
                    type="radio"
                    name="noticeAction"
                    checked={noticeAction === "warn"}
                    onChange={() => setNoticeAction("warn")}
                    className="mt-0.5 accent-amber-600"
                  />
                  <div>
                    <p className="font-semibold text-ink">Warning Only (Allow Submit)</p>
                    <p className="text-ink-soft">Shows alert notice but lets employee submit.</p>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-2 rounded border p-2.5 text-xs transition-colors ${
                    noticeAction === "block"
                      ? "border-rose-400 bg-rose-50/70"
                      : "border-line bg-surface"
                  }`}
                >
                  <input
                    type="radio"
                    name="noticeAction"
                    checked={noticeAction === "block"}
                    onChange={() => setNoticeAction("block")}
                    className="mt-0.5 accent-rose-600"
                  />
                  <div>
                    <p className="font-semibold text-ink">Block Submission (Strict)</p>
                    <p className="text-ink-soft">
                      Prevents submitting until applied with required advance notice.
                    </p>
                  </div>
                </label>
              </div>

              <TextInput
                id="notice-message-template"
                label="Custom Warning / Block Message (Optional)"
                value={noticeMessageTemplate}
                onChange={(e) => setNoticeMessageTemplate(e.target.value)}
                placeholder="Advance notice required: Please apply at least {requiredDays} day(s) in advance."
                hint="Placeholders: {requiredDays}, {actualDays}, {days}, {leaveType}"
                maxLength={300}
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Policy Rules
          </Button>
        </div>
      </form>
    </Modal>
  );
}
