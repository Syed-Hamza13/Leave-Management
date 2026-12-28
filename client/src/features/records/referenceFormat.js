import { formatDateDDMMYYYY, formatDateTimeDDMMYYYY } from "../../lib/dates.js";
import { formatRecordValue } from "./recordValues.js";

const SEPARATOR_MAP = {
  space: " ",
  dot: " · ",
  comma: ", ",
  dash: " - ",
};

const SYSTEM_USER_FIELD_MAP = {
  id: (u) => u.id,
  email: (u) => u.email,
  first_name: (u) => u.firstName,
  last_name: (u) => u.lastName,
  status: (u) => u.status,
  last_login_at: (u) => u.lastLoginAt,
  created_at: (u) => u.createdAt,
  updated_at: (u) => u.updatedAt,
  roles: (u) =>
    Array.isArray(u.roles) && u.roles.length > 0
      ? u.roles.map((r) => r.label || r.key).join(", ")
      : null,
};

export function readTargetFieldValue(item, columnKey, { isUser = false, isEntity = false } = {}) {
  if (!item || !columnKey) return null;

  if (isUser) {
    if (Object.prototype.hasOwnProperty.call(SYSTEM_USER_FIELD_MAP, columnKey)) {
      return SYSTEM_USER_FIELD_MAP[columnKey](item);
    }
    return item.values?.[columnKey] ?? null;
  }

  if (isEntity) {
    const profileVal = item.profile?.values?.[columnKey];
    if (profileVal !== undefined && profileVal !== null && profileVal !== "") {
      return profileVal;
    }
    if (columnKey === "name") return item.name ?? null;
    if (columnKey === "status") return item.status ?? null;
    return null;
  }

  const val = item.values?.[columnKey];
  if (val !== undefined) return val;
  if (columnKey === "status") return item.status ?? null;
  return null;
}

export function formatTargetColumnValue(
  rawValue,
  columnMeta,
  { dropdownOptionsById, nestedOptionsByColumnKey, getStorage } = {}
) {
  if (rawValue === null || rawValue === undefined || rawValue === "") return null;
  if (Array.isArray(rawValue) && rawValue.length === 0) return null;

  const columnOptions =
    (columnMeta?.key && nestedOptionsByColumnKey?.get(columnMeta.key)) ??
    (columnMeta?.dataType === "dropdown"
      ? dropdownOptionsById?.get(Number(columnMeta.config?.dropdownId))
      : null);

  const storage = columnMeta && getStorage ? getStorage(columnMeta.dataType) : "string";

  if (columnMeta?.dataType === "dropdown") {
    const formatted = formatRecordValue(rawValue, { storage: "string", options: columnOptions });
    return formatted === "—" ? null : formatted;
  }

  if (
    storage === "reference" ||
    ["record_reference", "entity_reference", "user_reference"].includes(columnMeta?.dataType)
  ) {
    if (columnOptions && columnOptions.length > 0) {
      const formatted = formatRecordValue(rawValue, {
        storage: "reference",
        options: columnOptions,
      });
      return formatted === "—" ? null : formatted;
    }
    return Array.isArray(rawValue) ? rawValue.join(", ") : String(rawValue);
  }

  if (storage === "boolean" || columnMeta?.dataType === "toggle" || columnMeta?.dataType === "checkbox") {
    return rawValue ? "Yes" : "No";
  }

  if (storage === "date" || columnMeta?.dataType === "date") {
    return formatDateDDMMYYYY(rawValue);
  }

  if (
    columnMeta?.key === "last_login_at" ||
    columnMeta?.key === "created_at" ||
    columnMeta?.key === "updated_at"
  ) {
    return formatDateTimeDDMMYYYY(rawValue);
  }

  if (Array.isArray(rawValue)) {
    return rawValue.length > 0 ? rawValue.join(", ") : null;
  }

  return String(rawValue);
}

/**
 * Resolves the inline display string and structured tooltip rows for one
 * referenced user, managed record, or organization entity.
 */
export function buildReferencePresentation({
  item,
  tableMeta = null,
  columnsByKey = new Map(),
  dropdownOptionsById = new Map(),
  nestedOptionsByColumnKey = new Map(),
  getStorage = null,
  fallbackLabel = "",
  isUser = false,
  isEntity = false,
  fallbackDisplayKey = null,
}) {
  const refConfig = tableMeta?.referenceConfig ?? {};
  const configuredDisplay = Array.isArray(refConfig.displayColumns)
    ? refConfig.displayColumns
    : [];

  let displayKeys = configuredDisplay;
  if (displayKeys.length === 0) {
    if (tableMeta?.displayColumnKey) {
      displayKeys = [tableMeta.displayColumnKey];
    } else if (isUser) {
      displayKeys = ["first_name", "last_name"];
    } else if (fallbackDisplayKey) {
      displayKeys = [fallbackDisplayKey];
    }
  }

  const separator = SEPARATOR_MAP[refConfig.separator] ?? " ";
  const displayParts = displayKeys
    .map((key) => {
      const col = columnsByKey.get(key) ?? null;
      const raw = readTargetFieldValue(item, key, { isUser, isEntity });
      return formatTargetColumnValue(raw, col, {
        dropdownOptionsById,
        nestedOptionsByColumnKey,
        getStorage,
      });
    })
    .filter((part) => part !== null && String(part).trim() !== "");

  const inlineLabel =
    displayParts.length > 0 ? displayParts.join(separator) : fallbackLabel;

  const configuredTooltip = Array.isArray(refConfig.tooltipColumns)
    ? refConfig.tooltipColumns
    : [];

  const tooltipFields = configuredTooltip
    .map((key) => {
      const col = columnsByKey.get(key) ?? null;
      const raw = readTargetFieldValue(item, key, { isUser, isEntity });
      const formatted = formatTargetColumnValue(raw, col, {
        dropdownOptionsById,
        nestedOptionsByColumnKey,
        getStorage,
      });
      const label =
        col?.label ??
        (key === "roles" ? "Roles" : key);

      return {
        key,
        label,
        value: formatted ?? "—",
      };
    })
    .filter(Boolean);

  return {
    inlineLabel,
    tooltipTitle: inlineLabel || fallbackLabel,
    tooltipFields,
  };
}
