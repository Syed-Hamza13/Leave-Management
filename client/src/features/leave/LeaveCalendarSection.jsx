import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import DataTable from "../../components/ui/DataTable.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import Select from "../../components/ui/Select.jsx";
import { MONTH_OPTIONS } from "../../components/ui/calendarOptions.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import { formatDateRangeDDMMYYYY, formatReadableDateDDMMYYYY } from "../../lib/dates.js";
import { errorMessage } from "../../services/errors.js";
import { leave as leaveApi } from "../../services/resources.js";
import { useAuth } from "../auth/AuthContext.js";

import LeavePayBadges from "./LeavePayBadges.jsx";
import { LeaveStatusBadge } from "./LeaveStatusWithTooltip.jsx";

const WEEKDAY_HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatNum(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "0";
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function getLocalTodayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;
}

function eventPillStyle(ev) {
  if (ev.status === "Pending Approval") {
    return "bg-amber-50 text-amber-900 border border-dashed border-amber-300";
  }
  if (ev.dayPayRole === "lwp" || ev.payType === "unpaid") {
    return "bg-rose-50 text-rose-800 border border-rose-200";
  }
  if (ev.dayPayRole === "mixed") {
    return "bg-amber-100 text-amber-900 border border-amber-300";
  }
  return "bg-emerald-50 text-emerald-800 border border-emerald-200";
}

function shortUserName(fullName) {
  const parts = String(fullName || "").trim().split(/\s+/);
  return parts[0] || "User";
}

function shortLeaveLabel(leaveType) {
  const lower = String(leaveType || "").toLowerCase();
  if (lower.includes("without pay")) return "LWP";
  if (lower.includes("privilege")) return "PL";
  if (lower.includes("casual")) return "CL";
  if (lower.includes("short")) return "Short";
  if (lower.includes("optional")) return "Opt";
  if (lower.includes("maternity")) return "Mat";
  if (lower.includes("paternity")) return "Pat";
  return String(leaveType || "").slice(0, 8);
}

function formatCalendarEventLabel(ev, isTeamView) {
  const hasPaid = Number(ev.paidUnits) > 0 && ev.payType !== "unpaid";
  const isLwpDay =
    ev.payType === "unpaid" ||
    ev.dayPayRole === "lwp" ||
    ev.dayPayRole === "mixed";

  let typeText;
  if (isLwpDay && !hasPaid) {
    typeText = ev.isShortLeave ? "LWP · 2h" : "LWP";
  } else if (isLwpDay && hasPaid) {
    typeText = `${shortLeaveLabel(ev.leaveType)} · LWP`;
  } else {
    typeText = `${shortLeaveLabel(ev.leaveType)}${ev.isShortLeave ? " · 2h" : ""}`;
  }

  return isTeamView ? `${shortUserName(ev.userName)} · ${typeText}` : typeText;
}

/**
 * Reusable interactive Leave Calendar + Monthly Breakdown section.
 * Used in both "My Leaves & Calendar" (personal mode) and "Team Calendar & Report" (team mode).
 */
export default function LeaveCalendarSection({
  mode = "personal",
  refreshToken = 0,
  myRequestsById = null,
  allMyRequests = [],
  myBalances = [],
  myLwp = null,
  hasUnpaidType = false,
  onOpenLwpHistory = null,
  onCancelRequest = null,
}) {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const todayDateKey = getLocalTodayKey();
  const now = new Date();
  const isTeamMode = mode === "team";

  const initialYear = Number(searchParams.get("year")) || now.getFullYear();
  const initialMonth = Number(searchParams.get("month")) || now.getMonth() + 1;
  const initialUserParam = isTeamMode ? searchParams.get("userId") || "all" : String(user?.id || "");

  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [selectedUserFilter, setSelectedUserFilter] = useState(initialUserParam);
  const [viewFilter, setViewFilter] = useState("all"); // all | paid | lwp | pending
  const [historyScope, setHistoryScope] = useState("month"); // month | all (personal mode)
  const [manualSelectedDate, setManualSelectedDate] = useState(null);

  function syncTeamUrl(nextYear, nextMonth, nextUser) {
    if (!isTeamMode) return;
    const next = new URLSearchParams(searchParams);
    next.set("tab", "team");
    next.set("year", String(nextYear));
    next.set("month", String(nextMonth));
    if (nextUser && nextUser !== "all") {
      next.set("userId", String(nextUser));
    } else {
      next.delete("userId");
    }
    setSearchParams(next, { replace: true });
  }

  function handleChangeMonthYear(nextYear, nextMonth) {
    setYear(nextYear);
    setMonth(nextMonth);
    setManualSelectedDate(null);
    syncTeamUrl(nextYear, nextMonth, selectedUserFilter);
  }

  function handleStepMonth(delta) {
    const dt = new Date(year, month - 1 + delta, 1);
    handleChangeMonthYear(dt.getFullYear(), dt.getMonth() + 1);
  }

  function handleChangeUser(nextUserVal) {
    setSelectedUserFilter(nextUserVal);
    syncTeamUrl(year, month, nextUserVal);
  }

  const effectiveQueryUserId = isTeamMode ? selectedUserFilter : String(user?.id || "");
  const queryKey = `leave-calendar-section:${mode}:${year}:${month}:${effectiveQueryUserId}:${refreshToken}`;

  const { data: reportRes, loading, error, reload } = useAsyncData(queryKey, () =>
    leaveApi.getCalendarReport({
      year,
      month,
      userId: isTeamMode ? selectedUserFilter : user?.id,
    })
  );

  const report = reportRes?.data || null;
  const canViewAll = isTeamMode && Boolean(report?.canViewAll);
  const isTeamView = canViewAll && !report?.selectedUserId;

  const yearOptions = useMemo(() => {
    const base = new Date().getFullYear();
    const list = [];
    for (let y = base - 2; y <= base + 2; y += 1) {
      list.push({ value: String(y), label: String(y) });
    }
    return list;
  }, []);

  const monthOptions = useMemo(
    () =>
      MONTH_OPTIONS.map((m, idx) => ({
        value: String(idx + 1),
        label: m.label,
      })),
    []
  );

  const userOptions = useMemo(() => {
    const opts = [{ value: "all", label: "All Employees (Team Overview)" }];
    if (user?.id) {
      opts.push({ value: String(user.id), label: `My Calendar (${user.firstName || "Me"})` });
    }
    for (const u of report?.users || []) {
      if (user?.id && Number(u.id) === Number(user.id)) continue;
      opts.push({
        value: String(u.id),
        label: u.email ? `${u.fullName} (${u.email})` : u.fullName,
      });
    }
    return opts;
  }, [report?.users, user]);

  function matchesViewFilter(ev) {
    if (viewFilter === "all") return true;
    if (viewFilter === "pending") return ev.status === "Pending Approval";
    if (viewFilter === "lwp") {
      return (
        ev.dayPayRole === "lwp" ||
        ev.dayPayRole === "mixed" ||
        ev.payType === "unpaid" ||
        Number(ev.lwpUnits) > 0
      );
    }
    if (viewFilter === "paid") {
      return ev.status === "Approved" && ev.payType !== "unpaid" && Number(ev.paidUnits) > 0;
    }
    return true;
  }

  const calendarDays = useMemo(() => report?.calendarDays || [], [report?.calendarDays]);

  const activeSelectedDate = useMemo(() => {
    if (manualSelectedDate && calendarDays.some((d) => d.date === manualSelectedDate)) {
      return manualSelectedDate;
    }
    if (calendarDays.some((d) => d.date === todayDateKey)) {
      return todayDateKey;
    }
    const firstWithEvent = calendarDays.find((d) => d.events?.length > 0 || d.isHoliday);
    return firstWithEvent?.date || calendarDays[0]?.date || null;
  }, [manualSelectedDate, calendarDays, todayDateKey]);

  const selectedDayObj = useMemo(
    () => calendarDays.find((d) => d.date === activeSelectedDate) || null,
    [calendarDays, activeSelectedDate]
  );

  const leadingEmptySlots = useMemo(() => {
    if (!calendarDays.length) return 0;
    const firstDow = calendarDays[0].dayOfWeek;
    return (firstDow + 6) % 7;
  }, [calendarDays]);

  const monthRequestsFiltered = useMemo(() => {
    return (report?.requests || []).filter((req) => {
      if (viewFilter === "all") return true;
      if (viewFilter === "pending") return req.status === "Pending Approval";
      if (viewFilter === "lwp") {
        return (
          req.payType === "unpaid" ||
          Number(req.lwpDaysInMonth) > 0 ||
          Number(req.lwpUnits) > 0
        );
      }
      if (viewFilter === "paid") {
        return (
          req.status === "Approved" &&
          req.payType !== "unpaid" &&
          Number(req.paidDaysInMonth) > 0
        );
      }
      return true;
    });
  }, [report?.requests, viewFilter]);

  // In personal mode, support toggling between "This Month" (calendar-synced) and "All Requests (incl. Rejected/Cancelled)"
  const displayedRequests = useMemo(() => {
    if (isTeamMode || historyScope === "month") {
      return monthRequestsFiltered.map((r) => {
        const meta = myRequestsById?.get(Number(r.id));
        return {
          ...r,
          statusTooltip: meta?.statusTooltip || null,
          statusTooltipTitle: meta?.statusTooltipTitle || null,
          rawRecord: meta || null,
        };
      });
    }

    return (allMyRequests || [])
      .map((item) => {
        const v = item.values || item;
        return {
          id: Number(item.id),
          userId: Number(v.applicant),
          leaveType: v.leave_type,
          payType: v.is_unpaid_leave ? "unpaid" : "paid",
          leaveUnit: v.leave_unit || "days",
          status: v.status,
          startDate: v.start_date,
          endDate: v.end_date || v.start_date,
          totalDays: Number(v.days ?? 0),
          daysInMonth: Number(v.days ?? 0),
          paidUnits: Number(v.paid_units ?? v.days ?? 0),
          lwpUnits: Number(v.lwp_units ?? 0),
          lwpDaysInMonth: Number(v.lwp_days ?? 0),
          lwpSource: v.lwp_source || null,
          notes: v.balance_breakdown_message || "",
          reason: v.reason || "",
          statusTooltip: item.statusTooltip || null,
          statusTooltipTitle: item.statusTooltipTitle || null,
          rawRecord: item,
        };
      })
      .filter((req) => {
        if (viewFilter === "all") return true;
        if (viewFilter === "pending") return req.status === "Pending Approval";
        if (viewFilter === "lwp") return req.payType === "unpaid" || Number(req.lwpUnits) > 0;
        if (viewFilter === "paid") {
          return req.status === "Approved" && req.payType !== "unpaid" && Number(req.paidUnits) > 0;
        }
        return true;
      });
  }, [isTeamMode, historyScope, monthRequestsFiltered, myRequestsById, allMyRequests, viewFilter]);

  const teamUserColumns = [
    {
      key: "userName",
      header: "Employee",
      render: (row) => (
        <div>
          <div className="font-semibold text-slate-900">{row.userName}</div>
          {row.userEmail && <div className="text-xs text-slate-500">{row.userEmail}</div>}
        </div>
      ),
    },
    {
      key: "leaveTypesBreakdown",
      header: "Leave Breakdown (This Month)",
      render: (row) => (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {(row.leaveTypesBreakdown || []).map((lt) => (
            <span
              key={lt.leaveType}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                lt.payType === "unpaid" || lt.lwpUnits > 0
                  ? "border-rose-200 bg-rose-50 text-rose-800"
                  : "border-slate-200 bg-slate-50 text-slate-700"
              }`}
            >
              <span>{lt.leaveType}:</span>
              {lt.payType === "unpaid" ? (
                <strong>
                  {formatNum(lt.lwpUnits || lt.units)} {lt.leaveUnit} LWP
                </strong>
              ) : lt.lwpUnits > 0 && lt.paidUnits > 0 ? (
                <strong>
                  {formatNum(lt.paidUnits)} Paid · {formatNum(lt.lwpUnits)} LWP
                </strong>
              ) : lt.lwpUnits > 0 ? (
                <strong>
                  {formatNum(lt.lwpUnits)} {lt.leaveUnit} LWP
                </strong>
              ) : lt.units > 0 ? (
                <strong>
                  {formatNum(lt.units)} {lt.leaveUnit}
                </strong>
              ) : null}
              {lt.pendingUnits > 0 && (
                <span className="text-amber-700">({formatNum(lt.pendingUnits)} pending)</span>
              )}
            </span>
          ))}
        </div>
      ),
    },
    {
      key: "paidDays",
      header: "Paid Days",
      render: (row) => (
        <span className="font-semibold text-emerald-700">{formatNum(row.paidDays)}</span>
      ),
    },
    {
      key: "lwpDays",
      header: "LWP Days",
      render: (row) =>
        Number(row.lwpDays) > 0 ? (
          <Badge tone="danger">{formatNum(row.lwpDays)} d</Badge>
        ) : (
          <span className="text-xs text-slate-400">0</span>
        ),
    },
    {
      key: "pendingDays",
      header: "Pending",
      render: (row) =>
        Number(row.pendingDays) > 0 ? (
          <Badge tone="warning">{formatNum(row.pendingDays)} d</Badge>
        ) : (
          <span className="text-xs text-slate-400">0</span>
        ),
    },
    {
      key: "actions",
      header: "Calendar",
      render: (row) => (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => handleChangeUser(String(row.userId))}
        >
          View Calendar →
        </Button>
      ),
    },
  ];

  const requestColumns = [
    ...(isTeamView
      ? [
          {
            key: "employee",
            header: "Employee",
            render: (row) => (
              <div>
                <div className="font-medium text-slate-900">{row.userName}</div>
                {row.userEmail && <div className="text-xs text-slate-500">{row.userEmail}</div>}
              </div>
            ),
          },
        ]
      : []),
    {
      key: "dates",
      header: "Dates",
      render: (row) => (
        <span className="text-sm font-medium text-slate-800 whitespace-nowrap">
          {formatDateRangeDDMMYYYY(row.startDate, row.endDate)}
        </span>
      ),
    },
    {
      key: "leaveType",
      header: "Leave Type",
      render: (row) => (
        <div className="flex items-center justify-center gap-1.5 flex-wrap">
          <span className="font-medium text-slate-800">{row.leaveType}</span>
          {row.payType === "unpaid" && <Badge tone="danger">Unpaid</Badge>}
        </div>
      ),
    },
    {
      key: "daysInMonth",
      header: "Duration",
      render: (row) => (
        <span className="text-sm font-semibold text-slate-800">
          {formatNum(row.daysInMonth)} day(s)
        </span>
      ),
    },
    {
      key: "lwpBreakdown",
      header: "Paid / LWP Details",
      render: (row) => (
        <LeavePayBadges
          leaveType={row.leaveType}
          payType={row.payType}
          paidUnits={row.paidUnits}
          lwpUnits={row.payType === "unpaid" ? row.lwpDaysInMonth || row.daysInMonth : row.lwpUnits}
          leaveUnit={row.leaveUnit}
          lwpSource={row.lwpSource}
          notes={row.notes}
          centered
        />
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <LeaveStatusBadge
          status={row.status}
          tooltipTitle={row.statusTooltipTitle}
          tooltipContent={row.statusTooltip}
        />
      ),
    },
    {
      key: "reason",
      header: "Reason",
      render: (row) => (
        <span className="text-xs text-slate-600 line-clamp-2 max-w-[220px]">
          {row.reason || "—"}
        </span>
      ),
    },
    ...(!isTeamMode && onCancelRequest
      ? [
          {
            key: "actions",
            header: "",
            render: (row) =>
              row.status === "Pending Approval" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                  onClick={() =>
                    onCancelRequest(
                      row.rawRecord || {
                        id: row.id,
                        values: { start_date: row.startDate, end_date: row.endDate },
                      }
                    )
                  }
                >
                  Cancel
                </Button>
              ) : null,
          },
        ]
      : []),
  ];

  const monthLabel = MONTH_OPTIONS[month - 1]?.label || `Month ${month}`;
  const summary = report?.summary || {};
  const balanceYear = myBalances[0]?.year || now.getFullYear();

  const hasMonthlyBreakdown = (report?.byLeaveType || []).length > 0;

  return (
    <div className="space-y-3">
      {/* Unified Self-Explaining Overview Card (Personal Mode) */}
      {!isTeamMode && (myBalances.length > 0 || (myLwp?.totalCount ?? 0) > 0 || hasUnpaidType) && (
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden divide-y divide-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 px-3 sm:px-4 py-2">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900">
              My Leave Balances ({balanceYear})
            </h2>

            {((myLwp?.totalCount ?? 0) > 0 || hasUnpaidType) && (
              <button
                type="button"
                onClick={onOpenLwpHistory || undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] sm:text-xs font-medium transition-colors cursor-pointer ${
                  Number(myLwp?.totalDays) > 0
                    ? "border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span>
                  Yearly LWP:{" "}
                  <strong className={Number(myLwp?.totalDays) > 0 ? "text-rose-700" : "text-slate-900"}>
                    {formatNum(myLwp?.totalDays ?? 0)}d
                  </strong>
                </span>
                <span className="text-indigo-600 font-semibold">
                  {(myLwp?.totalCount ?? 0) > 0 ? "Dates →" : "History →"}
                </span>
              </button>
            )}
          </div>

          {myBalances.length > 0 && (
            <div className="p-2.5 sm:p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 sm:gap-2.5">
              {myBalances.map((bal) => {
                const isUnlimited = bal.isUnlimited || Number(bal.allocatedQuota) === -1;
                const rem = Number(bal.closingBalance) || 0;
                const alloc = Number(bal.allocatedQuota) || 0;
                const availed = Number(bal.availed) || 0;
                return (
                  <div
                    key={bal.leaveType}
                    className="rounded-lg border border-slate-200/90 bg-slate-50/40 px-2.5 py-2 sm:px-3"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span
                        className="text-[11px] sm:text-xs font-semibold text-slate-800 truncate"
                        title={bal.leaveType}
                      >
                        {bal.leaveType}
                      </span>
                      {bal.leaveUnit && (
                        <span className="hidden sm:inline text-[10px] uppercase tracking-wider text-slate-400">
                          {bal.leaveUnit}
                          {bal.isMonthlyAllowance ? " / mo" : ""}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 sm:mt-1 flex items-baseline gap-1">
                      <span
                        className={`text-lg sm:text-xl font-bold ${
                          isUnlimited
                            ? "text-indigo-600"
                            : rem > 0
                              ? "text-emerald-700"
                              : "text-rose-600"
                        }`}
                      >
                        {isUnlimited ? "∞" : formatNum(rem)}
                      </span>
                      {!isUnlimited && (
                        <span className="text-[11px] sm:text-xs text-slate-500">
                          <span className="sm:hidden">/ {formatNum(alloc)}</span>
                          <span className="hidden sm:inline">left of {formatNum(alloc)}</span>
                        </span>
                      )}
                    </div>
                    <div className="hidden sm:block mt-0.5 text-[11px] text-slate-500">
                      {isUnlimited
                        ? "No annual cap"
                        : `${formatNum(availed)} ${bal.leaveUnit || "days"} used${
                            bal.isMonthlyAllowance ? " this month" : " so far"
                          }`}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-slate-50/60 px-3 sm:px-4 py-2 text-[11px] sm:text-xs">
            <span className="font-semibold text-slate-700">
              {monthLabel} {year}:
            </span>
            <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-5 gap-y-1">
              <span className="text-slate-600">
                Approved:{" "}
                <strong className="text-slate-900">
                  {loading ? "…" : `${formatNum(summary.totalLeaveDaysInMonth)}d`}
                </strong>
              </span>
              <span className="hidden sm:inline text-slate-600">
                Paid:{" "}
                <strong className="text-emerald-700">
                  {loading ? "…" : `${formatNum(summary.paidDaysInMonth)} day(s)`}
                </strong>
              </span>
              <span className="text-slate-600">
                LWP:{" "}
                <strong
                  className={
                    Number(summary.lwpDaysInMonth) > 0 ? "text-rose-700" : "text-slate-800"
                  }
                >
                  {loading ? "…" : `${formatNum(summary.lwpDaysInMonth)}d`}
                </strong>
              </span>
              <span className="text-slate-600">
                Pending:{" "}
                <strong
                  className={
                    Number(summary.pendingRequests) > 0 ? "text-amber-600" : "text-slate-800"
                  }
                >
                  {loading ? "…" : summary.pendingRequests || 0}
                </strong>
              </span>
              <span className="hidden sm:inline text-slate-600">
                Holidays:{" "}
                <strong className="text-sky-700">
                  {loading ? "…" : (report?.holidays || []).length}
                </strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Compact Month & Filter Toolbar */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-3 sm:px-4 py-2.5 shadow-xs">
        <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
          <Button
            size="sm"
            variant="secondary"
            aria-label="Previous month"
            onClick={() => handleStepMonth(-1)}
          >
            <span className="sm:hidden">←</span>
            <span className="hidden sm:inline">← Prev</span>
          </Button>
          <div className="flex-1 sm:flex-initial sm:w-36 min-w-0">
            <Select
              id={`cal-month-${mode}`}
              aria-label="Month"
              value={String(month)}
              options={monthOptions}
              onChange={(e) => handleChangeMonthYear(year, Number(e.target.value))}
            />
          </div>
          <div className="w-20 sm:w-24">
            <Select
              id={`cal-year-${mode}`}
              aria-label="Year"
              value={String(year)}
              options={yearOptions}
              onChange={(e) => handleChangeMonthYear(Number(e.target.value), month)}
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Next month"
            onClick={() => handleStepMonth(1)}
          >
            <span className="sm:hidden">→</span>
            <span className="hidden sm:inline">Next →</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => handleChangeMonthYear(now.getFullYear(), now.getMonth() + 1)}
          >
            Today
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full sm:w-auto">
          <div className="grid grid-cols-4 sm:flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
            {[
              { id: "all", label: "All" },
              { id: "paid", label: "Paid" },
              { id: "lwp", label: "LWP" },
              { id: "pending", label: "Pending" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewFilter(tab.id)}
                className={`rounded-md px-2 sm:px-2.5 py-1 font-medium transition-colors ${
                  viewFilter === tab.id
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {canViewAll && (
            <div className="w-full sm:w-64">
              <Select
                id="cal-user-filter"
                aria-label="Filter by Employee"
                value={selectedUserFilter}
                options={userOptions}
                onChange={(e) => handleChangeUser(e.target.value)}
              />
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <LoadingState label="Loading leave calendar..." />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 flex items-center justify-between">
          <span>{errorMessage(error, "Could not load monthly calendar.")}</span>
          <Button size="sm" variant="secondary" onClick={reload}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          {/* Team Mode Unified Summary Strip */}
          {isTeamMode && (
            <div className="grid grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
              <div className="px-4 py-3">
                <div className="text-xs font-medium text-slate-500">
                  Approved in {monthLabel}
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-slate-900">
                    {formatNum(summary.totalLeaveDaysInMonth)}
                  </span>
                  <span className="text-xs text-slate-500">day(s)</span>
                  {isTeamView && (
                    <span className="text-xs text-indigo-600 font-medium">
                      · {summary.uniqueUsersOnLeave || 0} employee(s)
                    </span>
                  )}
                </div>
              </div>

              <div className="px-4 py-3 bg-emerald-50/30">
                <div className="text-xs font-medium text-emerald-800">Paid Leave Used</div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-emerald-700">
                    {formatNum(summary.paidDaysInMonth)}
                  </span>
                  <span className="text-xs text-emerald-700">day(s)</span>
                </div>
              </div>

              <div className={`px-4 py-3 ${Number(summary.lwpDaysInMonth) > 0 ? "bg-rose-50/40" : ""}`}>
                <div
                  className={`text-xs font-medium ${
                    Number(summary.lwpDaysInMonth) > 0 ? "text-rose-800" : "text-slate-500"
                  }`}
                >
                  LWP Charged ({monthLabel})
                </div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span
                    className={`text-xl font-bold ${
                      Number(summary.lwpDaysInMonth) > 0 ? "text-rose-700" : "text-slate-700"
                    }`}
                  >
                    {formatNum(summary.lwpDaysInMonth)}
                  </span>
                  <span className="text-xs text-slate-500">day(s)</span>
                </div>
              </div>

              <div className="px-4 py-3">
                <div className="text-xs font-medium text-slate-500">Pending &amp; Holidays</div>
                <div className="mt-0.5 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-amber-600">
                    {summary.pendingRequests || 0}
                  </span>
                  <span className="text-xs text-slate-500">pending</span>
                  <span className="text-xs text-sky-700 font-medium">
                    · {(report?.holidays || []).length} holiday(s)
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Interactive Calendar Grid + Selected Day Details */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div className="xl:col-span-8 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">
                  {monthLabel} {year}
                  {isTeamView ? " — Team Calendar" : ""}
                </h2>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                    Paid
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500" />
                    LWP / Unpaid
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                    Pending
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full bg-sky-500" />
                    Holiday
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center text-[10px] sm:text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {WEEKDAY_HEADERS.map((wd) => (
                  <div key={wd} className={`py-1 ${wd === "Sun" ? "text-slate-400" : ""}`}>
                    {wd}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                {Array.from({ length: leadingEmptySlots }).map((_, idx) => (
                  <div
                    key={`empty-${idx}`}
                    className="min-h-[46px] sm:min-h-[68px] rounded-lg bg-slate-50/50 border border-transparent"
                  />
                ))}

                {calendarDays.map((dayObj) => {
                  const isToday = dayObj.date === todayDateKey;
                  const isSelected = dayObj.date === activeSelectedDate;
                  const dayEvents = (dayObj.events || []).filter(matchesViewFilter);
                  const visibleEvents = dayEvents.slice(0, 3);
                  const overflowCount = dayEvents.length - visibleEvents.length;

                  return (
                    <button
                      key={dayObj.date}
                      type="button"
                      onClick={() => setManualSelectedDate(dayObj.date)}
                      className={`min-h-[46px] sm:min-h-[68px] rounded-lg border p-1 sm:p-1.5 text-left flex flex-col items-center sm:items-stretch justify-between sm:justify-start gap-0.5 sm:gap-1 transition-all cursor-pointer ${
                        isSelected
                          ? "border-indigo-500 ring-2 ring-indigo-500/30 bg-indigo-50/20"
                          : dayObj.isHoliday
                            ? "border-sky-200 bg-sky-50/60 hover:border-sky-300"
                            : dayObj.isWeeklyOff
                              ? "border-slate-200/80 bg-slate-50 hover:border-slate-300"
                              : "border-slate-200 bg-white hover:border-indigo-300"
                      }`}
                    >
                      <div className="flex items-center justify-center sm:justify-between gap-1 w-full">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-xs font-semibold ${
                            isToday
                              ? "bg-indigo-600 text-white"
                              : dayObj.isWeeklyOff
                                ? "text-slate-400"
                                : "text-slate-700"
                          }`}
                        >
                          {dayObj.day}
                        </span>
                        {dayObj.isHoliday ? (
                          <span
                            className="hidden sm:inline truncate rounded bg-sky-100 px-1 py-0.5 text-[9px] font-semibold text-sky-800 max-w-[70px]"
                            title={dayObj.holidayName}
                          >
                            {dayObj.holidayName}
                          </span>
                        ) : dayObj.isWeeklyOff ? (
                          <span className="hidden sm:inline text-[9px] font-medium text-slate-400">
                            Off
                          </span>
                        ) : null}
                      </div>

                      {/* Mobile Compact Colored Dots */}
                      <div className="flex sm:hidden items-center justify-center gap-0.5 min-h-[6px]">
                        {dayObj.isHoliday && (
                          <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
                        )}
                        {visibleEvents.map((ev) => {
                          const dotColor =
                            ev.status === "Pending Approval"
                              ? "bg-amber-400"
                              : ev.dayPayRole === "lwp" ||
                                  ev.dayPayRole === "mixed" ||
                                  ev.payType === "unpaid"
                                ? "bg-rose-500"
                                : "bg-emerald-500";
                          return (
                            <span
                              key={`dot-${ev.requestId}-${dayObj.date}`}
                              className={`h-1.5 w-1.5 rounded-full ${dotColor}`}
                            />
                          );
                        })}
                        {overflowCount > 0 && (
                          <span className="text-[8px] font-bold text-indigo-600 leading-none">
                            +
                          </span>
                        )}
                      </div>

                      {/* Desktop Text Pills */}
                      <div className="hidden sm:flex flex-col gap-0.5 w-full">
                        {visibleEvents.map((ev) => {
                          const label = formatCalendarEventLabel(ev, isTeamView);
                          return (
                            <span
                              key={`${ev.requestId}-${dayObj.date}`}
                              className={`block w-full truncate rounded px-1 py-0.5 text-[10px] font-medium leading-tight ${eventPillStyle(
                                ev
                              )}`}
                              title={`${ev.userName}: ${ev.leaveType} (${ev.status})`}
                            >
                              {label}
                            </span>
                          );
                        })}
                        {overflowCount > 0 && (
                          <span className="text-[10px] font-semibold text-indigo-600 pl-0.5">
                            +{overflowCount} more
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Panel: Selected Date Details + Monthly Breakdown */}
            <div className="xl:col-span-4 space-y-4">
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                      Selected Date Details
                    </p>
                    <h3 className="text-sm font-bold text-slate-900">
                      {formatReadableDateDDMMYYYY(selectedDayObj?.date, { fallback: "" })}
                    </h3>
                  </div>
                  <div className="flex items-center gap-1">
                    {selectedDayObj?.isHoliday && (
                      <Badge tone="info">{selectedDayObj.holidayName}</Badge>
                    )}
                    {selectedDayObj?.isWeeklyOff && <Badge tone="neutral">Weekly Off</Badge>}
                  </div>
                </div>

                {!selectedDayObj || selectedDayObj.events.filter(matchesViewFilter).length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-500">
                    {selectedDayObj?.isWeeklyOff
                      ? "Weekly off — no leave needed."
                      : "No leave applications on this date. Select another date on the calendar to inspect details."}
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                    {selectedDayObj.events.filter(matchesViewFilter).map((ev) => {
                      const meta = myRequestsById?.get(Number(ev.requestId));
                      return (
                        <div
                          key={`detail-${ev.requestId}`}
                          className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {isTeamView && (
                                  <span className="font-bold text-slate-900">{ev.userName}</span>
                                )}
                                <span className="font-semibold text-indigo-700">
                                  {ev.leaveType}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500">
                                {formatDateRangeDDMMYYYY(ev.startDate, ev.endDate)} (
                                {formatNum(ev.totalDays)} day{ev.totalDays === 1 ? "" : "s"})
                              </p>
                            </div>
                            <LeaveStatusBadge
                              status={ev.status}
                              tooltipTitle={meta?.statusTooltipTitle}
                              tooltipContent={meta?.statusTooltip}
                            />
                          </div>

                          <LeavePayBadges
                            leaveType={ev.leaveType}
                            payType={ev.payType}
                            paidUnits={ev.paidUnits}
                            lwpUnits={ev.payType === "unpaid" ? ev.totalDays : ev.lwpUnits}
                            leaveUnit={ev.leaveUnit}
                            lwpSource={ev.lwpSource}
                          />

                          {ev.reason && (
                            <p className="text-[11px] text-slate-600 italic">
                              &ldquo;{ev.reason}&rdquo;
                            </p>
                          )}

                          {!isTeamMode &&
                            ev.status === "Pending Approval" &&
                            onCancelRequest && (
                              <div className="pt-1 flex justify-end">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                                  onClick={() =>
                                    onCancelRequest(
                                      meta || {
                                        id: ev.requestId,
                                        values: {
                                          start_date: ev.startDate,
                                          end_date: ev.endDate,
                                        },
                                      }
                                    )
                                  }
                                >
                                  Cancel Request
                                </Button>
                              </div>
                            )}

                          {isTeamView && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => handleChangeUser(String(ev.userId))}
                                className="text-[11px] font-semibold text-indigo-600 hover:underline"
                              >
                                Open {shortUserName(ev.userName)}&apos;s Full Month →
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Monthly Breakdown by Leave Type (hidden on compact mobile screens; shown on md+) */}
              {hasMonthlyBreakdown && (
                <div className="hidden md:block rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    {monthLabel} Breakdown by Leave Type
                  </h3>

                  <div className="space-y-2">
                    {report.byLeaveType.map((lt) => (
                      <div
                        key={lt.leaveType}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-800">{lt.leaveType}</span>
                            {lt.payType === "unpaid" && (
                              <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                                Unpaid
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {lt.requestCount} application{lt.requestCount === 1 ? "" : "s"}
                          </span>
                        </div>
                        <div className="text-right space-y-0.5">
                          {lt.paidUnits > 0 && (
                            <div className="font-semibold text-emerald-700">
                              {formatNum(lt.paidUnits)} {lt.leaveUnit} Paid
                            </div>
                          )}
                          {lt.lwpUnits > 0 && (
                            <div className="font-semibold text-rose-700">
                              {formatNum(lt.lwpUnits)} {lt.leaveUnit} LWP
                            </div>
                          )}
                          {lt.pendingUnits > 0 && (
                            <div className="text-[11px] font-medium text-amber-700">
                              {formatNum(lt.pendingUnits)} {lt.leaveUnit} Pending
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Admin Team User-Wise Monthly Summary */}
          {isTeamView && (
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    User-Wise Monthly Leave Summary ({monthLabel} {year})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Shows each employee&apos;s leaves by type, Paid days, and LWP charged during{" "}
                    {monthLabel}.
                  </p>
                </div>
                <Badge tone="neutral">{(report?.byUser || []).length} employee(s)</Badge>
              </div>

              {(report?.byUser || []).length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title={`No Leaves in ${monthLabel} ${year}`}
                    description="No approved or pending leave applications fall inside this month."
                  />
                </div>
              ) : (
                <>
                  <div className="md:hidden divide-y divide-slate-100">
                    {report.byUser.map((u) => (
                      <div key={u.userId} className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {u.userName}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <Badge tone="success">Paid: {formatNum(u.paidDays)}d</Badge>
                            {Number(u.lwpDays) > 0 && (
                              <Badge tone="danger">LWP: {formatNum(u.lwpDays)}d</Badge>
                            )}
                            {Number(u.pendingDays) > 0 && (
                              <Badge tone="warning">Pending: {formatNum(u.pendingDays)}d</Badge>
                            )}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => handleChangeUser(String(u.userId))}
                        >
                          View →
                        </Button>
                      </div>
                    ))}
                  </div>
                  <div className="hidden md:block">
                    <DataTable columns={teamUserColumns} rows={report.byUser} rowKey="userId" />
                  </div>
                </>
              )}
            </div>
          )}

          {/* Monthly / Full Applications List */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-bold text-slate-900">
                {isTeamMode
                  ? `Team Applications (${monthLabel} ${year})`
                  : historyScope === "month"
                    ? `My Applications (${monthLabel} ${year})`
                    : "All My Applications"}
              </h3>

              <div className="flex items-center gap-2">
                {!isTeamMode && (
                  <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setHistoryScope("month")}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        historyScope === "month"
                          ? "bg-white text-indigo-700 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      This Month ({monthRequestsFiltered.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryScope("all")}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                        historyScope === "all"
                          ? "bg-white text-indigo-700 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      All History ({allMyRequests.length})
                    </button>
                  </div>
                )}
                <Badge tone="neutral">{displayedRequests.length} request(s)</Badge>
              </div>
            </div>

            {displayedRequests.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title={
                    isTeamMode || historyScope === "month"
                      ? `No Leave Requests in ${monthLabel} ${year}`
                      : "No Leave Applications Yet"
                  }
                  description={
                    isTeamMode || historyScope === "month"
                      ? "Switch months above or toggle All History to view past applications."
                      : "Click '+ Apply for Leave' above to submit your first leave request."
                  }
                />
              </div>
            ) : (
              <>
                {/* Mobile Fast Card History */}
                <div className="md:hidden divide-y divide-slate-100">
                  {displayedRequests.map((row) => (
                    <div key={`mob-req-${row.id}`} className="p-3.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {isTeamView && (
                            <p className="text-xs font-bold text-slate-900 truncate">
                              {row.userName}
                            </p>
                          )}
                          <p className="text-sm font-semibold text-slate-900">{row.leaveType}</p>
                        </div>
                        <LeaveStatusBadge
                          status={row.status}
                          tooltipTitle={row.statusTooltipTitle}
                          tooltipContent={row.statusTooltip}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span className="font-medium text-slate-800">
                          {formatDateRangeDDMMYYYY(row.startDate, row.endDate)}
                        </span>
                        <span className="font-semibold text-indigo-700">
                          {formatNum(row.daysInMonth)} day(s)
                        </span>
                      </div>

                      {(row.payType === "unpaid" ||
                        Number(row.lwpUnits) > 0 ||
                        Number(row.lwpDaysInMonth) > 0) && (
                        <LeavePayBadges
                          leaveType={row.leaveType}
                          payType={row.payType}
                          paidUnits={row.paidUnits}
                          lwpUnits={
                            row.payType === "unpaid"
                              ? row.lwpDaysInMonth || row.daysInMonth
                              : row.lwpUnits
                          }
                          leaveUnit={row.leaveUnit}
                          lwpSource={row.lwpSource}
                          notes={row.notes}
                          hideWhenPurePaid
                        />
                      )}

                      {row.reason && (
                        <p className="text-xs text-slate-500 line-clamp-2">{row.reason}</p>
                      )}

                      {!isTeamMode && row.status === "Pending Approval" && onCancelRequest && (
                        <div className="pt-0.5 flex justify-end">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-rose-600 hover:text-rose-700 hover:bg-rose-50"
                            onClick={() =>
                              onCancelRequest(
                                row.rawRecord || {
                                  id: row.id,
                                  values: { start_date: row.startDate, end_date: row.endDate },
                                }
                              )
                            }
                          >
                            Cancel Request
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block">
                  <DataTable columns={requestColumns} rows={displayedRequests} rowKey="id" />
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
