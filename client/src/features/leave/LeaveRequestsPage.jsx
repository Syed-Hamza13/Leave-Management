import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Link, useSearchParams } from "react-router-dom";
import Badge from "../../components/ui/Badge.jsx";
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
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";
import ApplyLeaveDialog from "./ApplyLeaveDialog.jsx";
import LeavePayBadges from "./LeavePayBadges.jsx";
import LwpHistoryModal from "./LwpHistoryModal.jsx";

/**
 * Reusable floating React Portal tooltip to prevent ANY table boundary clipping or scrollbars.
 */
function FloatingTooltip({ title, content, align = "right", children }) {
  const [coords, setCoords] = useState(null);

  function handleMouseEnter(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    setCoords({
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: window.innerWidth - rect.right,
    });
  }

  function handleMouseLeave() {
    setCoords(null);
  }

  useEffect(() => {
    if (!coords) return undefined;
    const handleScroll = () => setCoords(null);
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [coords]);

  const showBelow = coords && coords.top < 130;
  const alignLeft = align === "left";

  return (
    <div
      className="inline-flex items-center"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {children}

      {coords &&
        content &&
        createPortal(
          <div
            style={{
              position: "fixed",
              top: showBelow ? coords.bottom + 10 : coords.top - 10,
              ...(alignLeft
                ? { left: Math.max(16, coords.left) }
                : { right: Math.max(16, coords.right) }),
              transform: showBelow ? "none" : "translateY(-100%)",
              zIndex: 99999,
            }}
            className="pointer-events-none w-72 rounded-xl bg-slate-900/95 backdrop-blur-xs p-3 text-xs text-white shadow-2xl whitespace-pre-line text-center border border-slate-700/80 animate-in fade-in duration-150"
          >
            {title && (
              <div className="font-semibold text-amber-300 text-[11px] mb-1 flex items-center justify-center gap-1">
                <span>{title}</span>
              </div>
            )}
            <div className="text-slate-200 text-xs leading-relaxed font-normal">
              {content}
            </div>

            {showBelow ? (
              <div
                className={`absolute bottom-full ${alignLeft ? "left-6" : "right-8"} -mb-px border-4 border-transparent border-b-slate-900/95`}
              />
            ) : (
              <div
                className={`absolute top-full ${alignLeft ? "left-6" : "right-8"} -mt-px border-4 border-transparent border-t-slate-900/95`}
              />
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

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
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") === "pending" ? "pending" : "my";
  const setActiveTab = (tab) => {
    setSearchParams(tab === "pending" ? { tab: "pending" } : {}, { replace: true });
  };
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [lwpModalOpen, setLwpModalOpen] = useState(false);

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
  } = useAsyncData("leave-my-requests", () => leaveApi.myRequests());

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

  const myRequests = myData?.data?.items ?? [];
  const pendingApprovals = pendingData?.data?.items ?? [];
  const allMyBalances = myBalancesData?.data ?? [];
  const hasUnpaidType = allMyBalances.some((b) => b.payType === "unpaid");
  const myBalances = allMyBalances.filter(
    (b) =>
      b.isEligible !== false &&
      b.payType !== "unpaid" &&
      (b.leaveCategory !== "special" || b.isInitialized || Number(b.availed) > 0)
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
  }

  function getStatusTone(status) {
    switch (status) {
      case "Approved":
        return "success";
      case "Pending Approval":
        return "warning";
      case "Rejected":
        return "danger";
      case "Cancelled":
        return "neutral";
      default:
        return "info";
    }
  }

  const myColumns = [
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
      header: "Dates",
      render: (row) => {
        const val = row.values || row;
        return (
          <span className="text-sm text-slate-700 whitespace-nowrap">
            {formatDateRangeDDMMYYYY(val.start_date, val.end_date)}
          </span>
        );
      },
    },
    {
      key: "days",
      header: "Duration",
      render: (row) => {
        const val = row.values || row;
        return (
          <div className="text-sm space-y-1">
            <span className="font-semibold text-slate-800">{val.days} Days</span>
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
            {val.sandwiched_days > 0 ? (
              <span className="block text-[11px] text-amber-600">
                (Includes {val.sandwiched_days} sandwiched day)
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      key: "status",
      header: "Status",
      render: (row) => {
        const val = row.values || row;
        if (val.status === "Pending Approval" && row.statusTooltip) {
          return (
            <FloatingTooltip
              title={row.statusTooltipTitle || "Approval Progress"}
              content={row.statusTooltip}
              align="left"
            >
              <span className="inline-flex cursor-help items-center gap-1">
                <Badge tone={getStatusTone(val.status)}>{val.status}</Badge>
              </span>
            </FloatingTooltip>
          );
        }
        return <Badge tone={getStatusTone(val.status)}>{val.status}</Badge>;
      },
    },
    {
      key: "reason",
      header: "Reason / Notes",
      render: (row) => {
        const val = row.values || row;
        return <span className="text-xs text-slate-600 line-clamp-2">{val.reason || "—"}</span>;
      },
    },
    {
      key: "actions",
      header: "",
      render: (row) => {
        const val = row.values || row;
        return val.status === "Pending Approval" ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
            onClick={() => setCancelTarget(row)}
          >
            Cancel
          </Button>
        ) : null;
      },
    },
  ];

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
    <div className="p-6 space-y-6">
      {/* Header Action Bar with Tabs and Apply Button */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-2">
        <nav className="flex space-x-6">
          <button
            type="button"
            className={`pb-3 text-sm font-semibold transition-colors border-b-2 ${
              activeTab === "my"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("my")}
          >
            My Applications ({myRequests.length})
          </button>

          <button
            type="button"
            className={`pb-3 text-sm font-semibold transition-colors border-b-2 flex items-center gap-2 ${
              activeTab === "pending"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            onClick={() => setActiveTab("pending")}
          >
            <span>Pending My Approval</span>
            {pendingApprovals.length > 0 && (
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500 text-white">
                {pendingApprovals.length}
              </span>
            )}
          </button>
        </nav>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/leave/calendar">
            <Button variant="secondary">Calendar &amp; Monthly Report</Button>
          </Link>
          <Button variant="primary" onClick={() => setApplyDialogOpen(true)}>
            + Apply for Leave
          </Button>
        </div>
      </div>

      {busy ? (
        <LoadingState label="Loading leave requests..." />
      ) : activeTab === "my" ? (
        <div className="space-y-5">
          {(myBalances.length > 0 || myLwp.totalCount > 0 || hasUnpaidType) && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {myBalances.map((bal) => {
                const isUnlimited = bal.isUnlimited || Number(bal.allocatedQuota) === -1;
                const rem = Number(bal.closingBalance) || 0;
                const alloc = Number(bal.allocatedQuota) || 0;
                return (
                  <div
                    key={bal.leaveType}
                    className="bg-white rounded-lg border border-slate-200 px-4 py-3 shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-xs font-semibold text-slate-600 truncate"
                        title={bal.leaveType}
                      >
                        {bal.leaveType}
                      </span>
                      {bal.leaveUnit && (
                        <span className="text-[10px] uppercase tracking-wider text-slate-400">
                          {bal.leaveUnit}
                          {bal.isMonthlyAllowance ? " / mo" : ""}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span
                        className={`text-xl font-bold ${
                          isUnlimited
                            ? "text-indigo-600"
                            : rem > 0
                              ? "text-emerald-700"
                              : "text-rose-600"
                        }`}
                      >
                        {isUnlimited ? "∞" : Number.isInteger(rem) ? rem : Number(rem.toFixed(2))}
                      </span>
                      {!isUnlimited && (
                        <span className="text-xs text-slate-400">
                          / {Number.isInteger(alloc) ? alloc : Number(alloc.toFixed(2))}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {(myLwp.totalCount > 0 || hasUnpaidType) && (
                <button
                  type="button"
                  onClick={() => setLwpModalOpen(true)}
                  className={`text-left rounded-lg border px-4 py-3 shadow-sm transition-colors ${
                    Number(myLwp.totalDays) > 0
                      ? "border-amber-300 bg-amber-50/70 hover:bg-amber-50"
                      : "border-slate-200 bg-white hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-amber-900 truncate">
                      LWP Taken ({currentYear})
                    </span>
                    <span className="text-[10px] uppercase tracking-wider text-amber-700">
                      Unpaid
                    </span>
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-2">
                    <span
                      className={`text-xl font-bold ${
                        Number(myLwp.totalDays) > 0 ? "text-rose-700" : "text-slate-600"
                      }`}
                    >
                      {Number.isInteger(Number(myLwp.totalDays))
                        ? myLwp.totalDays
                        : Number(Number(myLwp.totalDays).toFixed(2))}
                    </span>
                    <span className="text-[11px] font-medium text-indigo-600">
                      {myLwp.totalCount > 0 ? `${myLwp.totalCount} entry →` : "No LWP"}
                    </span>
                  </div>
                </button>
              )}
            </div>
          )}

          {myRequests.length === 0 ? (
            <EmptyState
              title="No Leave Applications"
              description="You haven't submitted any leave applications yet."
              action={
                <Button variant="primary" onClick={() => setApplyDialogOpen(true)}>
                  Apply for Leave
                </Button>
              }
            />
          ) : (
            <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
              <DataTable columns={myColumns} rows={myRequests} rowKey="id" />
            </div>
          )}
        </div>
      ) : pendingApprovals.length === 0 ? (
        <EmptyState
          title="All Caught Up!"
          description="There are no pending leave requests awaiting your approval."
        />
      ) : (
        <div className="bg-white rounded-lg border border-slate-200 shadow-sm overflow-hidden">
          <DataTable columns={pendingColumns} rows={pendingApprovals} rowKey="id" />
        </div>
      )}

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

