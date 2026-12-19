import { useMemo, useState } from "react";
import Button from "../../components/ui/Button.jsx";
import Checkbox from "../../components/ui/Checkbox.jsx";
import DateInput from "../../components/ui/DateInput.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Select from "../../components/ui/Select.jsx";
import Spinner from "../../components/ui/Spinner.jsx";
import Textarea from "../../components/ui/Textarea.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";

function formatBalNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export default function ApplyLeaveDialog({ open, onClose, onSaved }) {
  const toast = useToast();

  const todayStr = new Date().toISOString().split("T")[0];
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [selectedLeaveType, setSelectedLeaveType] = useState("");
  const [isEmergency, setIsEmergency] = useState(false);
  const [reason, setReason] = useState("");

  const selectedYear = useMemo(() => {
    const y = Number(String(startDate || "").slice(0, 4));
    return Number.isFinite(y) && y > 2000 ? y : new Date().getFullYear();
  }, [startDate]);

  const selectedMonth = useMemo(() => {
    const m = Number(String(startDate || "").slice(5, 7));
    return Number.isFinite(m) && m >= 1 && m <= 12 ? m : new Date().getMonth() + 1;
  }, [startDate]);

  const {
    data: balancesRes,
    error: balancesError,
    loading: balancesLoadingRaw,
  } = useAsyncData(
    open
      ? `apply-leave-balances-${selectedYear}-${selectedMonth}`
      : "apply-leave-balances-closed",
    () =>
      open
        ? leaveApi.myBalances({ year: selectedYear, month: selectedMonth })
        : Promise.resolve({ data: [] })
  );
  const balancesLoading = open && balancesLoadingRaw;

  const myBalances = useMemo(
    () => (Array.isArray(balancesRes?.data) ? balancesRes.data : []),
    [balancesRes]
  );

  const eligibleTypes = useMemo(
    () => myBalances.filter((item) => item.isEligible !== false),
    [myBalances]
  );

  const leaveType = useMemo(() => {
    if (eligibleTypes.length === 0) return "";
    return eligibleTypes.some((item) => item.leaveType === selectedLeaveType)
      ? selectedLeaveType
      : eligibleTypes[0].leaveType;
  }, [eligibleTypes, selectedLeaveType]);

  const leaveTypeOptions = useMemo(
    () =>
      eligibleTypes.map((item) => ({
        value: item.leaveType,
        label: item.isUnlimited
          ? `${item.leaveType} (Unlimited)`
          : `${item.leaveType} (${formatBalNum(item.closingBalance)} ${item.leaveUnit || "Days"} left)`,
      })),
    [eligibleTypes]
  );

  const selectedBalanceMeta = useMemo(
    () => eligibleTypes.find((item) => item.leaveType === leaveType) || null,
    [eligibleTypes, leaveType]
  );

  const isSingleDay =
    String(leaveType || "")
      .toLowerCase()
      .includes("short") ||
    String(selectedBalanceMeta?.leaveUnit || "").toLowerCase() === "hours";
  const effectiveSession = isSingleDay ? "short_leave" : "full_day";
  const actualEndDate = isSingleDay ? startDate : endDate || startDate;

  const { run: submitLeave, pending: submitting } = useMutation();

  function handleStartDateChange(val) {
    setStartDate(val);
    if (!isSingleDay && endDate && val && val > endDate) {
      setEndDate(val);
    }
  }

  const canPreview = Boolean(open && startDate && leaveType && actualEndDate >= startDate);
  const previewKey = canPreview
    ? `apply-leave-preview:${startDate}:${actualEndDate}:${effectiveSession}:${leaveType}:${isEmergency}`
    : "apply-leave-preview:idle";

  const {
    data: previewRes,
    error: previewErrorRaw,
    loading: previewLoadingRaw,
  } = useAsyncData(previewKey, () =>
    canPreview
      ? leaveApi.preview({
          startDate,
          endDate: actualEndDate,
          session: effectiveSession,
          leaveType,
          isEmergency,
        })
      : Promise.resolve(null)
  );
  const preview = canPreview ? (previewRes?.data ?? null) : null;
  const previewLoading = canPreview && previewLoadingRaw;
  const previewError = canPreview ? previewErrorRaw : null;

  async function handleSubmit(e) {
    e.preventDefault();

    const actualEnd = isSingleDay ? startDate : (endDate || startDate);
    if (actualEnd < startDate) {
      toast.danger("End date cannot be earlier than start date.");
      return;
    }

    const outcome = await submitLeave(() =>
      leaveApi.submit({
        startDate,
        endDate: actualEnd,
        session: effectiveSession,
        leaveType,
        isEmergency,
        reason,
      })
    );

    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to submit leave application."));
      return;
    }

    toast.success(
      outcome.result?.data?.status === "Approved"
        ? "Leave recorded and auto-approved!"
        : "Leave application submitted for approval."
    );
    onSaved?.(outcome.result?.data);
    window.dispatchEvent(new CustomEvent("notifications:refresh"));
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Apply for Leave" size="lg">
      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <Select
            id="leave-type"
            label="Leave Type"
            required
            value={leaveType}
            options={leaveTypeOptions}
            disabled={balancesLoading || eligibleTypes.length === 0}
            onChange={(e) => setSelectedLeaveType(e.target.value)}
          />
          {balancesLoading ? (
            <div className="mt-1.5 flex items-center gap-2 text-xs text-slate-500">
              <Spinner size="sm" />
              <span>Loading eligible leave types & balances...</span>
            </div>
          ) : balancesError ? (
            <p className="mt-1.5 text-xs text-rose-600">
              {errorMessage(balancesError, "Could not load your leave balances.")}
            </p>
          ) : eligibleTypes.length === 0 ? (
            <p className="mt-1.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2.5 py-1.5">
              No eligible leave types are available for your profile in {selectedYear}. Please
              contact HR / Admin.
            </p>
          ) : selectedBalanceMeta ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span>
                Allocated:{" "}
                <strong className="text-slate-800">
                  {selectedBalanceMeta.isUnlimited
                    ? "Unlimited"
                    : `${formatBalNum(selectedBalanceMeta.allocatedQuota)} ${selectedBalanceMeta.leaveUnit || "Days"}`}
                </strong>
              </span>
              {!selectedBalanceMeta.isUnlimited && (
                <>
                  <span>
                    Availed:{" "}
                    <strong className="text-slate-800">
                      {formatBalNum(selectedBalanceMeta.availed)}
                    </strong>
                  </span>
                  <span>
                    Available:{" "}
                    <strong
                      className={
                        Number(selectedBalanceMeta.closingBalance) > 0
                          ? "text-emerald-700"
                          : "text-rose-700"
                      }
                    >
                      {formatBalNum(selectedBalanceMeta.closingBalance)}{" "}
                      {selectedBalanceMeta.leaveUnit || "Days"}
                    </strong>
                  </span>
                </>
              )}
              {!selectedBalanceMeta.isInitialized && (
                <span className="text-amber-700">(Using catalog default)</span>
              )}
            </div>
          ) : null}
        </div>

        <div className={isSingleDay ? "" : "grid grid-cols-1 md:grid-cols-2 gap-4"}>
          <DateInput
            id="start-date"
            label={isSingleDay ? "Date" : "Start Date"}
            required
            value={startDate}
            onChange={(e) => handleStartDateChange(e.target.value)}
          />

          {!isSingleDay && (
            <DateInput
              id="end-date"
              label="End Date"
              required
              min={startDate}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          )}
        </div>

        <div>
          <Checkbox
            id="is-emergency"
            label="Medical or Emergency situation (Applies same-day approval exception)"
            checked={isEmergency}
            onChange={(e) => setIsEmergency(e.target.checked)}
          />
        </div>

        <Textarea
          id="leave-reason"
          label="Reason for Leave"
          rows={3}
          placeholder="Enter reason or handover details..."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />

        {/* Dynamic Calculation & Rule Routing Preview Card */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Live Policy & Routing Evaluation
            </h4>
            {previewLoading && <Spinner size="sm" />}
          </div>

          {previewError ? (
            <p className="text-xs text-rose-600 font-medium">
              {errorMessage(previewError, "Could not evaluate leave calculation.")}
            </p>
          ) : preview ? (
            <div className="space-y-2 text-xs">
              {/* Duration and Sandwich Details */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-800">Calculated Leave Duration: </span>
                  <span className="font-bold text-indigo-700 text-sm">
                    {preview.duration.calculatedDays} {preview.duration.calculatedDays === 1 ? "Day" : "Days"}
                  </span>
                  <span className="text-slate-500 ml-1">
                    ({preview.duration.totalCalendarDays} calendar days, {preview.duration.workingDaysCount} working days)
                  </span>
                </div>

                {preview.duration.isSandwiched ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-800">
                    Sandwich Rule Applied (Intervening weekly off counted)
                  </span>
                ) : (
                  preview.duration.weeklyOffCount > 0 && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-emerald-100 text-emerald-800">
                      Weekly Off Excluded ({preview.duration.weeklyOffCount} day exempt)
                    </span>
                  )
                )}
              </div>

              {/* Notice Period Check */}
              <div
                className={`p-2 rounded text-xs font-medium ${
                  preview.notice.isValid
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-amber-50 text-amber-800 border border-amber-200"
                }`}
              >
                {preview.notice.message}
              </div>

              {/* Dynamic Approval Routing */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1 border-t border-slate-200">
                <div>
                  <span className="text-slate-500">Routing Policy: </span>
                  <span className="font-medium text-slate-800">
                    {preview.matchedRule?.name || "Standard Rule"}
                  </span>
                </div>

                <div>
                  <span className="text-slate-500">Approver: </span>
                  <span className="font-semibold text-slate-900">
                    {preview.approval?.approverLabel || "Pending Assignment"}
                  </span>
                </div>
              </div>

              {preview.balance?.hasLwpOverflow && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-1.5">
                  <div className="text-xs font-semibold text-amber-900">
                    Automatic Split: Paid + Leave Without Pay (LWP)
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    <span className="inline-flex items-center rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                      Paid ({leaveType}): {formatBalNum(preview.balance.paidUnits)}{" "}
                      {preview.balance.leaveUnit || "days"}
                    </span>
                    <span className="inline-flex items-center rounded bg-amber-200 px-2 py-0.5 font-semibold text-amber-900">
                      LWP: {formatBalNum(preview.balance.lwpUnits)}{" "}
                      {preview.balance.leaveUnit || "days"}
                    </span>
                  </div>
                </div>
              )}

              {preview.balance?.message && (
                <div
                  className={`pt-1 ${
                    preview.balance.hasBalance === false
                      ? "text-rose-700 font-medium"
                      : preview.balance.hasLwpOverflow
                        ? "text-amber-900"
                        : "text-slate-600"
                  }`}
                >
                  <span className="font-medium">Balance Status: </span>
                  {preview.balance.message}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={
              balancesLoading ||
              eligibleTypes.length === 0 ||
              !leaveType ||
              preview?.balance?.hasBalance === false
            }
          >
            Submit Leave Application
          </Button>
        </div>
      </form>
    </Modal>
  );
}

