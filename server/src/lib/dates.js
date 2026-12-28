/**
 * Formats a calendar date string or Date object into Indian DD/MM/YYYY format
 * for user-facing messages and notification templates.
 */
export function formatDateDDMMYYYY(dateInput) {
  if (!dateInput) return "";
  const raw = String(dateInput).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return raw;
  const d = String(dt.getDate()).padStart(2, "0");
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const y = dt.getFullYear();
  return `${d}/${m}/${y}`;
}
