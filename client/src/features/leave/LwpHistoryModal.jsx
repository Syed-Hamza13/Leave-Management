import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import DataTable from "../../components/ui/DataTable.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import Modal from "../../components/ui/Modal.jsx";
import { formatDateDDMMYYYY, formatDateRangeDDMMYYYY } from "../../lib/dates.js";
import { formatLwpSourceLabel, lwpSourceTone } from "./lwpUtils.js";

function formatNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function formatDateTime(value) {
  return formatDateDDMMYYYY(value);
}

/**
 * Displays chronological Leave Without Pay (LWP) occurrences — exact dates,
 * duration, source leave type, trigger reason, and approval metadata.
 */
export default function LwpHistoryModal({
  open,
  onClose,
  title = "Leave Without Pay (LWP) History",
  subtitle = "",
  records = [],
}) {
  const totalDays = records.reduce((sum, r) => sum + (Number(r.lwpDays) || 0), 0);

  const columns = [
    {
      key: "dates",
      header: "Leave Dates",
      render: (row) => (
        <div className="text-xs font-medium text-slate-900 whitespace-nowrap">
          {formatDateRangeDDMMYYYY(row.startDate, row.endDate)}
        </div>
      ),
    },
    {
      key: "leaveType",
      header: "Leave Type",
      render: (row) => <span className="text-xs font-medium text-slate-800">{row.leaveType}</span>,
    },
    {
      key: "lwpDays",
      header: "LWP Charged",
      render: (row) => (
        <Badge tone="danger">
          {formatNum(row.lwpUnits ?? row.lwpDays)} {row.leaveUnit || "days"}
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
      header: "Reason / Note",
      render: (row) => (
        <div className="max-w-[220px] text-xs text-slate-600 line-clamp-2">
          {row.reason || row.notes || "—"}
        </div>
      ),
    },
    {
      key: "approvedAt",
      header: "Approved On",
      render: (row) => (
        <div className="text-xs text-slate-500 whitespace-nowrap">
          <div>{formatDateTime(row.approvedAt || row.createdAt)}</div>
          {row.approvedByName ? (
            <div className="text-[11px] text-slate-400">by {row.approvedByName}</div>
          ) : null}
        </div>
      ),
    },
  ];

  return (
    <Modal open={open} onClose={onClose} title={title} description={subtitle} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-4">
            <span className="text-amber-900">
              Total Entries: <strong>{records.length}</strong>
            </span>
            <span className="text-amber-900">
              Total LWP: <strong className="text-rose-700">{formatNum(totalDays)} day(s)</strong>
            </span>
          </div>
          <span className="text-amber-800">Salary deduction / unpaid leave ledger</span>
        </div>

        {records.length === 0 ? (
          <EmptyState
            title="No LWP Records Found"
            description="No Leave Without Pay occurrences have been recorded for this selection."
          />
        ) : (
          <div className="max-h-[55vh] overflow-y-auto rounded-lg border border-slate-200">
            <div className="sm:hidden divide-y divide-slate-100">
              {records.map((row) => (
                <div key={`mob-lwp-${row.id}`} className="p-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {formatDateRangeDDMMYYYY(row.startDate, row.endDate)}
                    </span>
                    <Badge tone="danger">
                      {formatNum(row.lwpUnits ?? row.lwpDays)} {row.leaveUnit || "days"}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-slate-700">{row.leaveType}</span>
                    <Badge tone={lwpSourceTone(row.lwpSource)}>
                      {formatLwpSourceLabel(row.lwpSource)}
                    </Badge>
                  </div>
                  {(row.reason || row.notes) && (
                    <p className="text-slate-500">{row.reason || row.notes}</p>
                  )}
                </div>
              ))}
            </div>
            <div className="hidden sm:block">
              <DataTable columns={columns} rows={records} rowKey="id" />
            </div>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </Modal>
  );
}
