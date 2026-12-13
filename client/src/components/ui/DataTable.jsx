import { useState } from "react";
import Button from "./Button.jsx";
import EmptyState from "./EmptyState.jsx";
import Pagination from "./Pagination.jsx";
import { Skeleton } from "./LoadingState.jsx";

const ALIGN = {
  left: "text-left",
  right: "text-right",
  center: "text-center",
};

function nextSort(sort, key) {
  if (!sort || sort.key !== key) return { key, direction: "asc" };

  if (sort.direction === "asc") return { key, direction: "desc" };

  return null;
}

function SortIndicator({ direction }) {
  return (
    <span aria-hidden="true" className="ml-1 inline-block w-2 text-[10px] leading-none">
      {direction === "asc" ? "▲" : direction === "desc" ? "▼" : "◇"}
    </span>
  );
}

/*
 * One table contract for every list screen: loading, error-with-retry, empty
 * and populated states are decided here so pages only describe their columns.
 */
export default function DataTable({
  columns,
  rows = [],
  data,
  rowKey = "id",
  keyField,
  loading = false,
  error = null,
  onRetry,
  empty,
  sort = null,
  onSortChange,
  onReorderColumns = null,
  actions,
  pagination = null,
  onPageChange,
  className = "",
}) {
  const tableRows = rows && rows.length > 0 ? rows : (data ?? rows ?? []);
  const effectiveRowKey = keyField ?? rowKey;
  const [draggedColKey, setDraggedColKey] = useState(null);
  const [dragOverColKey, setDragOverColKey] = useState(null);

  const visible = columns.filter((column) => column.hidden !== true);
  const span = visible.length + (actions ? 1 : 0);
  const keyOf =
    typeof effectiveRowKey === "function" ? effectiveRowKey : (row) => row?.[effectiveRowKey];

  const emptyState =
    empty === undefined ? (
      <EmptyState title="Nothing to show yet" description="No rows matched this view." />
    ) : (
      empty
    );

  return (
    <div className={`flex flex-col flex-1 min-h-0 w-full min-w-0 max-w-full gap-3 overflow-hidden ${className}`}>
      <div className="flex-1 min-h-0 w-full max-w-full overflow-auto rounded-card border border-line bg-surface">
        <table className="min-w-full border-collapse text-sm" aria-busy={loading ? "true" : undefined}>
          <caption className="sr-only">Data table</caption>

          <thead className="sticky top-0 z-10 bg-surface-sunken shadow-2xs">
            <tr className="border-b border-line bg-surface-sunken">
              {visible.map((column) => {
                const isSorted = sort?.key === column.key;
                const align = ALIGN[column.align] ?? ALIGN.center;
                const canReorder = Boolean(onReorderColumns && !column.alwaysVisible && !column.isFixed);
                const isDragging = draggedColKey === column.key;
                const isOver = dragOverColKey === column.key && draggedColKey !== column.key;

                return (
                  <th
                    key={column.key}
                    scope="col"
                    draggable={canReorder}
                    onDragStart={
                      canReorder
                        ? (e) => {
                            setDraggedColKey(column.key);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", column.key);
                          }
                        : undefined
                    }
                    onDragOver={
                      canReorder
                        ? (e) => {
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            if (dragOverColKey !== column.key) {
                              setDragOverColKey(column.key);
                            }
                          }
                        : undefined
                    }
                    onDrop={
                      canReorder
                        ? (e) => {
                            e.preventDefault();
                            if (draggedColKey && draggedColKey !== column.key) {
                              onReorderColumns(draggedColKey, column.key);
                            }
                            setDraggedColKey(null);
                            setDragOverColKey(null);
                          }
                        : undefined
                    }
                    onDragEnd={
                      canReorder
                        ? () => {
                            setDraggedColKey(null);
                            setDragOverColKey(null);
                          }
                        : undefined
                    }
                    aria-sort={
                      isSorted
                        ? sort.direction === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                    }
                    style={column.width ? { width: column.width } : undefined}
                    className={`whitespace-nowrap bg-surface-sunken px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-ink-soft transition-colors ${align} ${
                      isDragging ? "opacity-30 bg-surface-sunken" : ""
                    } ${
                      isOver ? "border-l-2 border-brand bg-brand/5" : ""
                    } ${
                      canReorder
                        ? "group/col relative cursor-grab active:cursor-grabbing hover:bg-surface-sunken/80"
                        : ""
                    }`}
                    title={canReorder ? "Drag column header to reorder" : undefined}
                  >
                    {canReorder ? (
                      <svg
                        className="pointer-events-none absolute left-1 top-1/2 h-3 w-3 -translate-y-1/2 text-ink-muted opacity-0 transition-opacity group-hover/col:opacity-70"
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                      >
                        <circle cx="9" cy="5" r="2" />
                        <circle cx="9" cy="12" r="2" />
                        <circle cx="9" cy="19" r="2" />
                        <circle cx="15" cy="5" r="2" />
                        <circle cx="15" cy="12" r="2" />
                        <circle cx="15" cy="19" r="2" />
                      </svg>
                    ) : null}

                    <div className="inline-flex items-center">
                      {column.sortable && onSortChange ? (
                        <button
                          type="button"
                          onClick={() => onSortChange(nextSort(sort, column.key))}
                          className="inline-flex items-center rounded hover:text-ink"
                        >
                          {column.header}
                          <SortIndicator
                            direction={isSorted ? sort.direction : null}
                          />
                          <span className="sr-only">
                            {isSorted
                              ? sort.direction === "asc"
                                ? ", sorted ascending, activate to sort descending"
                                : ", sorted descending, activate to clear sorting"
                              : ", activate to sort ascending"}
                          </span>
                        </button>
                      ) : (
                        column.header
                      )}
                    </div>
                  </th>
                );
              })}

              {actions ? (
                <th
                  scope="col"
                  className="bg-surface-sunken px-4 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-ink-soft"
                >
                  <span className="sr-only">Row actions</span>
                </th>
              ) : null}
            </tr>
          </thead>

          <tbody>
            {loading ? (
              Array.from({ length: 5 }).map((_, rowIndex) => (
                <tr key={`skeleton-${rowIndex}`} className="border-b border-line last:border-0 skeleton-row">
                  {Array.from({ length: span }).map((__, cellIndex) => (
                    <td key={cellIndex} className="px-4 py-3">
                      <Skeleton className="h-4 w-full max-w-40" />
                    </td>
                  ))}
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={span} className="px-4 py-10 text-center">
                  <p className="text-sm font-medium text-danger">
                    {error.message || "This table could not be loaded."}
                  </p>

                  {onRetry ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="mt-3"
                      onClick={onRetry}
                    >
                      Try again
                    </Button>
                  ) : null}
                </td>
              </tr>
            ) : tableRows.length === 0 ? (
              <tr>
                <td colSpan={span} className="p-0">
                  {emptyState}
                </td>
              </tr>
            ) : (
              tableRows.map((row) => (
                <tr
                  key={keyOf(row)}
                  className="border-b border-line transition-colors last:border-0 hover:bg-surface-sunken"
                >
                  {visible.map((column) => (
                    <td
                      key={column.key}
                      className={`px-4 py-3 align-middle text-ink ${
                        ALIGN[column.align] ?? ALIGN.center
                      } ${column.className ?? ""}`}
                    >
                      {column.render ? column.render(row) : row?.[column.key]}
                    </td>
                  ))}

                  {actions ? (
                    <td className="px-4 py-3 text-right align-middle">
                      <div className="flex items-center justify-end gap-1.5">
                        {actions(row)}
                      </div>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pagination && !loading && !error ? (
        <div className="shrink-0">
          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onChange={onPageChange}
            disabled={loading}
          />
        </div>
      ) : null}
    </div>
  );
}
