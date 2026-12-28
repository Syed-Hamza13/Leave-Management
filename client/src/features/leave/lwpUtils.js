export function formatLwpSourceLabel(source) {
  switch (source) {
    case "direct_lwp":
      return "Applied as Unpaid Leave";
    case "monthly_limit_overflow":
      return "Monthly limit exceeded";
    case "balance_exhausted":
      return "Paid balance exhausted";
    default:
      return "Converted to LWP";
  }
}

export function lwpSourceTone(source) {
  switch (source) {
    case "direct_lwp":
      return "danger";
    case "monthly_limit_overflow":
      return "warning";
    case "balance_exhausted":
      return "warning";
    default:
      return "neutral";
  }
}

export function inferLwpSource(row) {
  if (!row) return null;
  if (row.lwpSource) return row.lwpSource;
  if (row.lwp_source) return row.lwp_source;
  if (row.is_unpaid_leave || row.payType === "unpaid") return "direct_lwp";
  const msg = String(row.balance_breakdown_message || row.notes || "").toLowerCase();
  if (msg.startsWith("monthly limit")) return "monthly_limit_overflow";
  if (Number(row.paid_units ?? row.paidUnits ?? 0) > 0) return "monthly_limit_overflow";
  if (Number(row.lwp_units ?? row.lwpUnits ?? 0) > 0) return "balance_exhausted";
  return null;
}

export function shortLeaveTypeName(leaveType) {
  const lower = String(leaveType || "").toLowerCase();
  if (lower.includes("without pay")) return "LWP";
  if (lower.includes("privilege")) return "PL";
  if (lower.includes("casual")) return "CL";
  if (lower.includes("short")) return "Short";
  if (lower.includes("optional")) return "Opt";
  if (lower.includes("maternity")) return "Mat";
  if (lower.includes("paternity")) return "Pat";
  return String(leaveType || "").trim() || "Leave";
}
