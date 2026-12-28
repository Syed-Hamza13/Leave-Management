import { useMemo, useState } from "react";
import Button from "../../components/ui/Button.jsx";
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

function getLocalTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export default function ApplyLeaveDialog({ open, onClose, onSaved }) {
  const toast = useToast();

  const todayStr = getLocalTodayDateString();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedLeaveType, setSelectedLeaveType] = useState("");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");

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
        label: item.leaveType,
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
  const minEndDate = startDate && startDate >= todayStr ? startDate : todayStr;

  const startDateError =
    startDate && startDate < todayStr
      ? "Start date cannot be earlier than today."
      : "";
  const endDateError =
    !isSingleDay && actualEndDate
      ? actualEndDate < todayStr
        ? "End date cannot be earlier than today."
        : startDate && actualEndDate < startDate
          ? "End date cannot be earlier than start date."
          : ""
      : "";
  const hasDateValidationError = Boolean(startDateError || endDateError);
  const hasInvalidDates = Boolean(
    !startDate || startDateError || (!isSingleDay && (!endDate || endDateError))
  );

  const { run: submitLeave, pending: submitting } = useMutation();

  function handleStartDateChange(val) {
    setStartDate(val);
    if (!isSingleDay && endDate && val && val > endDate) {
      setEndDate(val >= todayStr ? val : todayStr);
    }
  }

  const previewEndDate = isSingleDay ? startDate : endDate || startDate;
  const canPreview = Boolean(open && startDate && leaveType && !hasDateValidationError);
  const previewKey = canPreview
    ? `apply-leave-preview:${startDate}:${previewEndDate}:${effectiveSession}:${leaveType}`
    : "apply-leave-preview:idle";

  const {
    data: previewRes,
    error: previewErrorRaw,
  } = useAsyncData(previewKey, () =>
    canPreview
      ? leaveApi.preview({
          startDate,
          endDate: previewEndDate,
          session: effectiveSession,
          leaveType,
          isEmergency: false,
        })
      : Promise.resolve(null)
  );
  const preview = canPreview ? (previewRes?.data ?? null) : null;
  const previewError = canPreview ? previewErrorRaw : null;
  const hasAlreadyApplied = Boolean(preview?.overlap?.hasOverlap);

  const isReasonRequired = Boolean(!hasAlreadyApplied && preview?.reasonRequirement?.required);

  async function handleSubmit(e) {
    e.preventDefault();

    const actualEnd = isSingleDay ? startDate : endDate;
    if (!startDate || startDate < todayStr) {
      toast.danger("Please select a start date (today or later).");
      return;
    }
    if (!isSingleDay && (!actualEnd || actualEnd < todayStr)) {
      toast.danger("Please select a valid end date (today or later).");
      return;
    }
    if (actualEnd < startDate) {
      toast.danger("End date cannot be earlier than start date.");
      return;
    }

    if (isReasonRequired && !reason.trim()) {
      const msg =
        preview?.reasonRequirement?.message ||
        "Please provide a reason for this leave application.";
      setReasonError(msg);
      toast.danger(msg);
      return;
    }

    setReasonError("");

    const outcome = await submitLeave(() =>
      leaveApi.submit({
        startDate,
        endDate: actualEnd,
        session: effectiveSession,
        leaveType,
        isEmergency: false,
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
            selectedBalanceMeta.payType === "unpaid" ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                  Unpaid Leave (LWP — Salary Deduction Applies)
                </span>
                <span>
                  LWP Taken ({selectedYear}):{" "}
                  <strong className="text-rose-700">
                    {formatBalNum(selectedBalanceMeta.totalLwpDays ?? selectedBalanceMeta.lwpTaken ?? 0)}{" "}
                    day(s)
                  </strong>
                </span>
              </div>
            ) : (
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
                {Number(selectedBalanceMeta.lwpTaken) > 0 && (
                  <span>
                    LWP Taken:{" "}
                    <strong className="text-amber-700">
                      {formatBalNum(selectedBalanceMeta.lwpTaken)}{" "}
                      {selectedBalanceMeta.leaveUnit || "Days"}
                    </strong>
                  </span>
                )}
                {selectedBalanceMeta.leaveCategory === "special" && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                    Special / Event Leave
                  </span>
                )}
                {!selectedBalanceMeta.isInitialized &&
                  selectedBalanceMeta.leaveCategory !== "special" && (
                  <span className="text-amber-700">(Using catalog default)</span>
                )}
              </div>
            )
          ) : null}
        </div>

        <div className={isSingleDay ? "" : "grid grid-cols-1 md:grid-cols-2 gap-4"}>
          <DateInput
            id="start-date"
            label={isSingleDay ? "Date" : "Start Date"}
            required
            min={todayStr}
            value={startDate}
            error={startDateError}
            onChange={(e) => handleStartDateChange(e.target.value)}
          />

          {!isSingleDay && (
            <DateInput
              id="end-date"
              label="End Date"
              required
              min={minEndDate}
              value={endDate}
              error={endDateError}
              onChange={(e) => setEndDate(e.target.value)}
            />
          )}
        </div>

        <Textarea
          id="leave-reason"
          label={isReasonRequired ? "Reason for Leave" : "Reason for Leave (Optional)"}
          required={isReasonRequired}
          hint={
            preview?.reasonRequirement?.mode === "above_days"
              ? preview.reasonRequirement.message
              : undefined
          }
          error={reasonError}
          rows={3}
          placeholder="Enter reason or handover details..."
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError("");
          }}
        />

        {previewError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 font-medium">
            {errorMessage(previewError, "Could not evaluate leave request.")}
          </div>
        )}

        {hasAlreadyApplied ? (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700 space-y-1">
            <div className="font-semibold">Leave Already Applied</div>
            <p>{preview.overlap.message}</p>
          </div>
        ) : (
          <>
            {preview && preview.notice && !preview.notice.isValid && (
              <div
                className={`rounded-md border px-3 py-2 text-xs font-medium ${
                  preview.notice.isBlocked
                    ? "border-rose-200 bg-rose-50 text-rose-700"
                    : "border-amber-200 bg-amber-50 text-amber-800"
                }`}
              >
                {preview.notice.message}
              </div>
            )}

            {preview && preview.balance?.hasBalance === false && preview.balance?.message && (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {preview.balance.message}
              </div>
            )}

            {preview && preview.balance?.isUnpaidLeave ? (
              <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 space-y-1">
                <div className="font-semibold">Unpaid Leave Without Pay (LWP)</div>
                <p>
                  {preview.balance.message ||
                    `This request of ${formatBalNum(preview.balance.lwpDays ?? preview.balance.lwpUnits)} ${preview.balance.leaveUnit || "days"} will be recorded as LWP (salary deduction applies).`}
                </p>
              </div>
            ) : (
              preview &&
              preview.balance?.hasLwpOverflow && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-xs">
                  <div className="font-semibold text-amber-900">
                    {Number(preview.balance.paidUnits) > 0
                      ? `${leaveType} + Leave Without Pay (LWP)`
                      : "Converted to Leave Without Pay (LWP)"}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Number(preview.balance.paidUnits) > 0 && (
                      <span className="inline-flex items-center rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">
                        {leaveType}: {formatBalNum(preview.balance.paidUnits)}{" "}
                        {preview.balance.leaveUnit || "days"}
                      </span>
                    )}
                    <span className="inline-flex items-center rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-800">
                      LWP: {formatBalNum(preview.balance.lwpUnits)}{" "}
                      {preview.balance.leaveUnit || "days"}
                    </span>
                  </div>
                  {preview.balance?.message && (
                    <p className="text-amber-900">{preview.balance.message}</p>
                  )}
                </div>
              )
            )}
          </>
        )}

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
              hasInvalidDates ||
              preview?.overlap?.hasOverlap === true ||
              preview?.balance?.hasBalance === false ||
              preview?.notice?.isBlocked === true
            }
          >
            Submit Leave Application
          </Button>
        </div>
      </form>
    </Modal>
  );
}

