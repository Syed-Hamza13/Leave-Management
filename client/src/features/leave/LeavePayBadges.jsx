import Badge from "../../components/ui/Badge.jsx";
import {
  formatLwpSourceLabel,
  inferLwpSource,
  lwpSourceTone,
  shortLeaveTypeName,
} from "./lwpUtils.js";

function formatNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/**
 * Renders crisp Paid vs LWP breakdown pills with short clear LWP reason.
 * Never shows "0 Paid +" when a leave is purely LWP.
 */
export default function LeavePayBadges({
  leaveType = "",
  payType = "paid",
  paidUnits = 0,
  lwpUnits = 0,
  leaveUnit = "days",
  lwpSource = null,
  notes = "",
  isUnpaidLeave = false,
  hideWhenPurePaid = false,
  centered = false,
}) {
  const unit = leaveUnit || "days";
  const isUnpaid = Boolean(isUnpaidLeave) || payType === "unpaid";
  const paid = isUnpaid ? 0 : Number(paidUnits) || 0;
  const lwp = Number(lwpUnits) || 0;

  if (!isUnpaid && lwp <= 0) {
    if (hideWhenPurePaid) return null;
    return (
      <div className={`flex flex-wrap items-center gap-1.5 ${centered ? "justify-center" : ""}`}>
        <Badge tone="success">Paid Leave</Badge>
      </div>
    );
  }

  const effectiveSource =
    lwpSource || inferLwpSource({ is_unpaid_leave: isUnpaid, payType, paidUnits: paid, lwpUnits: lwp, notes });
  const reasonText = formatLwpSourceLabel(effectiveSource);
  const typeShort = shortLeaveTypeName(leaveType);

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${centered ? "justify-center" : ""}`}>
      {paid > 0 && !isUnpaid && (
        <Badge tone="success">
          {typeShort}: {formatNum(paid)} {unit}
        </Badge>
      )}
      {lwp > 0 ? (
        <Badge tone="danger">
          LWP: {formatNum(lwp)} {unit}
        </Badge>
      ) : (
        <Badge tone="danger">Unpaid (LWP)</Badge>
      )}
      {effectiveSource && (
        <Badge tone={lwpSourceTone(effectiveSource)}>{reasonText}</Badge>
      )}
    </div>
  );
}
