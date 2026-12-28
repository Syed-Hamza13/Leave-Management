import { formatDateDDMMYYYY } from "../../lib/dates.js";

/*
 * Records store typed values in a JSON payload, so a cell is rendered from the
 * value's storage family rather than from a per-type component tree.
 */
export function isEmptyValue(value) {
  if (value === null || value === undefined || value === "") return true;

  return Array.isArray(value) && value.length === 0;
}

function findOptionLabel(value, options, { numeric = false } = {}) {
  if (value === null || value === undefined || value === "") return null;
  const match = options?.find((option) =>
    numeric
      ? Number(option.value) === Number(value)
      : String(option.value) === String(value)
  );

  return match?.label ?? null;
}

export function formatRecordValue(value, { storage = "string", options = null } = {}) {
  if (isEmptyValue(value)) return "—";

  if (storage === "boolean") return value ? "Yes" : "No";

  if (storage === "date") return formatDateDDMMYYYY(value);

  if (storage === "reference") {
    if (Array.isArray(value)) {
      const labels = value
        .map((entry) => findOptionLabel(entry, options, { numeric: true }))
        .filter(Boolean);
      return labels.length > 0 ? labels.join(", ") : "—";
    }

    const label = findOptionLabel(value, options, { numeric: true });
    return label || "—";
  }

  if (Array.isArray(value)) {
    if (options && options.length > 0) {
      return value
        .map((entry) => findOptionLabel(entry, options) ?? String(entry))
        .join(", ");
    }

    return value.join(", ");
  }

  if (options && options.length > 0) {
    const label = findOptionLabel(value, options);
    if (label !== null) return label;
  }

  return String(value);
}

/*
 * A mapped submission is keyed by form field key, while a stored record is keyed
 * by column key, so both directions of that translation live in one place.
 */
export function initialValuesFromFields(fields, entries, storedValues) {
  const columnKeyByFieldKey = new Map(
    (entries ?? []).map((entry) => [entry.field.key, entry.column.key])
  );

  const values = {};

  for (const field of fields) {
    const isBoolean = field.dataType === "toggle" || field.dataType === "checkbox";

    if (storedValues) {
      const columnKey = columnKeyByFieldKey.get(field.key);
      const stored = columnKey ? storedValues[columnKey] : undefined;

      values[field.key] = isBoolean
        ? Boolean(stored ?? field.defaultValue ?? false)
        : (stored ?? null);
      continue;
    }

    values[field.key] = isBoolean ? Boolean(field.defaultValue ?? false) : (field.defaultValue ?? null);
  }

  return values;
}

/*
 * A relation picker names records by their table's display column, falling back
 * to the first visible column an administrator would recognise.
 */
export function pickDisplayKey(table) {
  if (table?.displayColumnKey) return table.displayColumnKey;

  const allowSystem = table?.storageKind === "system_leave_types";
  const preferred = (table?.columns ?? []).find(
    (column) =>
      (!column.isSystem || allowSystem) && column.isVisible && column.status === "active"
  );

  return preferred?.key ?? null;
}
