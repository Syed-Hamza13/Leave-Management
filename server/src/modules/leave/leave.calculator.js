import { badRequest } from "../../lib/appError.js";

/**
 * Leave Duration & Sandwich Rule Calculator
 * 
 * Supports configurable working weeks (e.g. Eklavya's 6-day week),
 * public holidays, half-day sessions, short-leave slots, and sandwich rules.
 */

export const DEFAULT_CALCULATION_CONFIG = {
  workingDaysPerWeek: 6, // 6-day working week (Monday - Saturday)
  weeklyOffDays: [0], // 0 = Sunday
  applySandwichRule: true,
  sandwichThresholdDays: 7, // If duration <= 7, sandwiched weekly off/holidays are NOT counted. If >= 8, they ARE counted.
  leastCountDays: 0.5, // Minimum unit for general leave (half day)
  shortLeaveHours: 2, // Short leave duration
  shortLeaveSlotsPerYear: 24, // 24 slots of 2 hours (= 6 days)
  maxAccumulationDays: 180, // Max carry-forward accumulation
  defaultNoticeDaysNormal: 2, // Application at least 2 days in advance
  defaultNoticeDaysLong: 7, // For leave > 6 days, at least 1 week in advance
  longLeaveThresholdDays: 6,
  approverSlaHours: 48, // Approver must act within 48 hours
};

/**
 * Formats a Date object to YYYY-MM-DD
 */
export function formatDateKey(date) {
  const d = new Date(date);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Calculates days between start and end date inclusive.
 */
export function calculateLeaveDuration({
  startDate,
  endDate,
  session = "full_day",
  leaveType = "",
  holidays = [],
  config = {},
}) {
  const cfg = { ...DEFAULT_CALCULATION_CONFIG, ...config };
  const holidaySet = new Set((holidays || []).map((h) => (typeof h === "string" ? h : h.date)));
  const offDaySet = new Set(cfg.weeklyOffDays || [0]);

  const start = new Date(startDate);
  const end = new Date(endDate || startDate);

  // Normalize times to midnight UTC to prevent daylight saving / timezone drift
  start.setHours(0, 0, 0, 0);
  end.setHours(0, 0, 0, 0);

  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    throw badRequest("Invalid start or end date provided.", { code: "INVALID_DATE" });
  }

  if (end < start) {
    throw badRequest("End date cannot be earlier than start date.", { code: "INVALID_DATE_RANGE" });
  }

  // Handle single day half-day session or short leave
  const isSameDay = formatDateKey(start) === formatDateKey(end);
  const isHalfDay = isSameDay && (session === "first_half" || session === "second_half");
  const isShortLeave = isSameDay && (session === "short_leave" || String(leaveType).toLowerCase().includes("short"));

  const breakdown = [];
  let current = new Date(start);

  let workingDaysCount = 0;
  let weeklyOffCount = 0;
  let holidayCount = 0;

  while (current <= end) {
    const dateKey = formatDateKey(current);
    const dayOfWeek = current.getDay();
    const isWeeklyOff = offDaySet.has(dayOfWeek);
    const isHoliday = holidaySet.has(dateKey);
    const isWorkingDay = !isWeeklyOff && !isHoliday;

    if (isWorkingDay) {
      workingDaysCount++;
    } else if (isWeeklyOff) {
      weeklyOffCount++;
    } else if (isHoliday) {
      holidayCount++;
    }

    breakdown.push({
      date: dateKey,
      dayOfWeek,
      isWorkingDay,
      isWeeklyOff,
      isHoliday,
    });

    current.setDate(current.getDate() + 1);
  }

  const totalCalendarDays = breakdown.length;

  // Sandwich rule check:
  // Only applied when enabled globally & for the leave type and duration exceeds threshold (e.g. > 7 days).
  const threshold = Number(cfg.sandwichThresholdDays) || 7;
  const isSandwiched = Boolean(cfg.applySandwichRule !== false) && totalCalendarDays > threshold;

  let calculatedDays = 0;
  let sandwichedDaysCount = 0;

  if (isShortLeave) {
    calculatedDays = 0.25; // 2 hours = 1 slot (out of 24)
  } else if (isHalfDay) {
    calculatedDays = 0.5;
  } else if (isSandwiched) {
    // If leave is 8 days or more, all calendar days (including weekly offs and holidays) are counted
    calculatedDays = totalCalendarDays;
    sandwichedDaysCount = weeklyOffCount + holidayCount;
  } else {
    // If leave is 7 days or less, only working days are counted
    calculatedDays = workingDaysCount;
    sandwichedDaysCount = 0;
  }

  // Mark in breakdown whether each day is counted
  for (const day of breakdown) {
    if (isSandwiched) {
      day.isCounted = true;
    } else {
      day.isCounted = day.isWorkingDay;
    }
  }

  return {
    startDate: formatDateKey(start),
    endDate: formatDateKey(end),
    totalCalendarDays,
    workingDaysCount,
    weeklyOffCount,
    holidayCount,
    sandwichedDaysCount,
    isSandwiched,
    calculatedDays,
    session,
    breakdown,
  };
}

function parseLocalCalendarDate(dateInput) {
  if (typeof dateInput === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateInput.trim());
    if (m) {
      return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }
  }
  const d = new Date(dateInput);
  d.setHours(0, 0, 0, 0);
  return d;
}

/**
 * Returns today's YYYY-MM-DD calendar key in the configured platform timezone.
 */
export function getTodayDateKey(timeZone = "Asia/Kolkata") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return formatDateKey(new Date());
  }
}

/**
 * Validates advance notice period requirements using per-leave-type usage policy when present.
 */
export function checkNoticeRequirement({
  startDate,
  endDate = null,
  calculatedDays,
  isEmergency = false,
  leaveType = "",
  usagePolicy = null,
  todayDateKey = null,
  config = {},
}) {
  const cfg = { ...DEFAULT_CALCULATION_CONFIG, ...config };
  const todayKey = todayDateKey || formatDateKey(new Date());
  const today = parseLocalCalendarDate(todayKey);
  const start = parseLocalCalendarDate(startDate);
  const end = endDate ? parseLocalCalendarDate(endDate) : start;
  const diffTime = start.getTime() - today.getTime();
  const actualDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  if (start < today || end < today) {
    return {
      isValid: false,
      isBlocked: true,
      isPastDate: true,
      enforcement: "block",
      requiredDays: 0,
      actualDays,
      isEmergency: Boolean(isEmergency),
      message: "Past dates are not allowed. Start and end date must be today or later.",
    };
  }

  if (isEmergency) {
    return {
      isValid: true,
      isBlocked: false,
      enforcement: "none",
      requiredDays: 0,
      actualDays: Math.max(0, actualDays),
      isEmergency: true,
      message: "Emergency leave exception applied.",
    };
  }

  const noticeMode = usagePolicy?.noticeMode || "by_duration";
  if (noticeMode === "none") {
    return {
      isValid: true,
      isBlocked: false,
      enforcement: "none",
      requiredDays: 0,
      actualDays: Math.max(0, actualDays),
      isEmergency: false,
      message: "No advance notice required.",
    };
  }

  let requiredDays = 0;
  if (noticeMode === "fixed") {
    requiredDays = Math.max(
      0,
      Number(usagePolicy?.noticeDaysNormal ?? cfg.defaultNoticeDaysNormal ?? 2) || 0
    );
  } else {
    const threshold = Math.max(
      0,
      Number(usagePolicy?.noticeThresholdDays ?? cfg.longLeaveThresholdDays ?? 6) || 0
    );
    const shortNotice = Math.max(
      0,
      Number(usagePolicy?.noticeDaysNormal ?? cfg.defaultNoticeDaysNormal ?? 2) || 0
    );
    const longNotice = Math.max(
      0,
      Number(usagePolicy?.noticeDaysLong ?? cfg.defaultNoticeDaysLong ?? 7) || 0
    );
    requiredDays = calculatedDays > threshold ? longNotice : shortNotice;
  }

  const isValid = actualDays >= requiredDays;
  const enforcement = usagePolicy?.noticeAction === "block" ? "block" : "warn";
  const isBlocked = !isValid && enforcement === "block";

  if (isValid) {
    return {
      isValid: true,
      isBlocked: false,
      enforcement,
      requiredDays,
      actualDays: Math.max(0, actualDays),
      isEmergency: false,
      message: `Advance notice met (${requiredDays} day(s) required).`,
    };
  }

  const customTemplate =
    usagePolicy?.noticeMessageTemplate && String(usagePolicy.noticeMessageTemplate).trim();
  const defaultTemplate =
    requiredDays === 1
      ? "Please apply at least 1 day in advance."
      : "Advance notice required: Please apply at least {requiredDays} day(s) in advance.";

  const template = customTemplate || defaultTemplate;
  const message = template
    .replace(/\{requiredDays\}/gi, String(requiredDays))
    .replace(/\{actualDays\}/gi, String(Math.max(0, actualDays)))
    .replace(/\{days\}/gi, String(calculatedDays ?? 0))
    .replace(/\{leaveType\}/gi, String(leaveType || "Leave"));

  return {
    isValid: false,
    isBlocked,
    enforcement,
    requiredDays,
    actualDays: Math.max(0, actualDays),
    isEmergency: false,
    message,
  };
}

