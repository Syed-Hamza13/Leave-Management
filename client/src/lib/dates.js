import { DEFAULT_TIMEZONE, parseUtcDate } from "./timezones.js";

/**
 * Formats a date string or timestamp into Indian standard DD/MM/YYYY format.
 * Pure YYYY-MM-DD calendar strings are formatted without timezone shifting.
 */
export function formatDateDDMMYYYY(
  input,
  { fallback = "—", timezone = DEFAULT_TIMEZONE } = {}
) {
  if (input === null || input === undefined || input === "") return fallback;

  const raw = String(input).trim();
  if (!raw) return fallback;

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnlyMatch) {
    return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1]}`;
  }

  const parsed = parseUtcDate(raw);
  if (!parsed) {
    const prefixMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    return prefixMatch ? `${prefixMatch[3]}/${prefixMatch[2]}/${prefixMatch[1]}` : raw;
  }

  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone || DEFAULT_TIMEZONE,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).formatToParts(parsed);

    const day = parts.find((p) => p.type === "day")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const year = parts.find((p) => p.type === "year")?.value;
    if (day && month && year) {
      return `${day}/${month}/${year}`;
    }
  } catch {
    // Fallback below
  }

  const d = String(parsed.getDate()).padStart(2, "0");
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const y = parsed.getFullYear();
  return `${d}/${m}/${y}`;
}

export function formatDateRangeDDMMYYYY(startDate, endDate, { fallback = "—" } = {}) {
  if (!startDate) return fallback;
  const start = formatDateDDMMYYYY(startDate, { fallback });
  if (!endDate || String(endDate).slice(0, 10) === String(startDate).slice(0, 10)) {
    return start;
  }
  const end = formatDateDDMMYYYY(endDate, { fallback });
  return `${start} to ${end}`;
}

export function formatDateTimeDDMMYYYY(
  input,
  { fallback = "—", timezone = DEFAULT_TIMEZONE } = {}
) {
  if (input === null || input === undefined || input === "") return fallback;
  const parsed = parseUtcDate(input);
  if (!parsed) return formatDateDDMMYYYY(input, { fallback, timezone });

  const datePart = formatDateDDMMYYYY(parsed, { fallback, timezone });
  try {
    const timePart = new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone || DEFAULT_TIMEZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(parsed);
    return `${datePart}, ${timePart}`;
  } catch {
    return datePart;
  }
}

export function formatReadableDateDDMMYYYY(dateKey, { fallback = "—" } = {}) {
  if (!dateKey) return fallback;
  const normalized = String(dateKey).slice(0, 10);
  const dt = new Date(`${normalized}T00:00:00`);
  const formatted = formatDateDDMMYYYY(normalized, { fallback });
  if (Number.isNaN(dt.getTime())) return formatted;
  const weekday = dt.toLocaleDateString("en-IN", { weekday: "long" });
  return `${weekday}, ${formatted}`;
}
