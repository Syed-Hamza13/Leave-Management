import { useState, useEffect, useMemo } from "react";
import Button from "../../components/ui/Button.jsx";
import DateInput from "../../components/ui/DateInput.jsx";
import { MONTH_OPTIONS, DAY_OPTIONS } from "../../components/ui/calendarOptions.js";
import Modal from "../../components/ui/Modal.jsx";
import NumberInput from "../../components/ui/NumberInput.jsx";
import Select from "../../components/ui/Select.jsx";
import TextInput from "../../components/ui/TextInput.jsx";
import Toggle from "../../components/ui/Toggle.jsx";
import { useToast } from "../../components/ui/ToastContext.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import { tables as tablesApi, authorization as authorizationApi } from "../../services/resources.js";
import { useMetadata } from "../metadata/MetadataContext.js";
import useEntryOptions from "../records/useEntryOptions.js";

const OPERATORS = [
  { value: "eq", label: "Equals (=)" },
  { value: "neq", label: "Not Equals (!=)" },
  { value: "between", label: "Between (Range [min, max])" },
  { value: "gte", label: "Greater than or equal (>=)" },
  { value: "lte", label: "Less than or equal (<=)" },
  { value: "gt", label: "Greater than (>)" },
  { value: "lt", label: "Less than (<)" },
  { value: "in", label: "In list (comma separated)" },
  { value: "contains", label: "Contains text" },
];

const NOTIFY_TIMING_OPTIONS = [
  { value: "on_request", label: "At Leave Request" },
  { value: "on_approval", label: "At Final Approval" },
  { value: "both", label: "Both (Request & Approval)" },
];

const LEAVE_TYPES = [
  { value: "Privilege Leave", label: "Privilege Leave (PL)" },
  { value: "Short Leave", label: "Short Leave (2 Hours)" },
  { value: "Optional Leave", label: "Optional Leave" },
  { value: "Maternity Leave", label: "Maternity Leave" },
  { value: "Paternity Leave", label: "Paternity Leave" },
  { value: "Leave Without Pay", label: "Leave Without Pay (LWP)" },
];

const FALLBACK_TABLE_COLS = {
  users: [
    { value: "reports_to", label: "Co-Ordinator (reports_to)", allowMultiple: false },
  ],
  center: [
    { value: "center_in_charge", label: "Center In-Charge (center_in_charge)", allowMultiple: false },
  ],
  councils: [
    { value: "members", label: "Members (members)", allowMultiple: true },
  ],
  programmes: [
    { value: "programme_coordinator", label: "Programme Coordinator (programme_coordinator)", allowMultiple: false },
  ],
  project: [
    { value: "project_incharge", label: "Project Incharge (project_incharge)", allowMultiple: false },
  ],
  teams: [
    { value: "members", label: "Members (members)", allowMultiple: true },
  ],
};

const REQUEST_FIELDS = [
  {
    key: "days",
    label: "Duration in Days",
    dataType: "number",
    defaultOperator: "between",
    defaultValue: [1, 6],
    operators: [
      { value: "between", label: "Between (Range [min, max])" },
      { value: "gte", label: "Greater than or equal (>=)" },
      { value: "lte", label: "Less than or equal (<=)" },
      { value: "gt", label: "Greater than (>)" },
      { value: "lt", label: "Less than (<)" },
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
    ],
  },
  {
    key: "leave_type",
    label: "Leave Type",
    dataType: "dropdown",
    defaultOperator: "eq",
    defaultValue: "Privilege Leave",
    options: LEAVE_TYPES,
    operators: [
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
      { value: "in", label: "In list (multiple)" },
    ],
  },
  {
    key: "is_emergency",
    label: "Emergency / Medical Flag",
    dataType: "boolean",
    defaultOperator: "eq",
    defaultValue: "true",
    options: [
      { value: "true", label: "Yes (Emergency)" },
      { value: "false", label: "No (Normal Leave)" },
    ],
    operators: [
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
    ],
  },
  {
    key: "start_date",
    label: "Start Date",
    dataType: "date",
    defaultOperator: "gte",
    defaultValue: "",
    operators: [
      { value: "gte", label: "On or after (>=)" },
      { value: "lte", label: "On or before (<=)" },
      { value: "eq", label: "Equals (=)" },
      { value: "between", label: "Between dates" },
    ],
  },
  {
    key: "end_date",
    label: "End Date",
    dataType: "date",
    defaultOperator: "lte",
    defaultValue: "",
    operators: [
      { value: "lte", label: "On or before (<=)" },
      { value: "gte", label: "On or after (>=)" },
      { value: "eq", label: "Equals (=)" },
      { value: "between", label: "Between dates" },
    ],
  },
];

function parseRangeValue(val) {
  if (Array.isArray(val)) {
    return [val[0] ?? "", val[1] ?? ""];
  }
  if (typeof val === "string" && val.includes(",")) {
    const parts = val.split(",");
    return [parts[0]?.trim() ?? "", parts[1]?.trim() ?? ""];
  }
  if (val !== null && val !== undefined && val !== "") {
    return [val, ""];
  }
  return ["", ""];
}

function ConditionValueInput({ cond, idx, fieldMeta, onUpdate, optionsFor }) {
  const dataType = fieldMeta?.dataType || "text";

  const options = useMemo(() => {
    let opts = [];
    if (fieldMeta?.options) {
      opts = fieldMeta.options;
    } else if (dataType === "month") {
      opts = MONTH_OPTIONS;
    } else if (dataType === "days") {
      opts = DAY_OPTIONS;
    } else if (fieldMeta?.column) {
      opts = optionsFor(fieldMeta.column) || [];
    }

    // Ensure existing cond.value is present in options so it displays cleanly
    if (cond.value !== undefined && cond.value !== null && cond.value !== "") {
      const strVal = String(cond.value).trim();
      const exists = opts.some(
        (o) => String(o.value).toLowerCase() === strVal.toLowerCase()
      );
      if (!exists) {
        const matchedLabel = opts.find(
          (o) => String(o.label).toLowerCase() === strVal.toLowerCase()
        );
        if (matchedLabel) {
          opts = [{ value: strVal, label: matchedLabel.label }, ...opts];
        } else {
          opts = [{ value: strVal, label: strVal }, ...opts];
        }
      }
    }
    return opts;
  }, [fieldMeta, optionsFor, cond.value]);

  // 1. Range / Between for Numbers
  const isNumericField = dataType === "number" || (fieldMeta?.key === "days" && dataType !== "days");
  if (cond.operator === "between" && isNumericField) {
    const [minVal, maxVal] = parseRangeValue(cond.value);
    return (
      <div className="flex items-center gap-1.5 flex-1 min-w-[170px]">
        <input
          type="number"
          step="any"
          placeholder="Min"
          className="w-20 h-10 px-2 py-1 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
          value={minVal}
          onChange={(e) => {
            const val = e.target.value;
            onUpdate(idx, {
              value: [val === "" ? "" : Number(val), maxVal === "" ? "" : Number(maxVal)],
            });
          }}
        />
        <span className="text-xs text-slate-400 font-semibold">to</span>
        <input
          type="number"
          step="any"
          placeholder="Max"
          className="w-20 h-10 px-2 py-1 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
          value={maxVal}
          onChange={(e) => {
            const val = e.target.value;
            onUpdate(idx, {
              value: [minVal === "" ? "" : Number(minVal), val === "" ? "" : Number(val)],
            });
          }}
        />
      </div>
    );
  }

  // 2. Single Number
  if (isNumericField) {
    const val = Array.isArray(cond.value) ? cond.value[0] ?? "" : (cond.value ?? "");
    return (
      <input
        type="number"
        step="any"
        placeholder="e.g. 7 or 30"
        className="w-full h-10 px-3 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
        value={val}
        onChange={(e) => {
          const val = e.target.value;
          onUpdate(idx, { value: val === "" ? "" : Number(val) });
        }}
      />
    );
  }

  // 3. Dropdown / Options with Operator === "in"
  if (cond.operator === "in" && options.length > 0) {
    const currentList = (
      Array.isArray(cond.value)
        ? cond.value
        : String(cond.value || "").split(",")
    )
      .map((v) => String(v).trim())
      .filter(Boolean);

    const isSelected = (val) =>
      currentList.some((v) => v.toLowerCase() === String(val).toLowerCase());

    const toggleOption = (optVal) => {
      let next;
      if (isSelected(optVal)) {
        next = currentList.filter(
          (v) => v.toLowerCase() !== String(optVal).toLowerCase()
        );
      } else {
        next = [...currentList, optVal];
      }
      onUpdate(idx, { value: next.join(", ") });
    };

    return (
      <div className="space-y-1 flex-1 min-w-[200px]">
        <input
          type="text"
          placeholder="e.g. Admin Staff, Programme Staff"
          className="w-full h-10 px-3 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
          value={Array.isArray(cond.value) ? cond.value.join(", ") : cond.value ?? ""}
          onChange={(e) => onUpdate(idx, { value: e.target.value })}
        />
        <div className="flex flex-wrap gap-1">
          {options.map((opt) => (
            <button
              type="button"
              key={opt.value}
              onClick={() => toggleOption(opt.value)}
              className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors ${
                isSelected(opt.value)
                  ? "bg-indigo-100 border-indigo-400 text-indigo-700 font-semibold"
                  : "bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {isSelected(opt.value) ? "✓ " : "+ "}
              {opt.label || opt.value}
            </button>
          ))}
        </div>
      </div>
    );
  }

  // 4. Dropdown / Options with Operator "eq" or "neq"
  if (options.length > 0) {
    return (
      <Select
        id={`cond-val-${idx}`}
        className="w-full text-xs"
        value={cond.value ?? ""}
        placeholder="Select value..."
        options={options}
        onChange={(e) => onUpdate(idx, { value: e.target.value })}
      />
    );
  }

  // 5. Date Field
  if (dataType === "date") {
    if (cond.operator === "between") {
      const [start, end] = parseRangeValue(cond.value);
      return (
        <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
          <DateInput
            id={`cond-date-start-${idx}`}
            className="flex-1 text-xs"
            value={start}
            onChange={(e) => onUpdate(idx, { value: [e.target.value, end] })}
          />
          <span className="text-xs text-slate-400 font-semibold">to</span>
          <DateInput
            id={`cond-date-end-${idx}`}
            className="flex-1 text-xs"
            value={end}
            onChange={(e) => onUpdate(idx, { value: [start, e.target.value] })}
          />
        </div>
      );
    }
    return (
      <DateInput
        id={`cond-date-${idx}`}
        className="w-full text-xs"
        value={Array.isArray(cond.value) ? cond.value[0] || "" : cond.value || ""}
        onChange={(e) => onUpdate(idx, { value: e.target.value })}
      />
    );
  }

  // 6. Fallback Text Input
  return (
    <input
      type="text"
      placeholder="Enter value..."
      className="w-full h-10 px-3 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white"
      value={Array.isArray(cond.value) ? cond.value.join(", ") : cond.value ?? ""}
      onChange={(e) => onUpdate(idx, { value: e.target.value })}
    />
  );
}

export default function RuleDialog({ open, rule, onClose, onSave, saving, onDelete }) {
  const toast = useToast();
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(rule)));

  useEffect(() => {
    if (rule) {
      setDraft(JSON.parse(JSON.stringify(rule)));
    }
  }, [rule]);

  // Load user table columns and roles
  const { data: userTableData } = useAsyncData("table-users-meta", () =>
    tablesApi.get("users")
  );

  const { data: rolesData } = useAsyncData("auth-roles-list", () =>
    authorizationApi.roles()
  );

  const userColumns = useMemo(
    () => (userTableData?.data?.columns ?? []).filter((c) => c.status === "active"),
    [userTableData]
  );

  const roles = useMemo(() => rolesData?.data ?? [], [rolesData]);

  const { optionsFor } = useEntryOptions(userColumns);
  const { lookups } = useMetadata();

  // Load all available tables with columns for dynamic approver routing
  const { data: allTablesData } = useAsyncData("tables-list-all", () =>
    tablesApi.list({ pageSize: 100, includeColumns: "true" })
  );

  const tablesWithUserRefCols = useMemo(() => {
    const apiList = Array.isArray(allTablesData?.data)
      ? allTablesData.data
      : Array.isArray(allTablesData?.data?.tables)
        ? allTablesData.data.tables
        : Array.isArray(allTablesData?.tables)
          ? allTablesData.tables
          : Array.isArray(allTablesData)
            ? allTablesData
            : [];

    const map = {};

    // 1. Populate from fallback defaults
    Object.entries(FALLBACK_TABLE_COLS).forEach(([tKey, cols]) => {
      const displayLabel =
        tKey === "center"
          ? "Centers"
          : tKey === "project"
            ? "Projects"
            : tKey.charAt(0).toUpperCase() + tKey.slice(1);
      map[tKey] = {
        key: tKey,
        label: displayLabel,
        columns: cols,
      };
    });

    // 2. Overwrite / augment with live table definitions and columns from API
    for (const t of apiList) {
      if (t.status === "archived") continue;
      if (["leave_requests", "leave_balances"].includes(t.key)) continue;

      const rawCols = t.columns || [];
      const userRefCols = rawCols
        .filter((c) => c.status === "active" || c.status === undefined)
        .filter(
          (c) =>
            c.dataType === "user_reference" ||
            (c.dataType === "record_reference" &&
              (c.config?.targetTable === "users" || c.config?.targetTableKey === "users"))
        )
        .map((c) => ({
          value: c.key,
          label: `${c.label || c.key} (${c.key})`,
          allowMultiple: Boolean(c.config?.allowMultiple),
        }));

      if (userRefCols.length > 0) {
        map[t.key] = {
          key: t.key,
          label: t.label || t.key,
          columns: userRefCols,
        };
      }
    }

    return map;
  }, [allTablesData]);

  // Normalized list of approvers [{ table, column }]
  const approversList = useMemo(() => {
    if (Array.isArray(draft.actions?.approvers) && draft.actions.approvers.length > 0) {
      return draft.actions.approvers.filter((a) => a && a.table && a.column);
    }
    const legacyTable =
      draft.actions?.approverTable ||
      (draft.actions?.approverType === "entity_incharge" &&
      draft.actions?.inchargeField?.includes("center")
        ? "center"
        : draft.actions?.approverType === "entity_incharge" &&
          draft.actions?.inchargeField?.includes("project")
          ? "project"
          : draft.actions?.approverType === "council_or_team"
            ? "councils"
            : "users");

    const defaultCol =
      draft.actions?.approverColumn ||
      tablesWithUserRefCols[legacyTable]?.columns?.[0]?.value ||
      "reports_to";

    return [{ table: legacyTable, column: defaultCol }];
  }, [
    draft.actions?.approvers,
    draft.actions?.approverTable,
    draft.actions?.approverColumn,
    draft.actions?.approverType,
    draft.actions?.inchargeField,
    tablesWithUserRefCols,
  ]);

  // Auto-sync draft.actions.approvers if not populated
  useEffect(() => {
    if (!draft.actions?.approvers || draft.actions.approvers.length === 0) {
      setDraft((prev) => ({
        ...prev,
        actions: {
          ...prev.actions,
          requiresApproval: true,
          approvers: approversList,
          approverTable: approversList[0]?.table || "",
          approverColumn: approversList[0]?.column || "",
        },
      }));
    }
  }, [approversList, draft.actions?.approvers]);

  // Shared helper: returns columns for a table not already selected by OTHER rows in the given list
  function getAvailableColumnsForList(list, tableKey, rowIndex) {
    const tableDef = tablesWithUserRefCols[tableKey];
    if (!tableDef) return [];

    const currentSelectedCol =
      list[rowIndex]?.table === tableKey ? list[rowIndex]?.column : null;

    const usedColsInOtherRows = list
      .filter((item, idx) => idx !== rowIndex && item.table === tableKey)
      .map((item) => item.column);

    return tableDef.columns.filter(
      (c) => c.value === currentSelectedCol || !usedColsInOtherRows.includes(c.value)
    );
  }

  function getAvailableColumnsForTable(tableKey, rowIndex) {
    return getAvailableColumnsForList(approversList, tableKey, rowIndex);
  }

  // All available tables for Table dropdown (consistent across all approver & CC rows)
  const allTableOptions = useMemo(() => {
    return Object.values(tablesWithUserRefCols).map((t) => ({
      value: t.key,
      label: `${t.label} (${t.key})`,
    }));
  }, [tablesWithUserRefCols]);

  // Shared helper: find next unused (table, column) pair across all tables
  function findNextUnusedPair(list) {
    for (const t of Object.values(tablesWithUserRefCols)) {
      const unusedCols = t.columns.filter(
        (c) => !list.some((item) => item.table === t.key && item.column === c.value)
      );
      if (unusedCols.length > 0) {
        return { table: t.key, column: unusedCols[0].value };
      }
    }
    return null;
  }

  // Find next unused approver across all tables for "+ Add Approver"
  const nextAvailableApprover = useMemo(
    () => findNextUnusedPair(approversList),
    [tablesWithUserRefCols, approversList]
  );

  // Normalized list of Informed / CC targets [{ table, column, notifyOn, exceptApprovers }]
  const notifyTargetsList = useMemo(() => {
    const raw = Array.isArray(draft.actions?.notifyTargets) ? draft.actions.notifyTargets : [];
    return raw
      .filter((t) => t && t.table && t.column)
      .map((t) => ({
        table: t.table,
        column: t.column,
        notifyOn: ["on_request", "on_approval", "both"].includes(t.notifyOn) ? t.notifyOn : "both",
        exceptApprovers: Boolean(t.exceptApprovers),
      }));
  }, [draft.actions?.notifyTargets]);

  const nextAvailableNotifyTarget = useMemo(
    () => findNextUnusedPair(notifyTargetsList),
    [tablesWithUserRefCols, notifyTargetsList]
  );

  function computeTableChangeForList(list, rowIndex, newTableKey, defaults = {}) {
    const prevTable = list[rowIndex]?.table;
    const prevCol = list[rowIndex]?.column;
    const existingRow = list[rowIndex] || {};

    const availableCols = getAvailableColumnsForList(list, newTableKey, rowIndex);
    const updated = [...list];

    if (availableCols.length > 0) {
      updated[rowIndex] = { ...defaults, ...existingRow, table: newTableKey, column: availableCols[0].value };
    } else {
      const conflictingIdx = list.findIndex(
        (a, idx) => idx !== rowIndex && a.table === newTableKey
      );

      if (conflictingIdx !== -1 && prevTable) {
        const conflictingCol = list[conflictingIdx].column;
        const prevTableDef = tablesWithUserRefCols[prevTable];
        const swapCol =
          prevTableDef?.columns?.find((c) => c.value === prevCol)?.value ||
          prevTableDef?.columns?.[0]?.value ||
          prevCol;

        updated[rowIndex] = { ...defaults, ...existingRow, table: newTableKey, column: conflictingCol };
        updated[conflictingIdx] = { ...list[conflictingIdx], table: prevTable, column: swapCol };
      } else {
        const tableDef = tablesWithUserRefCols[newTableKey];
        updated[rowIndex] = {
          ...defaults,
          ...existingRow,
          table: newTableKey,
          column: tableDef?.columns?.[0]?.value || "",
        };
      }
    }
    return updated;
  }

  function handleAddApprover() {
    if (!nextAvailableApprover) return;
    const updated = [...approversList, { ...nextAvailableApprover, multiUserPolicy: "any" }];
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  function handleApproverTableChange(rowIndex, newTableKey) {
    const updated = computeTableChangeForList(approversList, rowIndex, newTableKey, {
      multiUserPolicy: "any",
    });

    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  function handleApproverColumnChange(rowIndex, newColKey) {
    const updated = [...approversList];
    updated[rowIndex] = { ...updated[rowIndex], column: newColKey };
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  function handleApproverPolicyChange(rowIndex, policy) {
    const updated = [...approversList];
    updated[rowIndex] = { ...updated[rowIndex], multiUserPolicy: policy };
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  function handleMoveApprover(index, direction) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= approversList.length) return;
    const updated = [...approversList];
    const [moved] = updated.splice(index, 1);
    updated.splice(targetIndex, 0, moved);

    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  function handleApprovalModeChange(mode) {
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvalMode: mode,
      },
    }));
  }

  function handleRemoveApprover(rowIndex) {
    if (approversList.length <= 1) return;
    const updated = approversList.filter((_, idx) => idx !== rowIndex);
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        requiresApproval: true,
        approvers: updated,
        approverTable: updated[0]?.table || "",
        approverColumn: updated[0]?.column || "",
      },
    }));
  }

  // Build clean list of User Attributes
  const userAttributes = useMemo(() => {
    const list = [];

    // 1. Staff Type / Staff Category
    const staffCol = userColumns.find(
      (c) => c.key === "staff_type" || c.key === "staff_category"
    );
    if (staffCol) {
      list.push({
        key: staffCol.key,
        label: `${staffCol.label || "Staff Type"} (${staffCol.key})`,
        dataType: "dropdown",
        column: staffCol,
        defaultOperator: "eq",
        operators: [
          { value: "eq", label: "Equals (=)" },
          { value: "neq", label: "Not Equals (!=)" },
          { value: "in", label: "In list (multiple)" },
        ],
      });
      // Also provide staff_category alias so existing rules match seamlessly
      if (staffCol.key === "staff_type") {
        list.push({
          key: "staff_category",
          label: "Staff Category (staff_category)",
          dataType: "dropdown",
          column: staffCol,
          defaultOperator: "eq",
          operators: [
            { value: "eq", label: "Equals (=)" },
            { value: "neq", label: "Not Equals (!=)" },
            { value: "in", label: "In list (multiple)" },
          ],
        });
      }
    }

    // 2. Role
    list.push({
      key: "role",
      label: "User Role (role)",
      dataType: "role",
      defaultOperator: "eq",
      options: roles.map((r) => ({ value: r.role_key, label: r.label })),
      operators: [
        { value: "eq", label: "Equals (=)" },
        { value: "neq", label: "Not Equals (!=)" },
        { value: "in", label: "In list (multiple)" },
      ],
    });

    // 3. Status
    list.push({
      key: "status",
      label: "Account Status (status)",
      dataType: "dropdown",
      defaultOperator: "eq",
      options: [
        { value: "active", label: "Active" },
        { value: "disabled", label: "Disabled" },
        { value: "inactive", label: "Inactive" },
      ],
      operators: [
        { value: "eq", label: "Equals (=)" },
        { value: "neq", label: "Not Equals (!=)" },
      ],
    });

    // 4. Other user columns (reports_to, first_name, last_name, email, custom fields)
    for (const col of userColumns) {
      if (
        col.key === "staff_type" ||
        col.key === "staff_category" ||
        col.key === "status" ||
        col.key === "id" ||
        col.key === "last_login_at" ||
        col.key === "created_at" ||
        col.key === "updated_at"
      ) {
        continue;
      }

      let operators = [
        { value: "eq", label: "Equals (=)" },
        { value: "neq", label: "Not Equals (!=)" },
      ];

      if (col.dataType === "number") {
        operators = [
          { value: "between", label: "Between (Range [min, max])" },
          { value: "gte", label: "Greater than or equal (>=)" },
          { value: "lte", label: "Less than or equal (<=)" },
          { value: "gt", label: "Greater than (>)" },
          { value: "lt", label: "Less than (<)" },
          { value: "eq", label: "Equals (=)" },
          { value: "neq", label: "Not Equals (!=)" },
        ];
      } else if (col.dataType === "date") {
        operators = [
          { value: "gte", label: "On or after (>=)" },
          { value: "lte", label: "On or before (<=)" },
          { value: "eq", label: "Equals (=)" },
          { value: "between", label: "Between dates" },
        ];
      } else if (
        col.dataType === "dropdown" ||
        col.dataType === "month" ||
        col.dataType === "days" ||
        col.dataType === "user_reference" ||
        col.dataType === "entity_reference"
      ) {
        operators = [
          { value: "eq", label: "Equals (=)" },
          { value: "neq", label: "Not Equals (!=)" },
          { value: "in", label: "In list (multiple)" },
        ];
      } else {
        operators = [
          { value: "eq", label: "Equals (=)" },
          { value: "neq", label: "Not Equals (!=)" },
          { value: "contains", label: "Contains text" },
          { value: "in", label: "In list (multiple)" },
        ];
      }

      list.push({
        key: col.key,
        label: `${col.label || col.key} (${col.key})`,
        dataType: col.dataType || "text",
        column: col,
        defaultOperator: col.dataType === "number" ? "gte" : "eq",
        operators,
      });
    }

    return list;
  }, [userColumns, roles]);

  function getFieldMeta(cond) {
    if (cond.source === "user") {
      const found = userAttributes.find((a) => a.key === cond.field);
      if (found) return found;
      if (cond.field) {
        return {
          key: cond.field,
          label: `${cond.field} (Custom)`,
          dataType: "text",
          defaultOperator: "eq",
          operators: [
            { value: "eq", label: "Equals (=)" },
            { value: "neq", label: "Not Equals (!=)" },
            { value: "contains", label: "Contains text" },
          ],
        };
      }
      return userAttributes[0] || null;
    } else {
      const found = REQUEST_FIELDS.find((f) => f.key === cond.field);
      if (found) return found;
      if (cond.field) {
        return {
          key: cond.field,
          label: `${cond.field} (Custom)`,
          dataType: "text",
          defaultOperator: "eq",
          operators: [
            { value: "eq", label: "Equals (=)" },
            { value: "neq", label: "Not Equals (!=)" },
            { value: "contains", label: "Contains text" },
          ],
        };
      }
      return REQUEST_FIELDS[0] || null;
    }
  }

  function handleAddCondition() {
    setDraft((prev) => ({
      ...prev,
      conditions: [
        ...(prev.conditions || []),
        {
          source: "request",
          field: "days",
          operator: "between",
          value: [1, 6],
        },
      ],
    }));
  }

  function handleRemoveCondition(index) {
    setDraft((prev) => {
      const updated = [...(prev.conditions || [])];
      updated.splice(index, 1);
      return { ...prev, conditions: updated };
    });
  }

  function updateCondition(index, patch) {
    setDraft((prev) => {
      const updated = [...(prev.conditions || [])];
      updated[index] = { ...updated[index], ...patch };
      return { ...prev, conditions: updated };
    });
  }

  function handleSourceChange(idx, newSource) {
    if (newSource === "user") {
      const firstAttr = userAttributes[0] || { key: "staff_type", defaultOperator: "eq" };
      let defaultVal = "";
      if (firstAttr.options && firstAttr.options.length > 0) {
        defaultVal = firstAttr.options[0].value;
      } else if (firstAttr.column) {
        const resolved = optionsFor(firstAttr.column);
        defaultVal = resolved?.[0]?.value || "";
      }
      updateCondition(idx, {
        source: "user",
        field: firstAttr.key,
        operator: firstAttr.defaultOperator || "eq",
        value: defaultVal,
        customKey: undefined,
      });
    } else {
      const firstReq = REQUEST_FIELDS[0];
      updateCondition(idx, {
        source: "request",
        field: firstReq.key,
        operator: firstReq.defaultOperator,
        value: firstReq.defaultValue,
        customKey: undefined,
      });
    }
  }

  function handleFieldChange(idx, selectedValue) {
    if (selectedValue === "__custom__") {
      updateCondition(idx, {
        field: "",
        customKey: true,
        operator: "eq",
        value: "",
      });
      return;
    }

    const cond = draft.conditions[idx];
    const isUser = cond.source === "user";
    const meta = isUser
      ? userAttributes.find((a) => a.key === selectedValue)
      : REQUEST_FIELDS.find((f) => f.key === selectedValue);

    const newOp = meta?.defaultOperator || "eq";
    let newVal = "";
    if (meta?.defaultValue !== undefined) {
      newVal = meta.defaultValue;
    } else if (meta?.options && meta.options.length > 0) {
      newVal = meta.options[0].value;
    } else if (meta?.column) {
      const resolved = optionsFor(meta.column);
      newVal = resolved?.[0]?.value || "";
    } else if (meta?.dataType === "number") {
      newVal = 0;
    }

    updateCondition(idx, {
      field: selectedValue,
      customKey: false,
      operator: newOp,
      value: newVal,
    });
  }

  function handleOperatorChange(idx, newOperator) {
    const cond = draft.conditions[idx];
    let newVal = cond.value;

    if (newOperator === "between") {
      const [min, max] = parseRangeValue(newVal);
      newVal = [Number(min) || 1, Number(max) || 6];
    } else if (cond.operator === "between" && newOperator !== "between") {
      const [min] = parseRangeValue(newVal);
      newVal = Number(min) || 1;
    }

    updateCondition(idx, { operator: newOperator, value: newVal });
  }

  function handleAddNotifyTarget() {
    if (!nextAvailableNotifyTarget) return;
    const updated = [
      ...notifyTargetsList,
      { ...nextAvailableNotifyTarget, notifyOn: "both", exceptApprovers: false },
    ];
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleRemoveNotifyTarget(index) {
    const updated = notifyTargetsList.filter((_, idx) => idx !== index);
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleNotifyTableChange(rowIndex, newTableKey) {
    const updated = computeTableChangeForList(notifyTargetsList, rowIndex, newTableKey, {
      notifyOn: "both",
      exceptApprovers: false,
    });
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleNotifyColumnChange(rowIndex, newColKey) {
    const updated = [...notifyTargetsList];
    updated[rowIndex] = { ...updated[rowIndex], column: newColKey };
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleNotifyTimingChange(rowIndex, notifyOn) {
    const updated = [...notifyTargetsList];
    updated[rowIndex] = { ...updated[rowIndex], notifyOn };
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleNotifyExceptApproversChange(rowIndex, exceptApprovers) {
    const updated = [...notifyTargetsList];
    updated[rowIndex] = { ...updated[rowIndex], exceptApprovers: Boolean(exceptApprovers) };
    setDraft((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        notifyTargets: updated,
      },
    }));
  }

  function handleSubmit(e) {
    e.preventDefault();

    if (!draft.name?.trim()) {
      toast.danger("Please enter a valid rule name.");
      return;
    }

    // Process conditions value format (e.g. range string to array if between)
    const processedConditions = (draft.conditions || []).map((cond) => {
      let val = cond.value;
      if (cond.operator === "between") {
        const [min, max] = parseRangeValue(val);
        val = [Number(min) || 0, Number(max) || 0];
      } else if (cond.operator === "in") {
        if (typeof val === "string") {
          val = val.split(",").map((v) => v.trim()).filter(Boolean);
        }
      }
      return {
        source: cond.source || "request",
        field: cond.field?.trim(),
        operator: cond.operator || "eq",
        value: val,
      };
    });

    const approversToSave = (draft.actions?.approvers || approversList)
      .filter((a) => a && a.table && a.column)
      .map((a) => ({
        table: a.table,
        column: a.column,
        multiUserPolicy: a.multiUserPolicy || "any",
      }));

    const notifyTargetsToSave = notifyTargetsList
      .filter((t) => t && t.table && t.column)
      .map((t) => ({
        table: t.table,
        column: t.column,
        notifyOn: t.notifyOn || "both",
        exceptApprovers: Boolean(t.exceptApprovers),
      }));

    const ruleToSave = {
      ...draft,
      priority: Number(draft.priority) || 100,
      conditions: processedConditions,
      actions: {
        ...draft.actions,
        requiresApproval: true,
        approvalMode: draft.actions?.approvalMode || "sequential",
        approvers: approversToSave,
        approverTable: approversToSave[0]?.table || "",
        approverColumn: approversToSave[0]?.column || "",
        notifyTargets: notifyTargetsToSave,
      },
    };

    onSave(ruleToSave);
  }

  if (!open || !draft) return null;

  const isEdit = Boolean(rule?.id && !rule.id.startsWith("rule_temp_"));

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={isEdit ? `Edit Leave Rule: ${draft.name}` : "Create New Leave Rule"}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <TextInput
              id="rule-name"
              label="Rule Name"
              required
              data-autofocus
              placeholder="e.g. Programme Staff: 1 to 6 Days"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>

          <div>
            <NumberInput
              id="rule-priority"
              label="Priority Order"
              required
              hint="Lower number = evaluated first"
              value={draft.priority}
              onChange={(e) => setDraft({ ...draft, priority: Number(e.target.value) })}
            />
          </div>
        </div>

        {/* Conditions Section */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-800">Matching Criteria (IF)</h4>
              <p className="text-xs text-slate-500">Define which leave requests match this rule</p>
            </div>
            <div className="flex items-center gap-2">
              <Select
                id="rule-combinator"
                className="w-32 text-xs"
                value={draft.combinator || "AND"}
                options={[
                  { value: "AND", label: "Match ALL (AND)" },
                  { value: "OR", label: "Match ANY (OR)" },
                ]}
                onChange={(e) => setDraft({ ...draft, combinator: e.target.value })}
              />
              <Button size="sm" variant="outline" type="button" onClick={handleAddCondition}>
                + Add Condition
              </Button>
            </div>
          </div>

          {draft.conditions?.length === 0 ? (
            <p className="text-xs text-slate-500 italic py-2">
              No conditions set. This rule will act as a standard fallback for all requests.
            </p>
          ) : (
            draft.conditions?.map((cond, idx) => {
              const isUser = cond.source === "user";
              const fieldMeta = getFieldMeta(cond);
              const isCustom = cond.customKey || (!fieldMeta && cond.field);

              // Field options for dropdown
              const fieldSelectOptions = isUser
                ? [
                    ...userAttributes.map((a) => ({ value: a.key, label: a.label })),
                    { value: "__custom__", label: "Custom Attribute..." },
                  ]
                : REQUEST_FIELDS.map((f) => ({ value: f.key, label: f.label }));

              // Operators supported for this field
              const opOptions = fieldMeta?.operators || OPERATORS;

              return (
                <div
                  key={idx}
                  className="flex flex-wrap items-center gap-2 bg-white p-3 rounded-lg border border-slate-200 shadow-2xs"
                >
                  {/* 1. Source */}
                  <div className="w-32">
                    <Select
                      id={`cond-source-${idx}`}
                      className="text-xs"
                      value={cond.source || "request"}
                      options={[
                        { value: "request", label: "Request Field" },
                        { value: "user", label: "User Attribute" },
                      ]}
                      onChange={(e) => handleSourceChange(idx, e.target.value)}
                    />
                  </div>

                  {/* 2. Field Dropdown */}
                  <div className={isCustom ? "w-36" : "w-48"}>
                    <Select
                      id={`cond-field-${idx}`}
                      className="text-xs"
                      value={isCustom ? "__custom__" : (cond.field || "")}
                      options={fieldSelectOptions}
                      onChange={(e) => handleFieldChange(idx, e.target.value)}
                    />
                  </div>

                  {/* Custom attribute key text input */}
                  {isCustom && (
                    <div className="w-32">
                      <input
                        type="text"
                        placeholder="attribute_key"
                        className="w-full h-10 px-2 text-xs border border-slate-300 rounded focus:border-indigo-500 focus:outline-none bg-white font-mono"
                        value={cond.field || ""}
                        onChange={(e) => updateCondition(idx, { field: e.target.value })}
                      />
                    </div>
                  )}

                  {/* 3. Operator Dropdown */}
                  <div className="w-40">
                    <Select
                      id={`cond-op-${idx}`}
                      className="text-xs"
                      value={cond.operator || (fieldMeta?.defaultOperator || "eq")}
                      options={opOptions}
                      onChange={(e) => handleOperatorChange(idx, e.target.value)}
                    />
                  </div>

                  {/* 4. Adaptive Condition Value Input */}
                  <div className="flex-1 min-w-[160px]">
                    <ConditionValueInput
                      cond={cond}
                      idx={idx}
                      fieldMeta={fieldMeta}
                      onUpdate={updateCondition}
                      optionsFor={optionsFor}
                    />
                  </div>

                  {/* 5. Delete Button */}
                  <Button
                    size="sm"
                    variant="ghost"
                    type="button"
                    className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 px-2 py-1"
                    onClick={() => handleRemoveCondition(idx)}
                    title="Remove Condition"
                  >
                    ✕
                  </Button>
                </div>
              );
            })
          )}
        </div>

        {/* Actions Section */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-4">
          <div>
            <h4 className="text-sm font-semibold text-slate-800">Approval Routing & Actions (THEN)</h4>
            <p className="text-xs text-slate-500">Configure where the application routes when matched</p>
          </div>

          <div className="space-y-4 pt-1">
            {/* Dynamic Multi-Approver Routing List */}
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-1 border-b border-slate-200">
                <div>
                  <h5 className="text-xs font-semibold text-slate-800 uppercase tracking-wide">
                    Assigned Approvers ({approversList.length})
                  </h5>
                  <p className="text-[11px] text-slate-500">
                    Define the chain of approvers and execution order for this rule.
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleAddApprover}
                  disabled={!nextAvailableApprover}
                  title={
                    !nextAvailableApprover
                      ? "All available user reference attributes are already assigned"
                      : "Add another approver"
                  }
                >
                  + Add Approver
                </Button>
              </div>

              {/* Approval Sequence / Chain Mode Selector */}
              <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-lg p-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-xs font-bold text-indigo-950 block">Approval Sequence & Order</span>
                  <span className="text-[11px] text-indigo-700">
                    Define whether requests route sequentially step-by-step or in parallel.
                  </span>
                </div>
                <div className="flex items-center gap-1.5 bg-white p-1 rounded-md border border-indigo-200 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => handleApprovalModeChange("sequential")}
                    className={`text-xs px-3 py-1 rounded font-medium transition-all ${
                      (draft.actions?.approvalMode || "sequential") === "sequential"
                        ? "bg-indigo-600 text-white shadow-2xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Sequential Chain (Step 1 ➔ Step 2)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApprovalModeChange("parallel")}
                    className={`text-xs px-3 py-1 rounded font-medium transition-all ${
                      draft.actions?.approvalMode === "parallel"
                        ? "bg-indigo-600 text-white shadow-2xs font-semibold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Parallel (All Simultaneous)
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {approversList.map((app, idx) => {
                  const colOpts = getAvailableColumnsForTable(app.table, idx);
                  const selectedCol = tablesWithUserRefCols[app.table]?.columns?.find(
                    (c) => c.value === app.column
                  );
                  const isSequential = (draft.actions?.approvalMode || "sequential") === "sequential";

                  return (
                    <div key={idx} className="space-y-2">
                      <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {/* Reorder Buttons */}
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => handleMoveApprover(idx, -1)}
                              disabled={idx === 0}
                              className="px-1 py-0.5 text-xs text-slate-500 hover:text-indigo-600 disabled:opacity-30 disabled:cursor-not-allowed rounded hover:bg-slate-100"
                              title="Move step up"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveApprover(idx, 1)}
                              disabled={idx === approversList.length - 1}
                              className="px-1 py-0.5 text-xs text-slate-500 hover:text-indigo-600 disabled:opacity-30 disabled:cursor-not-allowed rounded hover:bg-slate-100"
                              title="Move step down"
                            >
                              ▼
                            </button>
                          </div>

                          {/* Step Tag */}
                          <span className="text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded px-2.5 py-1 min-w-[80px] text-center">
                            {isSequential ? `Step ${idx + 1}` : `Approver #${idx + 1}`}
                          </span>

                          {/* Approver Table */}
                          <div className="w-52">
                            <Select
                              id={`approver-table-${idx}`}
                              className="text-xs"
                              value={app.table}
                              options={allTableOptions}
                              onChange={(e) => handleApproverTableChange(idx, e.target.value)}
                            />
                          </div>

                          {/* Approver Column (User Reference) */}
                          <div className="flex-1 min-w-[200px]">
                            <Select
                              id={`approver-column-${idx}`}
                              className="text-xs"
                              value={app.column}
                              options={
                                colOpts.length > 0
                                  ? colOpts.map((c) => ({
                                      value: c.value,
                                      label: `${c.label} ${c.allowMultiple ? "(Multiple Users)" : "(Single User)"}`,
                                    }))
                                  : [{ value: "", label: "No available columns" }]
                              }
                              onChange={(e) => handleApproverColumnChange(idx, e.target.value)}
                              disabled={colOpts.length === 0}
                            />
                          </div>

                          {/* Mode Badge */}
                          {selectedCol && (
                            <span
                              className={`text-[10px] font-semibold px-2 py-1 rounded border whitespace-nowrap ${
                                selectedCol.allowMultiple
                                  ? "bg-purple-50 text-purple-700 border-purple-200"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}
                            >
                              {selectedCol.allowMultiple ? "Multiple Users" : "Single User"}
                            </span>
                          )}

                          {/* Remove Button */}
                          {approversList.length > 1 && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1"
                              onClick={() => handleRemoveApprover(idx)}
                              title="Remove Approver"
                            >
                              ✕
                            </Button>
                          )}
                        </div>

                        {/* Multi-User Approval Policy Selector */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                          <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1.5">
                            <span>Step completion rule (when multiple users match):</span>
                            {selectedCol?.allowMultiple && (
                              <span className="text-[10px] bg-purple-100 text-purple-700 px-1.5 py-0.5 rounded font-semibold">
                                Multi-user attribute
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-2">
                            <Select
                              id={`step-policy-${idx}`}
                              className="text-xs w-64"
                              value={app.multiUserPolicy || "any"}
                              options={[
                                { value: "any", label: "Any 1 user can approve (First response)" },
                                { value: "all", label: "All users must approve (Unanimous)" },
                              ]}
                              onChange={(e) => handleApproverPolicyChange(idx, e.target.value)}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Visual Flow Arrow between sequential steps */}
                      {idx < approversList.length - 1 && isSequential && (
                        <div className="flex justify-center my-0.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-200">
                            ↓ Then routes to next step
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Visual Approval Chain Breadcrumb Summary */}
              {approversList.length > 1 && (
                <div className="bg-slate-100/80 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-800 uppercase tracking-wide text-[10px]">
                    Workflow Chain:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {approversList.map((a, i) => (
                      <span key={i} className="inline-flex items-center gap-1">
                        <span className="font-medium bg-white px-2 py-0.5 rounded border border-slate-200 text-indigo-900">
                          {(draft.actions?.approvalMode || "sequential") === "sequential" ? `Step ${i + 1}: ` : ""}
                          {a.table} → {a.column}
                          <span className="text-[10px] text-slate-500 ml-1">
                            ({a.multiUserPolicy === "all" ? "All must approve" : "Any 1 can approve"})
                          </span>
                        </span>
                        {i < approversList.length - 1 && (
                          <span className="text-slate-400 font-bold">
                            {(draft.actions?.approvalMode || "sequential") === "sequential" ? "➔" : "+"}
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <NumberInput
                  id="notice-days"
                  label="Required Advance Notice (Days)"
                  hint="e.g. 2 days for normal leave, 7 days for long leave"
                  value={draft.actions?.noticeDays ?? 2}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      actions: { ...draft.actions, noticeDays: Number(e.target.value) },
                    })
                  }
                />

                <NumberInput
                  id="sla-hours"
                  label="Approver Decision SLA (Hours)"
                  hint="e.g. 48 hours turnaround"
                  value={draft.actions?.slaHours ?? 48}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      actions: { ...draft.actions, slaHours: Number(e.target.value) },
                    })
                  }
                />
              </div>
            </div>
          </div>
        </div>

        {/* Informed / CC List (Notification Targets) Section */}
        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2">
            <div>
              <h4 className="text-sm font-semibold text-slate-800">
                Informed / CC List (Notification Targets) ({notifyTargetsList.length})
              </h4>
              <p className="text-xs text-slate-500">
                Select table & user reference column (supports direct & indirect entity chains) and when to notify.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={handleAddNotifyTarget}
              disabled={!nextAvailableNotifyTarget}
              title={
                !nextAvailableNotifyTarget
                  ? "All available user reference attributes are already added"
                  : "Add CC target"
              }
            >
              + Add CC Target
            </Button>
          </div>

          {/* List of configured notify targets */}
          {notifyTargetsList.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-1">
              No additional CC recipients configured for this rule.
            </p>
          ) : (
            <div className="space-y-2.5 pt-1">
              {notifyTargetsList.map((target, tIdx) => {
                const colOpts = getAvailableColumnsForList(notifyTargetsList, target.table, tIdx);
                const selectedCol = tablesWithUserRefCols[target.table]?.columns?.find(
                  (c) => c.value === target.column
                );

                return (
                  <div
                    key={tIdx}
                    className="bg-white p-3 rounded-lg border border-slate-200 shadow-2xs space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-[11px] font-bold text-slate-700 bg-slate-100 border border-slate-200 rounded px-2.5 py-1 min-w-[68px] text-center">
                        CC #{tIdx + 1}
                      </span>

                      {/* Table */}
                      <div className="w-48">
                        <Select
                          id={`notify-table-${tIdx}`}
                          className="text-xs"
                          value={target.table}
                          options={allTableOptions}
                          onChange={(e) => handleNotifyTableChange(tIdx, e.target.value)}
                        />
                      </div>

                      {/* User Reference Column */}
                      <div className="flex-1 min-w-[180px]">
                        <Select
                          id={`notify-column-${tIdx}`}
                          className="text-xs"
                          value={target.column}
                          options={
                            colOpts.length > 0
                              ? colOpts.map((c) => ({
                                  value: c.value,
                                  label: `${c.label} ${c.allowMultiple ? "(Multiple Users)" : "(Single User)"}`,
                                }))
                              : [{ value: "", label: "No available columns" }]
                          }
                          onChange={(e) => handleNotifyColumnChange(tIdx, e.target.value)}
                          disabled={colOpts.length === 0}
                        />
                      </div>

                      {/* Mode Badge */}
                      {selectedCol && (
                        <span
                          className={`text-[10px] font-semibold px-2 py-1 rounded border whitespace-nowrap ${
                            selectedCol.allowMultiple
                              ? "bg-purple-50 text-purple-700 border-purple-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {selectedCol.allowMultiple ? "Multiple Users" : "Single User"}
                        </span>
                      )}

                      {/* Remove Button */}
                      <Button
                        size="sm"
                        variant="ghost"
                        type="button"
                        className="text-rose-500 hover:text-rose-700 hover:bg-rose-50 px-2.5 py-1"
                        onClick={() => handleRemoveNotifyTarget(tIdx)}
                        title="Remove CC Target"
                      >
                        ✕
                      </Button>
                    </div>

                    {/* Notification Timing & Except Approvers Controls */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500 font-medium">
                          Send notification when:
                        </span>
                        <div className="w-48">
                          <Select
                            id={`notify-timing-${tIdx}`}
                            className="text-xs"
                            value={target.notifyOn || "both"}
                            options={NOTIFY_TIMING_OPTIONS}
                            onChange={(e) => handleNotifyTimingChange(tIdx, e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <label
                          htmlFor={`notify-except-approvers-${tIdx}`}
                          className="flex items-center gap-2 cursor-pointer select-none"
                        >
                          <input
                            id={`notify-except-approvers-${tIdx}`}
                            type="checkbox"
                            checked={Boolean(target.exceptApprovers)}
                            onChange={(e) =>
                              handleNotifyExceptApproversChange(tIdx, e.target.checked)
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <div>
                            <span className="block text-[11px] font-semibold text-slate-800 leading-tight">
                              Except Approvers
                            </span>
                            <span className="block text-[10px] text-slate-500 leading-tight">
                              Skip approvers to avoid double notification
                            </span>
                          </div>
                        </label>

                        <div className="relative group inline-flex items-center">
                          <span
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-indigo-700 cursor-help border border-indigo-200"
                            title="When enabled, users who are already approvers for this leave request are excluded from this CC notification so they don't get notified twice."
                          >
                            i
                          </span>
                          <div className="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 transition-opacity duration-150 absolute bottom-full right-0 mb-2 z-50 w-64 rounded-lg bg-slate-900 p-2.5 text-[11px] leading-relaxed text-slate-100 shadow-xl border border-slate-700">
                            <p className="font-semibold text-amber-300 mb-0.5">
                              Why Except Approvers?
                            </p>
                            <p>
                              Approvers already receive Approval Needed alerts. Turn this ON so approvers in this table (Team, Project, Council, etc.) don&apos;t receive a duplicate CC notification.
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex w-full items-center justify-between pt-2">
          {onDelete && rule?.id ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => onDelete(rule)}
              disabled={saving}
            >
              Delete Rule
            </Button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={saving}>
              Save Leave Rule
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
