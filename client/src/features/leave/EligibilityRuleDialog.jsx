import { useMemo, useState } from "react";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Select from "../../components/ui/Select.jsx";
import { MONTH_OPTIONS, DAY_OPTIONS } from "../../components/ui/calendarOptions.js";
import useAsyncData from "../../hooks/useAsyncData.js";
import {
  authorization as authorizationApi,
  leave as leaveApi,
  tables as tablesApi,
} from "../../services/resources.js";
import useEntryOptions from "../records/useEntryOptions.js";

function operatorsForType(dataType) {
  if (dataType === "number") {
    return [
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
      { value: "gt", label: "Greater than (>)" },
      { value: "gte", label: "Greater than or equal (>=)" },
      { value: "lt", label: "Less than (<)" },
      { value: "lte", label: "Less than or equal (<=)" },
      { value: "between", label: "Between" },
      { value: "empty", label: "Is empty" },
      { value: "not_empty", label: "Is not empty" },
    ];
  }
  if (
    ["dropdown", "month", "days", "user_reference", "entity_reference", "record_reference"].includes(
      dataType
    ) ||
    dataType === "roles"
  ) {
    return [
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
      { value: "in", label: "In list (multiple)" },
      { value: "empty", label: "Is empty" },
      { value: "not_empty", label: "Is not empty" },
    ];
  }
  if (dataType === "toggle" || dataType === "checkbox") {
    return [
      { value: "eq", label: "Equals (=)" },
      { value: "neq", label: "Not Equals (!=)" },
    ];
  }
  return [
    { value: "eq", label: "Equals (=)" },
    { value: "neq", label: "Not Equals (!=)" },
    { value: "contains", label: "Contains" },
    { value: "in", label: "In list (comma separated)" },
    { value: "empty", label: "Is empty" },
    { value: "not_empty", label: "Is not empty" },
  ];
}

function ConditionValueEditor({ condition, fieldMeta, optionsFor, roles, onChange }) {
  const op = condition.operator;
  if (op === "empty" || op === "not_empty") {
    return (
      <span className="text-xs italic text-ink-muted px-2">
        No value needed
      </span>
    );
  }

  const dataType = fieldMeta?.dataType || "text";

  let opts = [];
  if (fieldMeta?.key === "roles" || fieldMeta?.key === "role") {
    opts = roles.map((r) => ({ value: r.key, label: r.label }));
  } else if (dataType === "month") {
    opts = MONTH_OPTIONS;
  } else if (dataType === "days") {
    opts = DAY_OPTIONS;
  } else if (fieldMeta?.column) {
    opts = optionsFor(fieldMeta.column) || [];
  }

  if (dataType === "toggle" || dataType === "checkbox") {
    return (
      <Select
        value={condition.value === true ? "true" : condition.value === false ? "false" : ""}
        placeholder="Select..."
        options={[
          { value: "true", label: "Yes / True" },
          { value: "false", label: "No / False" },
        ]}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "true" ? true : v === "false" ? false : "");
        }}
      />
    );
  }

  if (op === "in" && opts.length > 0) {
    const selectedList = (
      Array.isArray(condition.value)
        ? condition.value
        : String(condition.value || "").split(",")
    )
      .map((v) => String(v).trim())
      .filter(Boolean);

    const isSelected = (val) =>
      selectedList.some((v) => v.toLowerCase() === String(val).toLowerCase());

    const toggleOpt = (optVal) => {
      const next = isSelected(optVal)
        ? selectedList.filter((v) => v.toLowerCase() !== String(optVal).toLowerCase())
        : [...selectedList, String(optVal)];
      onChange(next);
    };

    return (
      <div className="flex flex-wrap gap-1 rounded border border-line bg-surface p-2">
        {opts.map((opt) => (
          <button
            type="button"
            key={opt.value}
            onClick={() => toggleOpt(opt.value)}
            className={`rounded border px-2 py-0.5 text-[11px] transition-colors ${
              isSelected(opt.value)
                ? "border-indigo-400 bg-indigo-100 font-semibold text-indigo-800"
                : "border-line bg-surface-sunken text-ink-soft hover:bg-surface"
            }`}
          >
            {isSelected(opt.value) ? "✓ " : "+ "}
            {opt.label}
          </button>
        ))}
      </div>
    );
  }

  if (opts.length > 0) {
    return (
      <Select
        value={condition.value ?? ""}
        placeholder="Select value..."
        options={opts}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  if (dataType === "number") {
    return (
      <input
        type="number"
        className="h-10 w-full rounded-control border border-line-strong bg-surface px-3 text-sm text-ink focus:border-brand focus:outline-none"
        value={condition.value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        placeholder="Enter number..."
      />
    );
  }

  return (
    <input
      type="text"
      className="h-10 w-full rounded-control border border-line-strong bg-surface px-3 text-sm text-ink focus:border-brand focus:outline-none"
      value={Array.isArray(condition.value) ? condition.value.join(", ") : condition.value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder="Enter value..."
    />
  );
}

/**
 * Configures dynamic profile-based eligibility rules for a Leave Type.
 */
export default function EligibilityRuleDialog({
  open,
  leaveTypeItem,
  initialRule,
  onClose,
  onSave,
  saving,
}) {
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

  const availableFields = useMemo(() => {
    const list = [];
    for (const col of userColumns) {
      if (["id", "created_at", "updated_at", "last_login_at"].includes(col.key)) continue;
      list.push({
        key: col.key,
        label: col.label,
        dataType: col.dataType,
        column: col,
        operators: operatorsForType(col.dataType),
      });
    }
    list.push({
      key: "roles",
      label: "Roles",
      dataType: "roles",
      column: null,
      operators: operatorsForType("roles"),
    });
    return list;
  }, [userColumns]);

  const fieldMap = useMemo(
    () => new Map(availableFields.map((f) => [f.key, f])),
    [availableFields]
  );

  const [eligibilityMode, setEligibilityMode] = useState(
    initialRule?.eligibilityMode || "all"
  );
  const [combinator, setCombinator] = useState(initialRule?.combinator || "AND");
  const [conditions, setConditions] = useState(
    Array.isArray(initialRule?.conditions) ? initialRule.conditions : []
  );

  const previewKey = open
    ? `eligibility-preview:${eligibilityMode}:${combinator}:${JSON.stringify(conditions)}`
    : "eligibility-preview:closed";

  const { data: previewRes, loading: previewLoading } = useAsyncData(previewKey, () =>
    open
      ? leaveApi.previewEligibility({ eligibilityMode, combinator, conditions })
      : Promise.resolve(null)
  );
  const preview = previewRes?.data ?? null;

  function addCondition() {
    const firstField = availableFields[0];
    setConditions((prev) => [
      ...prev,
      {
        source: "user",
        field: firstField?.key || "staff_type",
        operator: firstField?.operators?.[0]?.value || "eq",
        value: "",
      },
    ]);
  }

  function updateCondition(idx, patch) {
    setConditions((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  }

  function removeCondition(idx) {
    setConditions((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleSave(e) {
    e.preventDefault();
    onSave({
      leaveType: leaveTypeItem.leaveType,
      leaveTypeRecordId: leaveTypeItem.recordId,
      eligibilityMode,
      combinator,
      conditions: eligibilityMode === "conditions" ? conditions : [],
    });
  }

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      title={`Eligibility Rule — ${leaveTypeItem?.leaveType ?? ""}`}
      description="Define which employees qualify for this leave type using any user profile attribute or role."
      size="lg"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              eligibilityMode === "all"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="eligibilityMode"
              checked={eligibilityMode === "all"}
              onChange={() => setEligibilityMode("all")}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">All Active Employees</p>
              <p className="text-xs text-ink-soft">
                Every active employee receives this leave type by default.
              </p>
            </div>
          </label>

          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-card border p-3 transition-colors ${
              eligibilityMode === "conditions"
                ? "border-indigo-500 bg-indigo-50/70"
                : "border-line bg-surface hover:bg-surface-sunken"
            }`}
          >
            <input
              type="radio"
              name="eligibilityMode"
              checked={eligibilityMode === "conditions"}
              onChange={() => {
                setEligibilityMode("conditions");
                if (conditions.length === 0) addCondition();
              }}
              className="mt-1 accent-indigo-600"
            />
            <div>
              <p className="text-sm font-semibold text-ink">Targeted Users (By Profile)</p>
              <p className="text-xs text-ink-soft">
                Only employees matching dynamic user profile/role conditions get this leave.
              </p>
            </div>
          </label>
        </div>

        {eligibilityMode === "conditions" ? (
          <div className="space-y-3 rounded-card border border-line bg-surface-sunken p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-ink-soft">Match</span>
                <select
                  value={combinator}
                  onChange={(e) => setCombinator(e.target.value)}
                  className="rounded border border-line-strong bg-surface px-2 py-1 text-xs font-semibold text-ink"
                >
                  <option value="AND">ALL conditions (AND)</option>
                  <option value="OR">ANY condition (OR)</option>
                </select>
              </div>

              <Button type="button" size="sm" variant="secondary" onClick={addCondition}>
                + Add condition
              </Button>
            </div>

            {conditions.length === 0 ? (
              <p className="text-xs text-ink-muted">
                No conditions added yet — all users will match until you add at least one condition.
              </p>
            ) : (
              <div className="space-y-2">
                {conditions.map((cond, idx) => {
                  const fMeta = fieldMap.get(cond.field);
                  const ops = fMeta?.operators || operatorsForType("text");
                  return (
                    <div
                      key={idx}
                      className="grid grid-cols-1 items-start gap-2 rounded-control border border-line bg-surface p-2.5 sm:grid-cols-[1fr_170px_1.2fr_auto]"
                    >
                      <Select
                        value={cond.field}
                        options={availableFields.map((f) => ({ value: f.key, label: f.label }))}
                        onChange={(e) => {
                          const nextField = fieldMap.get(e.target.value);
                          updateCondition(idx, {
                            source: "user",
                            field: e.target.value,
                            operator: nextField?.operators?.[0]?.value || "eq",
                            value: "",
                          });
                        }}
                      />

                      <Select
                        value={cond.operator}
                        options={ops}
                        onChange={(e) => updateCondition(idx, { operator: e.target.value })}
                      />

                      <ConditionValueEditor
                        condition={cond}
                        fieldMeta={fMeta}
                        optionsFor={optionsFor}
                        roles={roles}
                        onChange={(val) => updateCondition(idx, { value: val })}
                      />

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-danger"
                        onClick={() => removeCondition(idx)}
                      >
                        Remove
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* Live Matching Employees Preview */}
        <div className="rounded-card border border-line bg-surface p-3 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-ink">Eligible Employees Preview</span>
            <Badge tone={preview?.matchedCount > 0 ? "success" : "neutral"}>
              {previewLoading
                ? "Checking..."
                : `${preview?.matchedCount ?? 0} of ${preview?.totalActiveUsers ?? 0} active users match`}
            </Badge>
          </div>

          {!previewLoading && preview?.matchedUsers?.length > 0 ? (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pt-1">
              {preview.matchedUsers.map((u) => (
                <span
                  key={u.id}
                  className="inline-flex items-center rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-[11px] text-ink"
                >
                  {u.fullName}
                </span>
              ))}
            </div>
          ) : !previewLoading ? (
            <p className="text-ink-muted">No active users currently match these conditions.</p>
          ) : null}
        </div>

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            Save Eligibility Rule
          </Button>
        </div>
      </form>
    </Modal>
  );
}
