import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import Badge from "../../components/ui/Badge.jsx";
import Button from "../../components/ui/Button.jsx";
import ConfirmDialog from "../../components/ui/ConfirmDialog.jsx";
import EmptyState from "../../components/ui/EmptyState.jsx";
import { LoadingState } from "../../components/ui/LoadingState.jsx";
import { useToast } from "../../components/ui/ToastContext.js";

import useAsyncData from "../../hooks/useAsyncData.js";
import useMutation from "../../hooks/useMutation.js";
import { PERMISSIONS } from "../../lib/permissions.js";
import { errorMessage } from "../../services/errors.js";
import { tables as tablesApi } from "../../services/resources.js";

import { useMetadata } from "../metadata/MetadataContext.js";
import { usePermissions } from "../permissions/PermissionsContext.js";

import ColumnDialog from "./ColumnDialog.jsx";
import TableDialog from "./TableDialog.jsx";
import LinkColumnDialog from "./LinkColumnDialog.jsx";
import ReferenceDisplayDialog from "./ReferenceDisplayDialog.jsx";

export default function TableDetailPage() {
  const { tableId } = useParams();
  const { can } = usePermissions();
  const { getDataType, lookups, refresh: refreshMetadata } = useMetadata();
  const toast = useToast();

  const canManage = can(PERMISSIONS.TABLES_MANAGE);

  const { data, loading, error, reload } = useAsyncData(`table:${tableId}`, () =>
    tablesApi.get(tableId)
  );

  const { data: usageData, reload: reloadUsage } = useAsyncData(`table-usage:${tableId}`, () =>
    tablesApi.usage(tableId)
  );

  const table = data?.data ?? null;
  const usage = usageData?.data ?? null;

  const allColumns = useMemo(() => data?.data?.columns ?? [], [data]);

  const [dragIndex, setDragIndex] = useState(null);
  const [dropIndex, setDropIndex] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [unlinkTarget, setUnlinkTarget] = useState(null);
  const [connectedFields, setConnectedFields] = useState([]);
  const [archiveConnected, setArchiveConnected] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreConnectedFields, setRestoreConnectedFields] = useState([]);
  const [alsoRestoreField, setAlsoRestoreField] = useState(false);
  const [archiveTableOpen, setArchiveTableOpen] = useState(false);

  const { run, pending } = useMutation();

  const tableNames = useMemo(() => {
    const names = new Map();

    for (const entry of lookups.tables ?? []) {
      names.set(Number(entry.id), entry.label);
    }

    return names;
  }, [lookups.tables]);

  /*
   * System columns keep the position their migration gave them and cannot be
   * edited, so reordering only ever concerns the user-managed active set —
   * which is exactly what the server demands.
   */
  const manageable = useMemo(
    () => allColumns.filter((column) => !column.isSystem && column.status === "active"),
    [allColumns]
  );

  const archivedColumns = useMemo(
    () => allColumns.filter((column) => !column.isSystem && column.status === "archived"),
    [allColumns]
  );

  const systemColumns = useMemo(
    () => allColumns.filter((column) => column.isSystem),
    [allColumns]
  );

  function refresh() {
    reload();
    reloadUsage();
  }

  async function saveOrder(nextColumns) {
    const outcome = await run(() =>
      tablesApi.reorderColumns(
        tableId,
        nextColumns.map((column) => column.id)
      )
    );

    if (outcome.ok) {
      reload();
      return;
    }

    toast.error(errorMessage(outcome.error, "The new order could not be saved."));
  }

  function reorder(from, to) {
    if (from === to || from < 0 || to < 0 || from >= manageable.length || to >= manageable.length) {
      return;
    }

    const next = [...manageable];

    const [moved] = next.splice(from, 1);

    next.splice(to, 0, moved);

    return saveOrder(next);
  }

  function handleDrop(target) {
    const source = dragIndex;

    setDragIndex(null);
    setDropIndex(null);

    if (source === null) return;

    reorder(source, target);
  }

  async function handleOpenArchive(column) {
    setRemoveTarget(column);
    setArchiveConnected(false);
    setConnectedFields([]);
    try {
      const res = await tablesApi.columnConnected(tableId, column.id);
      setConnectedFields(res.data ?? []);
    } catch {
      setConnectedFields([]);
    }
  }

  async function handleOpenRestore(column) {
    setRestoreTarget(column);
    setAlsoRestoreField(false);
    setRestoreConnectedFields([]);
    try {
      const res = await tablesApi.columnConnected(tableId, column.id);
      setRestoreConnectedFields(res.data ?? []);
    } catch {
      setRestoreConnectedFields([]);
    }
  }

  async function confirmRemove() {
    const target = removeTarget;

    const outcome = await run(() =>
      tablesApi.deleteColumn(tableId, target.id, {
        archiveConnectedFields: archiveConnected,
      })
    );

    setRemoveTarget(null);
    setConnectedFields([]);

    if (outcome.ok) {
      toast.success(
        archiveConnected
          ? `“${target.label}” was archived and removed from form.`
          : `“${target.label}” was archived.`
      );
      refresh();
      return;
    }

    toast.error(errorMessage(outcome.error, "The column could not be archived."));
  }

  async function confirmUnlink() {
    const target = unlinkTarget;
    const outcome = await run(() =>
      tablesApi.deleteColumn(tableId, target.id, {
        permanent: true,
        archiveConnectedFields: true,
      })
    );

    setUnlinkTarget(null);

    if (outcome.ok) {
      toast.success(`Relation “${target.label}” was unlinked.`);
      refresh();
      return;
    }

    toast.error(errorMessage(outcome.error, "The relation column could not be unlinked."));
  }

  async function confirmRestore() {
    const target = restoreTarget;

    const outcome = await run(() =>
      tablesApi.restoreColumn(tableId, target.id, {
        restoreConnectedFields: alsoRestoreField,
      })
    );

    setRestoreTarget(null);
    setRestoreConnectedFields([]);

    if (outcome.ok) {
      toast.success(
        alsoRestoreField
          ? `“${target.label}” was restored with its previous values and re-added to form.`
          : `“${target.label}” was restored with its previous values.`
      );
      refresh();
      return;
    }

    toast.error(errorMessage(outcome.error, "The column could not be restored."));
  }

  async function confirmArchiveTable() {
    const outcome = await run(() => tablesApi.archive(tableId));

    setArchiveTableOpen(false);

    if (outcome.ok) {
      toast.success(`“${table.label}” was archived.`);
      reload();
      return;
    }

    toast.error(errorMessage(outcome.error, "The table could not be archived."));
  }

  if (loading) return <LoadingState label="Loading table…" />;

  if (error || !table) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium text-danger">
          {errorMessage(error, "This table could not be loaded.")}
        </p>

        <Button variant="secondary" size="sm" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  }

  /*
   * Custom columns can be added and managed on system_users and system_leave_types tables,
   * while core system columns remain permanently protected. The table itself cannot be archived if it is system.
   */
  const canManageColumns =
    canManage &&
    table.status === "active" &&
    (!table.isSystem ||
      table.storageKind === "system_users" ||
      table.storageKind === "system_leave_types");
  const canArchiveTable = canManage && !table.isSystem && table.status === "active";

  return (
    <div className="flex-1 min-h-0 w-full overflow-y-auto space-y-5 pr-1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-ink">{table.label}</p>

          <code className="font-mono text-xs text-ink-muted">{table.key}</code>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={table.status === "active" ? "success" : "neutral"}>{table.status}</Badge>

          {table.isSystem ? <Badge tone="warning">System</Badge> : null}

          <Badge tone="neutral">
            v{table.schemaVersion} · {allColumns.length}{" "}
            {allColumns.length === 1 ? "column" : "columns"}
          </Badge>

          {canManage && table.status === "active" ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDialog({ mode: "reference-display" })}
            >
              Relation display
            </Button>
          ) : null}

          {canManage ? (
            <Button size="sm" variant="secondary" onClick={() => setDialog({ mode: "table" })}>
              Edit table
            </Button>
          ) : null}

          {canArchiveTable ? (
            <Button size="sm" variant="danger" onClick={() => setArchiveTableOpen(true)}>
              Archive
            </Button>
          ) : null}
        </div>
      </div>

      {table.description ? <p className="text-sm text-ink-soft">{table.description}</p> : null}

      {usage ? (
        <dl className="flex flex-wrap gap-x-6 gap-y-2 rounded-card border border-line bg-surface px-4 py-3 text-sm">
          {[
            ["Records", usage.recordCount],
            ["Mappings", usage.mappingCount],
            ["Used as a relation", usage.relationCount],
            ["Organization sections", usage.entityConfigCount],
            [
              "Relation inline",
              table.referenceConfig?.displayColumns?.length > 0
                ? table.referenceConfig.displayColumns
                    .map((key) => allColumns.find((c) => c.key === key)?.label ?? key)
                    .join(", ")
                : table.displayColumnKey
                  ? allColumns.find((c) => c.key === table.displayColumnKey)?.label ?? table.displayColumnKey
                  : "Default",
            ],
            [
              "Hover box details",
              table.referenceConfig?.tooltipColumns?.length > 0
                ? `${table.referenceConfig.tooltipColumns.length} field(s)`
                : "Off",
            ],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-ink-muted">{label}</dt>
              <dd className="font-medium text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">Columns</h2>

          {canManageColumns ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDialog({ mode: "link-column" })}
              >
                Link Table (Relation)
              </Button>
              <Button size="sm" onClick={() => setDialog({ mode: "column" })}>
                Add column
              </Button>
            </div>
          ) : null}
        </div>

        {manageable.length === 0 ? (
          <EmptyState
            title="No columns yet"
            description="Add the values this table should store. System columns are listed below."
            action={
              canManageColumns ? <Button onClick={() => setDialog({ mode: "column" })}>Add column</Button> : null
            }
          />
        ) : (
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            <p className="border-b border-line bg-surface-sunken px-4 py-2 text-xs text-ink-soft">
              {canManageColumns
                ? "Drag a row to reorder it, or use the arrow buttons. Order decides how records are displayed."
                : "Columns are shown in the order records display them."}
            </p>

            <ol className="divide-y divide-line">
              {manageable.map((column, index) => {
                const isDragging = dragIndex === index;
                const isDropTarget =
                  dropIndex === index && dragIndex !== null && dragIndex !== index;

                return (
                  <li
                    key={column.id}
                    draggable={canManageColumns}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", String(index));
                      setDragIndex(index);
                    }}
                    onDragEnter={() => setDropIndex(index)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      handleDrop(index);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDropIndex(null);
                    }}
                    className={[
                      "flex flex-wrap items-center gap-3 px-4 py-3",
                      isDragging ? "bg-brand-soft opacity-60" : "hover:bg-surface-sunken",
                      isDropTarget ? "border-t-2 border-t-brand" : "",
                    ].join(" ")}
                  >
                    {canManageColumns ? (
                      <span
                        aria-hidden="true"
                        className="cursor-grab text-ink-muted active:cursor-grabbing"
                        title="Drag to reorder"
                      >
                        ⠿
                      </span>
                    ) : null}

                    <span className="w-6 shrink-0 text-right text-xs text-ink-muted">
                      {index + 1}
                    </span>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{column.label}</p>

                      <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                        <code className="font-mono">{column.key}</code>

                        <span>{getDataType(column.dataType)?.label ?? column.dataType}</span>

                        {column.dataType === "record_reference" ? (
                          <span>
                            → {tableNames.get(Number(column.relationTableId || column.config?.targetTableId)) ?? "another table"}
                            {column.config?.targetDisplayColumnKey ? ` (displays ${column.config.targetDisplayColumnKey})` : ""}
                            {column.config?.syncTargetColumnKey ? ` · ⮂ Syncs into ${column.config.syncTargetColumnKey}` : ""}
                            {column.relationPolicy === "multiple" || column.config?.allowMultiple ? " (many)" : ""}
                          </span>
                        ) : null}

                        {column.dataType === "entity_reference" ? (
                          <span>
                            → Organization entity
                            {column.config?.allowMultiple ? " (many)" : ""}
                          </span>
                        ) : null}

                        {column.dataType === "user_reference" ? (
                          <span>
                            → User
                            {column.config?.allowMultiple ? " (many)" : ""}
                          </span>
                        ) : null}

                        {column.dataType === "lookup" ? (
                          <span>
                            ⮑ Linked from {tableNames.get(Number(column.relationTableId || column.config?.targetTableId)) ?? "another table"}
                            {column.config?.targetColumnKey ? ` (${column.config.targetColumnKey})` : ""}
                          </span>
                        ) : null}
                      </p>
                    </div>

                    {column.dataType === "lookup" ? (
                      <Badge tone="brand">Linked / Lookup</Badge>
                    ) : null}

                    {column.dataType === "record_reference" ? (
                      <Badge tone={column.config?.syncTargetColumnKey ? "brand" : "neutral"}>
                        {column.config?.syncTargetColumnKey ? "Relation (Synced)" : "Relation"}
                      </Badge>
                    ) : null}

                    {column.isRequired ? <Badge tone="brand">Required</Badge> : null}

                    {!column.isVisible ? <Badge tone="neutral">Hidden</Badge> : null}

                    <span className="sr-only">
                      Position {index + 1} of {manageable.length}
                    </span>

                    {canManageColumns ? (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => reorder(index, index - 1)}
                          disabled={pending || index === 0}
                          aria-label={`Move ${column.label} up`}
                        >
                          <span aria-hidden="true">↑</span>
                        </Button>

                        <Button
                          variant="quiet"
                          size="sm"
                          onClick={() => reorder(index, index + 1)}
                          disabled={pending || index === manageable.length - 1}
                          aria-label={`Move ${column.label} down`}
                        >
                          <span aria-hidden="true">↓</span>
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setDialog({ mode: "column", column })}
                        >
                          Edit
                        </Button>

                        {column.dataType === "record_reference" ||
                        column.dataType === "lookup" ||
                        column.relationTableId ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-danger hover:text-danger hover:bg-danger-soft"
                            onClick={() => setUnlinkTarget(column)}
                            title="Unlink this relation without archiving the target table"
                          >
                            Unlink
                          </Button>
                        ) : (
                          <Button variant="ghost" size="sm" onClick={() => handleOpenArchive(column)}>
                            Archive
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </div>
        )}
      </section>

      {systemColumns.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">System columns</h2>

          <p className="text-xs text-ink-soft">
            These are maintained by the platform and cannot be edited or reordered.
          </p>

          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {systemColumns.map((column) => (
              <li key={column.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink">{column.label}</p>

                  <p className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                    <code className="font-mono">{column.key}</code>

                    <span>{getDataType(column.dataType)?.label ?? column.dataType}</span>
                  </p>
                </div>

                <Badge tone="warning">System</Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {archivedColumns.length > 0 ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-ink">Archived columns</h2>

          <p className="text-xs text-ink-soft">
            Values already stored under these columns stay in existing records.
          </p>

          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {archivedColumns.map((column) => (
              <li key={column.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-ink-soft">{column.label}</p>

                  <code className="font-mono text-xs text-ink-muted">{column.key}</code>
                </div>

                <div className="flex items-center gap-2">
                  <Badge tone="neutral">archived</Badge>

                  {canManageColumns ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenRestore(column)}
                      disabled={pending}
                    >
                      Restore
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {usage?.inboundRelations && usage.inboundRelations.length > 0 ? (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Linked By Other Tables (Relations)</h2>
            <Badge tone="brand">
              {usage.inboundRelations.length} inbound {usage.inboundRelations.length === 1 ? "relation" : "relations"}
            </Badge>
          </div>

          <p className="text-xs text-ink-soft">
            These tables reference this table or link live column data from here without duplicating storage.
          </p>

          <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
            {usage.inboundRelations.map((rel) => (
              <li
                key={`${rel.tableId}-${rel.columnId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link
                      to={`/admin/tables/${rel.tableId}`}
                      className="text-sm font-semibold text-brand hover:underline"
                    >
                      {rel.tableLabel}
                    </Link>
                    <code className="font-mono text-xs text-ink-muted">({rel.tableKey})</code>
                  </div>

                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                    <span>
                      Column: <strong className="text-ink">{rel.columnLabel}</strong>
                    </span>
                    <code className="font-mono text-ink-muted">{rel.columnKey}</code>
                    {rel.dataType === "lookup" ? (
                      <span>
                        → Live lookup of <code>{rel.config?.targetColumnKey}</code> from this table
                      </span>
                    ) : (
                      <span>→ References records of this table</span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Badge tone={rel.dataType === "lookup" ? "brand" : "neutral"}>
                    {rel.dataType === "lookup" ? "Live Lookup" : "Record Reference"}
                  </Badge>

                  <Link to={`/admin/tables/${rel.tableId}`}>
                    <Button variant="ghost" size="sm">
                      View Table →
                    </Button>
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {dialog?.mode === "table" ? (
        <TableDialog
          table={table}
          columns={allColumns}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            toast.success(`“${saved?.label ?? "Table"}” was saved.`);
            refresh();
          }}
        />
      ) : null}

      {dialog?.mode === "reference-display" ? (
        <ReferenceDisplayDialog
          table={table}
          columns={allColumns}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            toast.success(`Relation display settings saved for “${saved?.label ?? table.label}”.`);
            refresh();
            refreshMetadata();
          }}
        />
      ) : null}

      {dialog?.mode === "link-column" ? (
        <LinkColumnDialog
          table={table}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            refresh();
          }}
        />
      ) : null}

      {dialog?.mode === "column" ? (
        <ColumnDialog
          tableId={tableId}
          column={dialog.column ?? null}
          recordCount={usage?.recordCount ?? 0}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            const wasEdit = Boolean(dialog.column);

            setDialog(null);
            toast.success(
              wasEdit
                ? `“${saved?.label ?? "Column"}” was saved.`
                : `“${saved?.label ?? "Column"}” was added.`
            );
            refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Archive column"
        message={`Archive “${removeTarget?.label ?? ""}”?`}
        detail={
          <div className="space-y-3">
            <p>
              Values already stored stay in existing records, but the column leaves the active table.
            </p>
            {connectedFields.length > 0 ? (
              <div className="rounded-control border border-line bg-surface-sunken p-3 text-xs space-y-2">
                <p className="font-medium text-ink">
                  This column is connected to {connectedFields.length === 1 ? "a form field" : `${connectedFields.length} form fields`}:
                </p>
                <ul className="list-disc list-inside text-ink-soft space-y-1">
                  {connectedFields.map((f) => (
                    <li key={f.mappingId}>
                      <strong className="text-ink">{f.fieldLabel}</strong> in form{" "}
                      <strong className="text-ink">{f.formLabel}</strong>
                      {f.fieldStatus === "archived" ? " (already archived)" : ""}
                    </li>
                  ))}
                </ul>
                {connectedFields.some((f) => f.isInForm !== false) ? (
                  <label className="flex items-center gap-2 pt-1 font-medium text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={archiveConnected}
                      onChange={(e) => setArchiveConnected(e.target.checked)}
                      className="rounded border-line-strong text-brand focus:ring-brand"
                    />
                    <span>
                      Also remove mapped field from form {connectedFields.length === 1 ? `(${connectedFields[0].formLabel})` : ""}
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        }
        confirmLabel="Archive column"
        loading={pending}
        onCancel={() => {
          setRemoveTarget(null);
          setConnectedFields([]);
        }}
        onConfirm={confirmRemove}
      />

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Restore column"
        message={`Restore “${restoreTarget?.label ?? ""}”?`}
        tone="primary"
        detail={
          <div className="space-y-3">
            <p className="text-xs text-ink-soft">
              Values stored under this column before archiving will be restored and visible again in records.
            </p>
            {restoreConnectedFields.length > 0 ? (
              <div className="rounded-control border border-line bg-surface-sunken p-3 text-xs space-y-2">
                <p className="font-medium text-ink">Previous mapping connection:</p>
                <ul className="list-disc list-inside text-ink-soft space-y-1">
                  {restoreConnectedFields.map((f) => (
                    <li key={f.mappingId}>
                      <strong className="text-ink">{f.fieldLabel}</strong> in form{" "}
                      <strong className="text-ink">{f.formLabel}</strong>
                      {f.fieldStatus === "archived"
                        ? " (currently archived)"
                        : " (currently active)"}
                    </li>
                  ))}
                </ul>
                {restoreConnectedFields.length > 0 ? (
                  <label className="flex items-center gap-2 pt-1 font-medium text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={alsoRestoreField}
                      onChange={(e) => setAlsoRestoreField(e.target.checked)}
                      className="rounded border-line-strong text-brand focus:ring-brand"
                    />
                    <span>
                      Also restore field to form {restoreConnectedFields.length === 1 ? `(${restoreConnectedFields[0].formLabel})` : ""} and reconnect mapping
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        }
        confirmLabel="Restore column"
        loading={pending}
        onCancel={() => {
          setRestoreTarget(null);
          setRestoreConnectedFields([]);
        }}
        onConfirm={confirmRestore}
      />

      <ConfirmDialog
        open={archiveTableOpen}
        title="Archive table"
        message={`Archive “${table.label}”?`}
        detail="A table is refused while it still holds records, is used by a mapping, or is the target of a relation column."
        confirmLabel="Archive table"
        loading={pending}
        onCancel={() => setArchiveTableOpen(false)}
        onConfirm={confirmArchiveTable}
      />

      <ConfirmDialog
        open={Boolean(unlinkTarget)}
        title="Unlink relation"
        message={`Unlink relation “${unlinkTarget?.label ?? ""}”?`}
        tone="danger"
        detail={
          <div className="space-y-2 text-xs">
            <p className="text-ink">
              This will remove the relation column and its form connection from this table.
            </p>
            <p className="text-ink-soft">
              The linked table{" "}
              <strong className="text-ink">
                {tableNames.get(
                  Number(unlinkTarget?.relationTableId || unlinkTarget?.config?.targetTableId)
                ) || "target table"}
              </strong>{" "}
              and its records will <strong>not</strong> be archived or deleted.
            </p>
          </div>
        }
        confirmLabel="Unlink relation"
        loading={pending}
        onCancel={() => setUnlinkTarget(null)}
        onConfirm={confirmUnlink}
      />
    </div>
  );
}
