import { useMemo, useState } from "react";

import Button from "../../components/ui/Button.jsx";
import Modal from "../../components/ui/Modal.jsx";
import Select from "../../components/ui/Select.jsx";

import useMutation from "../../hooks/useMutation.js";
import { errorMessage } from "../../services/errors.js";
import { tables as tablesApi } from "../../services/resources.js";

const FORM_ID = "reference-display-dialog-form";

const SEPARATOR_OPTIONS = [
  { value: "space", label: "Space (e.g. First Last)" },
  { value: "dot", label: "Dot (e.g. First · Last)" },
  { value: "comma", label: "Comma (e.g. First, Last)" },
  { value: "dash", label: "Dash (e.g. First - Last)" },
];

function OrderedColumnPicker({
  title,
  description,
  columns,
  selectedKeys,
  onChange,
}) {
  const columnMap = useMemo(
    () => new Map(columns.map((c) => [c.key, c])),
    [columns]
  );

  function toggleKey(key) {
    if (selectedKeys.includes(key)) {
      onChange(selectedKeys.filter((k) => k !== key));
    } else {
      onChange([...selectedKeys, key]);
    }
  }

  function moveKey(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= selectedKeys.length) return;
    const next = [...selectedKeys];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onChange(next);
  }

  return (
    <div className="space-y-2.5 rounded-control border border-line bg-surface p-3">
      <div>
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-xs text-ink-soft">{description}</p>
      </div>

      {selectedKeys.length > 0 ? (
        <div className="space-y-1.5 rounded-control bg-surface-sunken p-2">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
            Selected order ({selectedKeys.length})
          </p>
          <div className="flex flex-wrap gap-1.5">
            {selectedKeys.map((key, index) => {
              const col = columnMap.get(key);
              return (
                <div
                  key={key}
                  className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-800"
                >
                  <span>
                    {index + 1}. {col?.label ?? key}
                  </span>
                  {selectedKeys.length > 1 ? (
                    <>
                      <button
                        type="button"
                        onClick={() => moveKey(index, -1)}
                        disabled={index === 0}
                        className="ml-0.5 rounded px-1 text-[11px] hover:bg-indigo-100 disabled:opacity-35"
                        title="Move left"
                      >
                        ←
                      </button>
                      <button
                        type="button"
                        onClick={() => moveKey(index, 1)}
                        disabled={index === selectedKeys.length - 1}
                        className="rounded px-1 text-[11px] hover:bg-indigo-100 disabled:opacity-35"
                        title="Move right"
                      >
                        →
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => toggleKey(key)}
                    className="ml-0.5 rounded px-1 text-[11px] text-indigo-600 hover:bg-indigo-100 hover:text-indigo-900"
                    title={`Remove ${col?.label ?? key}`}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
        {columns.map((column) => {
          const checked = selectedKeys.includes(column.key);
          return (
            <label
              key={column.key}
              className={`flex cursor-pointer items-center gap-2 rounded border px-2.5 py-1.5 text-xs transition-colors ${
                checked
                  ? "border-indigo-300 bg-indigo-50/70 text-ink font-medium"
                  : "border-line bg-surface text-ink-soft hover:bg-surface-sunken"
              }`}
            >
              <input
                type="checkbox"
                className="h-3.5 w-3.5 rounded accent-indigo-600"
                checked={checked}
                onChange={() => toggleKey(column.key)}
              />
              <span className="truncate">{column.label}</span>
              <code className="ml-auto font-mono text-[10px] text-ink-muted">
                {column.key}
              </code>
            </label>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Configures which columns of a table render inline in relation columns and which
 * appear inside the floating hover tooltip card across all referencing tables.
 */
export default function ReferenceDisplayDialog({ table, columns = [], onClose, onSaved }) {
  const isUsersTable = table?.storageKind === "system_users" || table?.key === "users";

  const selectableColumns = useMemo(() => {
    const active = columns
      .filter((col) => col.status === "active")
      .map((col) => ({ key: col.key, label: col.label }));

    if (isUsersTable && !active.some((c) => c.key === "roles")) {
      active.push({ key: "roles", label: "Roles" });
    }

    return active;
  }, [columns, isUsersTable]);

  const initialConfig = table?.referenceConfig ?? {};

  const [displayColumns, setDisplayColumns] = useState(() =>
    Array.isArray(initialConfig.displayColumns)
      ? initialConfig.displayColumns
      : isUsersTable
        ? ["first_name", "last_name"]
        : table?.displayColumnKey
          ? [table.displayColumnKey]
          : []
  );

  const [tooltipColumns, setTooltipColumns] = useState(() =>
    Array.isArray(initialConfig.tooltipColumns)
      ? initialConfig.tooltipColumns
      : isUsersTable
        ? ["first_name", "last_name", "email"]
        : []
  );

  const [separator, setSeparator] = useState(initialConfig.separator || "space");

  const { run, pending, error } = useMutation();

  function handleReset() {
    setDisplayColumns(isUsersTable ? ["first_name", "last_name"] : []);
    setTooltipColumns(isUsersTable ? ["first_name", "last_name", "email"] : []);
    setSeparator("space");
  }

  async function handleSubmit(event) {
    event.preventDefault();

    const payload = {
      referenceConfig: {
        displayColumns,
        tooltipColumns,
        separator,
      },
    };

    const outcome = await run(() => tablesApi.update(table.id, payload));

    if (outcome.ok) {
      onSaved(outcome.result?.data);
    }
  }

  return (
    <Modal
      open
      onClose={pending ? () => {} : onClose}
      title={`Relation Display — “${table.label}”`}
      description="Control what linked columns (like Members or lookups) show inline in rows and what extra details appear when hovering over an item."
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={handleReset} disabled={pending}>
            Reset to default
          </Button>

          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>

            <Button type="submit" form={FORM_ID} loading={pending}>
              Save display settings
            </Button>
          </div>
        </div>
      }
    >
      <form id={FORM_ID} onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <p
            role="alert"
            className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-sm font-medium text-danger"
          >
            {errorMessage(error, "Could not save relation display settings.")}
          </p>
        ) : null}

        <OrderedColumnPicker
          title="1. Inline Cell Columns (Shown in table rows & pickers)"
          description="Select which column(s) appear directly inside relation cells referencing this table. Leave empty to use the table's default display column."
          columns={selectableColumns}
          selectedKeys={displayColumns}
          onChange={setDisplayColumns}
        />

        {displayColumns.length > 1 ? (
          <Select
            id="ref-display-separator"
            label="Inline separator between multiple columns"
            value={separator}
            onChange={(event) => setSeparator(event.target.value)}
            options={SEPARATOR_OPTIONS}
          />
        ) : null}

        <OrderedColumnPicker
          title="2. Hover Tooltip Box Columns (Shown on cursor hover)"
          description="Select which details appear inside the floating card when a user hovers their cursor over a referenced record/user in a table row."
          columns={selectableColumns}
          selectedKeys={tooltipColumns}
          onChange={setTooltipColumns}
        />
      </form>
    </Modal>
  );
}
