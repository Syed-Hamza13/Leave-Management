import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { formatRecordValue, isEmptyValue } from "./recordValues.js";

function ReferenceItemWithTooltip({ item, showSeparator }) {
  const triggerRef = useRef(null);
  const [coords, setCoords] = useState(null);
  const hasTooltip = Array.isArray(item.tooltipFields) && item.tooltipFields.length > 0;

  function openTooltip() {
    if (!hasTooltip || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const cardWidth = 320;
    const estimatedHeight = 64 + item.tooltipFields.length * 28;
    const gap = 8;

    let left = rect.right + gap;
    if (left + cardWidth > window.innerWidth - 12) {
      left = rect.left - cardWidth - gap;
    }
    if (left < 12) {
      left = Math.max(12, Math.min(rect.left, window.innerWidth - cardWidth - 12));
    }

    let top = rect.top - 4;
    if (top + estimatedHeight > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - estimatedHeight - 12);
    }

    setCoords({ top, left });
  }

  function closeTooltip() {
    setCoords(null);
  }

  useEffect(() => {
    if (!coords) return undefined;
    const onScroll = () => setCoords(null);
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [coords]);

  if (!hasTooltip) {
    return (
      <span>
        {item.label}
        {showSeparator ? "," : ""}
      </span>
    );
  }

  return (
    <>
      <span
        ref={triggerRef}
        tabIndex={0}
        onMouseEnter={openTooltip}
        onMouseLeave={closeTooltip}
        onFocus={openTooltip}
        onBlur={closeTooltip}
        className="inline-flex items-center rounded transition-colors hover:text-brand focus:outline-none focus:ring-1 focus:ring-brand/40 cursor-default"
      >
        {item.label}
      </span>
      {showSeparator ? <span>,</span> : null}

      {coords
        ? createPortal(
            <div
              role="tooltip"
              style={{
                top: `${coords.top}px`,
                left: `${coords.left}px`,
                minWidth: "220px",
                maxWidth: "340px",
              }}
              className="pointer-events-none fixed z-50 rounded-card border border-line-strong bg-surface p-3 text-left shadow-xl"
            >
              <p className="border-b border-line pb-1.5 text-xs font-semibold text-ink">
                {item.tooltipTitle || item.label}
              </p>

              <dl className="mt-2 grid grid-cols-[minmax(0,max-content)_auto_1fr] items-baseline gap-x-2.5 gap-y-1.5 text-xs">
                {item.tooltipFields.map((field) => (
                  <div key={field.key} className="contents">
                    <dt className="truncate text-ink-muted">{field.label}</dt>
                    <span aria-hidden="true" className="text-ink-muted">-</span>
                    <dd className="min-w-0 break-words font-medium text-ink">{field.value}</dd>
                  </div>
                ))}
              </dl>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

/**
 * Shared table cell renderer: formats plain values cleanly and renders
 * configurable inline labels + per-item floating hover cards for relations.
 */
export default function RecordCellValue({ value, storage = "string", options = null }) {
  if (isEmptyValue(value)) return "—";

  if (storage === "reference" && Array.isArray(options) && options.length > 0) {
    const ids = Array.isArray(value) ? value : [value];
    const matched = ids
      .map((entry) => options.find((opt) => Number(opt.value) === Number(entry)) ?? null)
      .filter(Boolean);

    if (matched.length === 0) return "—";

    const hasAnyTooltip = matched.some(
      (item) => Array.isArray(item.tooltipFields) && item.tooltipFields.length > 0
    );

    if (hasAnyTooltip) {
      return (
        <span className="inline-flex flex-wrap items-center justify-center gap-x-1 gap-y-0.5">
          {matched.map((item, idx) => (
            <ReferenceItemWithTooltip
              key={`${item.value}-${idx}`}
              item={item}
              showSeparator={idx < matched.length - 1}
            />
          ))}
        </span>
      );
    }
  }

  return formatRecordValue(value, { storage, options });
}
