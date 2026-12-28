export const DEFAULT_TIMEZONE = "Asia/Kolkata";

export const TIMEZONE_OPTIONS = [
  { value: "Asia/Kolkata", label: "India Standard Time — IST (Asia/Kolkata, UTC+05:30)" },
  { value: "UTC", label: "Coordinated Universal Time (UTC, UTC+00:00)" },
  { value: "Asia/Dubai", label: "Gulf Standard Time (Asia/Dubai, UTC+04:00)" },
  { value: "Asia/Singapore", label: "Singapore Time (Asia/Singapore, UTC+08:00)" },
  { value: "Asia/Tokyo", label: "Japan Standard Time (Asia/Tokyo, UTC+09:00)" },
  { value: "Europe/London", label: "British Time (Europe/London, UTC+00:00/+01:00)" },
  { value: "Europe/Berlin", label: "Central European Time (Europe/Berlin, UTC+01:00/+02:00)" },
  { value: "America/New_York", label: "Eastern Time (America/New_York, UTC-05:00/-04:00)" },
  { value: "America/Los_Angeles", label: "Pacific Time (America/Los_Angeles, UTC-08:00/-07:00)" },
  { value: "Australia/Sydney", label: "Australian Eastern Time (Australia/Sydney, UTC+10:00/+11:00)" },
];

export function parseUtcDate(input) {
  if (!input) return null;
  if (input instanceof Date) return Number.isNaN(input.getTime()) ? null : input;
  const raw = String(input).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(" ", "T")}Z`
    : raw;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatTimeInTimezone(input, timezone = DEFAULT_TIMEZONE) {
  const date = parseUtcDate(input);
  if (!date) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone || DEFAULT_TIMEZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatFullDateTimeInTimezone(input, timezone = DEFAULT_TIMEZONE) {
  const date = parseUtcDate(input);
  if (!date) return "";
  try {
    const tz = timezone || DEFAULT_TIMEZONE;
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(date);
    const day = parts.find((p) => p.type === "day")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const year = parts.find((p) => p.type === "year")?.value;
    const timeStr = formatTimeInTimezone(date, tz);
    if (day && month && year) {
      return `${day}/${month}/${year}, ${timeStr}`;
    }
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(date);
  } catch {
    return date.toLocaleString("en-GB");
  }
}

export function formatNotificationTimestamp(input, timezone = DEFAULT_TIMEZONE) {
  const date = parseUtcDate(input);
  if (!date) return { relative: "", clock: "", full: "" };

  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  let relative;
  if (diffSec < 60) {
    relative = "Just now";
  } else {
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) {
      relative = `${diffMin}m ago`;
    } else {
      const diffHr = Math.floor(diffMin / 60);
      if (diffHr < 24) {
        relative = `${diffHr}h ago`;
      } else {
        const diffDay = Math.floor(diffHr / 24);
        if (diffDay < 7) {
          relative = `${diffDay}d ago`;
        } else {
          try {
            const parts = new Intl.DateTimeFormat("en-GB", {
              timeZone: timezone || DEFAULT_TIMEZONE,
              day: "2-digit",
              month: "2-digit",
              year: "numeric",
            }).formatToParts(date);
            const day = parts.find((p) => p.type === "day")?.value;
            const month = parts.find((p) => p.type === "month")?.value;
            const year = parts.find((p) => p.type === "year")?.value;
            relative = day && month && year ? `${day}/${month}/${year}` : date.toLocaleDateString("en-GB");
          } catch {
            relative = date.toLocaleDateString("en-GB");
          }
        }
      }
    }
  }

  return {
    relative,
    clock: formatTimeInTimezone(date, timezone),
    full: formatFullDateTimeInTimezone(date, timezone),
  };
}
