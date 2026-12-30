import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Button from "../../components/ui/Button.jsx";
import ConfirmDialog from "../../components/ui/ConfirmDialog.jsx";
import DataTable from "../../components/ui/DataTable.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Textarea from "../../components/ui/Textarea.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { formatDateRangeDDMMYYYY } from "../../lib/dates.js";
import { PERMISSIONS } from "../../lib/permissions.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";
import { usePermissions } from "../permissions/PermissionsContext.js";
import ApplyLeaveDialog from "./ApplyLeaveDialog.jsx";
import LeaveCalendarSection from "./LeaveCalendarSection.jsx";
import LeavePayBadges from "./LeavePayBadges.jsx";
import { FloatingTooltip } from "./LeaveStatusWithTooltip.jsx";
import LwpHistoryModal from "./LwpHistoryModal.jsx";

/**
 * Disabled Decision Actions rendered with a floating React Portal tooltip.
 */
function DisabledApprovalActions({ waitingMessage }) {
  return (
    <FloatingTooltip title="⏳ Awaiting Preceding Approval" content={waitingMessage} align="right">
      <div className="inline-flex items-center gap-1.5 cursor-not-allowed select-none">
        <Button
          size="sm"
          variant="primary"
          disabled
          className="opacity-50 cursor-not-allowed pointer-events-none"
        >
          Approve
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled
          className="opacity-50 cursor-not-allowed pointer-events-none"
        >
          Reject
        </Button>
        <span
          className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold cursor-help border border-amber-300 shadow-2xs"
          title="Waiting for prior step approval"
        >
          ⓘ
        </span>
      </div>
    </FloatingTooltip>
  );
}

export default function LeaveRequestsPage() {
  const toast = useToast();
  const { can } = usePermissions();
  const [searchParams, setSearchParams] = useSearchParams();

  const canViewTeam =
    can(PERMISSIONS.SETTINGS_MANAGE) ||
    can(PERMISSIONS.TABLES_MANAGE) ||
    can(PERMISSIONS.FORMS_MANAGE) ||
    can(PERMISSIONS.ORGANIZATION_MANAGE) ||
    can(PERMISSIONS.USERS_VIEW);

  const rawTab = searchParams.get("tab");
  const activeTab =
    rawTab === "pending" ? "pending" : rawTab === "team" && canViewTeam ? "team" : "my";

  const setActiveTab = (tab) => {
    setSearchParams(tab === "my" ? {} : { tab }, { replace: true });
  };
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [lwpModalOpen, setLwpModalOpen] = useState(false);
  const [calendarRefreshToken, setCalendarRefreshToken] = useState(0);

  // Approval / Rejection Action State
  const [reviewDialog, setReviewDialog] = useState(null); // { request, action: 'approve' | 'reject' }
  const [remarks, setRemarks] = useState("");
  const [cancelTarget, setCancelTarget] = useState(null);

  const { run: runAction, pending: actionPending } = useMutation();

  // Load My Requests
  const {
    data: myData,
    loading: myLoading,
    reload: reloadMy,
  } = useAsyncData("leave-my-requests", () => leaveApi.myRequests({ pageSize: 100 }));

  const currentYear = new Date().getFullYear();

  // Load My Leave Balances (eligible types for current year)
  const { data: myBalancesData, reload: reloadMyBalances } = useAsyncData(
    "leave-my-balances",
    () => leaveApi.myBalances()
  );

  // Load My LWP History
  const { data: myLwpData, reload: reloadMyLwp } = useAsyncData(
    `leave-my-lwp-${currentYear}`,
    () => leaveApi.myLwp({ year: currentYear })
  );

  // Load Pending Approvals
  const {
    data: pendingData,
    loading: pendingLoading,
    reload: reloadPending,
  } = useAsyncData("leave-pending-approvals", () => leaveApi.pendingApprovals());

  const myRequests = useMemo(() => myData?.data?.items ?? [], [myData]);
  const myRequestsById = useMemo(
    () => new Map(myRequests.map((item) => [Number(item.id), item])),
    [myRequests]
  );
  const pendingApprovals = pendingData?.data?.items ?? [];
  const allMyBalances = myBalancesData?.data ?? [];
  const hasUnpaidType = allMyBalances.some((b) => b.payType === "unpaid");
  const myBalances = allMyBalances.filter(
    (b) =>
      b.isEligible !== false &&
      b.payType !== "unpaid" &&
      b.leaveCategory !== "special" &&
      !/\b(maternity|paternity)\b/i.test(String(b.leaveType || ""))
  );
  const myLwp = myLwpData?.data || { items: [], totalCount: 0, totalDays: 0 };

  async function handleReviewSubmit(e) {
    e.preventDefault();
    if (!reviewDialog) return;

    const { request, action } = reviewDialog;
    const outcome = await runAction(() =>
      action === "approve"
        ? leaveApi.approve(request.id, { remarks })
        : leaveApi.reject(request.id, { remarks })
    );

    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, `Failed to ${action} leave request.`));
      return;
    }

    const nextStatus = outcome.data?.data?.status;
    toast.success(
      action === "approve"
        ? nextStatus === "Pending Approval"
          ? "Approval recorded. Forwarded to remaining approvers."
          : "Leave request approved and balance ledger deducted."
        : "Leave request has been rejected."
    );
    setReviewDialog(null);
    setRemarks("");
    reloadPending();
    reloadMy();
    reloadMyBalances();
    reloadMyLwp();
    setCalendarRefreshToken((c) => c + 1);
    window.dispatchEvent(new CustomEvent("notifications:refresh"));
  }

  async function handleCancelRequest() {
    if (!cancelTarget) return;

    const outcome = await runAction(() => leaveApi.cancel(cancelTarget.id));
    if (!outcome.ok) {
      toast.danger(errorMessage(outcome.error, "Failed to cancel leave request."));
      return;
    }

    toast.success("Leave request cancelled successfully.");
    setCancelTarget(null);
    reloadMy();
    reloadMyBalances();
    reloadMyLwp();
    setCalendarRefreshToken((c) => c + 1);
  }

  const pendingColumns = [
    {
      key: "applicant",
      header: "Applicant",
      render: (row) => (
        <div>
          <p className="font-semibold text-slate-900">{row.applicant?.name || "Employee"}</p>
          <p className="text-xs text-slate-500">{row.applicant?.email}</p>
        </div>
      ),
    },
    {
      key: "leave_type",
      header: "Leave Type",
      render: (row) => {
        const val = row.values || row;
        return (
          <div>
            <span className="font-medium text-slate-900">{val.leave_type}</span>
            {val.is_emergency ? (
              <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-100 text-red-800">
                Emergency
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "dates",
      header: "Dates & Duration",
      render: (row) => {
        const val = row.values || row;
        return (
          <div className="text-sm space-y-1">
            <p className="text-slate-800 font-medium whitespace-nowrap">
              {formatDateRangeDDMMYYYY(val.start_date, val.end_date)}
            </p>
            <p className="text-xs text-indigo-600 font-semibold">{val.days} Days</p>
            {(val.is_unpaid_leave || (val.lwp_converted && Number(val.lwp_units) > 0)) && (
              <LeavePayBadges
                leaveType={val.leave_type}
                paidUnits={val.paid_units}
                lwpUnits={val.is_unpaid_leave ? val.days : val.lwp_units}
                leaveUnit={val.leave_unit || "days"}
                lwpSource={val.lwp_source}
                notes={val.balance_breakdown_message}
                isUnpaidLeave={val.is_unpaid_leave}
                hideWhenPurePaid
                centered
              />
            )}
          </div>
        );
      },
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => {
        const val = row.values || row;
        return <span className="text-xs text-slate-600 line-clamp-2">{val.reason || "—"}</span>;
      },
    },
    {
      key: "actions",
      header: "Decision",
      render: (row) => {
        const canAct = row.canAct !== false;
        const waitingMessage =
          row.waitingMessage ||
          "Cannot act yet. Waiting for preceding approvers in the chain to approve first.";

        if (!canAct) {
          return <DisabledApprovalActions waitingMessage={waitingMessage} />;
        }

        return (
          <div className="flex items-center justify-center gap-2">
            <Button
              size="sm"
              variant="primary"
              onClick={() => setReviewDialog({ request: row, action: "approve" })}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="danger"
              onClick={() => setReviewDialog({ request: row, action: "reject" })}
            >
              Reject
            </Button>
          </div>
        );
      },
    },
  ];

  const busy = myLoading || pendingLoading;

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full w-full min-w-0 max-w-full overflow-hidden gap-3">
      {/* Header Action Bar with Tabs and Apply Button */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-b border-slate-200 pb-2">
        <nav className="flex items-center gap-4 sm:gap-6 overflow-x-auto">
          <button
            type="button"
            className={`whitespace-nowrap pb-2.5 sm:pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 ${
              activeTab === "my"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("my")}
          >
            My Leaves &amp; Calendar
          </button>

          <button
            type="button"
            className={`whitespace-nowrap pb-2.5 sm:pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 flex items-center gap-1.5 sm:gap-2 ${
              activeTab === "pending"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("pending")}
          >
            <span>Pending My Approval</span>
            {pendingApprovals.length > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500 text-white">
                {pendingApprovals.length}
              </span>
            )}
          </button>

          {canViewTeam && (
            <button
              type="button"
              className={`whitespace-nowrap pb-2.5 sm:pb-3 text-xs sm:text-sm font-semibold transition-colors border-b-2 ${
                activeTab === "team"
                  ? "border-indigo-600 text-indigo-600"
                  : "border-transparent text-slate-500 hover:text-slate-700"
              }`}
              onClick={() => setActiveTab("team")}
            >
              Team Calendar &amp; Report
            </button>
          )}
        </nav>

        <Button
          variant="primary"
          className="w-full sm:w-auto shrink-0"
          onClick={() => setApplyDialogOpen(true)}
        >
          + Apply for Leave
        </Button>
      </div>

      <div className="flex-1 min-h-0 w-full overflow-y-auto pr-1 pb-4">
        {busy ? (
          <LoadingState label="Loading leave requests..." />
        ) : activeTab === "team" && canViewTeam ? (
          <LeaveCalendarSection mode="team" refreshToken={calendarRefreshToken} />
        ) : activeTab === "my" ? (
          <LeaveCalendarSection
            mode="personal"
            refreshToken={calendarRefreshToken}
            myRequestsById={myRequestsById}
            allMyRequests={myRequests}
            myBalances={myBalances}
            myLwp={myLwp}
            hasUnpaidType={hasUnpaidType}
            onOpenLwpHistory={() => setLwpModalOpen(true)}
            onCancelRequest={setCancelTarget}
          />
        ) : pendingApprovals.length === 0 ? (
          <EmptyState
            title="All Caught Up!"
            description="There are no pending leave requests awaiting your approval."
          />
        ) : (
          <>
            {/* Mobile Approval Cards */}
            <div className="md:hidden space-y-3">
              {pendingApprovals.map((row) => {
                const val = row.values || row;
                const canAct = row.canAct !== false;
                const waitingMessage =
                  row.waitingMessage ||
                  "Waiting for preceding approvers in the chain to approve first.";

                return (
                  <div
                    key={`mob-pend-${row.id}`}
                    className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {row.applicant?.name || "Employee"}
                        </p>
                        {row.applicant?.email && (
                          <p className="text-xs text-slate-500">{row.applicant.email}</p>
                        )}
                      </div>
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                        {val.leave_type}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800">
                        {formatDateRangeDDMMYYYY(val.start_date, val.end_date)}
                      </span>
                      <span className="font-semibold text-indigo-600">{val.days} Days</span>
                    </div>

                    {(val.is_unpaid_leave || (val.lwp_converted && Number(val.lwp_units) > 0)) && (
                      <LeavePayBadges
                        leaveType={val.leave_type}
                        paidUnits={val.paid_units}
                        lwpUnits={val.is_unpaid_leave ? val.days : val.lwp_units}
                        leaveUnit={val.leave_unit || "days"}
                        lwpSource={val.lwp_source}
                        notes={val.balance_breakdown_message}
                        isUnpaidLeave={val.is_unpaid_leave}
                        hideWhenPurePaid
                      />
                    )}

                    {val.reason && (
                      <p className="text-xs text-slate-600 bg-slate-50 rounded p-2">
                        {val.reason}
                      </p>
                    )}

                    {canAct ? (
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          size="sm"
                          variant="primary"
                          className="flex-1"
                          onClick={() => setReviewDialog({ request: row, action: "approve" })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          className="flex-1"
                          onClick={() => setReviewDialog({ request: row, action: "reject" })}
                        >
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                        ⏳ {waitingMessage}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Approval Table */}
            <div className="hidden md:block bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
              <DataTable columns={pendingColumns} rows={pendingApprovals} rowKey="id" />
            </div>
          </>
        )}
      </div>

      {/* Apply Leave Modal */}
      {applyDialogOpen && (
        <ApplyLeaveDialog
          open={applyDialogOpen}
          onClose={() => setApplyDialogOpen(false)}
          onSaved={() => {
            reloadMy();
            reloadMyBalances();
            reloadMyLwp();
            reloadPending();
            setCalendarRefreshToken((c) => c + 1);
          }}
        />
      )}

      {/* My LWP History Modal */}
      {lwpModalOpen && (
        <LwpHistoryModal
          open={lwpModalOpen}
          onClose={() => setLwpModalOpen(false)}
          title={`My Leave Without Pay (LWP) History — ${currentYear}`}
          subtitle="All approved Unpaid Leave & LWP overflow entries with exact dates."
          records={myLwp.items || []}
        />
      )}

      {/* Approval / Rejection Remarks Modal */}
      {reviewDialog && (
        <Modal
          open={Boolean(reviewDialog)}
          onClose={() => setReviewDialog(null)}
          title={reviewDialog.action === "approve" ? "Approve Leave Request" : "Reject Leave Request"}
          size="md"
        >
          <form onSubmit={handleReviewSubmit} className="space-y-4">
            <p className="text-sm text-slate-600">
              {reviewDialog.action === "approve" ? (
                reviewDialog.request?.values?.approval_steps?.length > 1 &&
                reviewDialog.request?.values?.approval_mode === "parallel" ? (
                  `Are you sure you want to record your parallel approval for ${reviewDialog.request?.applicant?.name}? If other parallel approvers are still pending, the request will await their approval before final deduction.`
                ) : reviewDialog.request?.values?.approval_steps?.length > 1 &&
                  (reviewDialog.request?.values?.current_step || 0) + 1 <
                    reviewDialog.request?.values?.approval_steps?.length ? (
                  `Are you sure you want to approve Step ${(reviewDialog.request?.values?.current_step || 0) + 1} of ${reviewDialog.request?.values?.approval_steps?.length} for ${reviewDialog.request?.applicant?.name}? This will advance the application to the next approver in the chain.`
                ) : (
                  `Are you sure you want to grant final approval for this request of ${reviewDialog.request?.values?.days} day(s) for ${reviewDialog.request?.applicant?.name}? This will complete the approval chain and deduct the days from their leave balance ledger.`
                )
              ) : (
                `Are you sure you want to reject this request for ${reviewDialog.request?.applicant?.name}? This will reject the leave application.`
              )}
            </p>

            <Textarea
              id="approver-remarks"
              label="Remarks / Comments"
              rows={3}
              placeholder="Enter remarks or handover guidance..."
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setReviewDialog(null)}
                disabled={actionPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={reviewDialog.action === "approve" ? "primary" : "danger"}
                loading={actionPending}
              >
                Confirm {reviewDialog.action === "approve" ? "Approval" : "Rejection"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Cancel Request Confirmation */}
      {cancelTarget && (
        <ConfirmDialog
          open={Boolean(cancelTarget)}
          title="Cancel Leave Request"
          message={`Are you sure you want to cancel your leave request for ${formatDateRangeDDMMYYYY(cancelTarget.values?.start_date, cancelTarget.values?.end_date)}?`}
          confirmLabel="Cancel Request"
          tone="danger"
          loading={actionPending}
          onConfirm={handleCancelRequest}
          onCancel={() => setCancelTarget(null)}
        />
      )}
    </div>
  );
}

