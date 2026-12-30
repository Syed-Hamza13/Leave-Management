import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import Badge from "../../components/ui/Badge.jsx";

/**
 * Reusable floating React Portal tooltip to prevent table/card boundary clipping.
 */
export function FloatingTooltip({ title, content, align = "right", children }) {
  const [coords, setCoords] = useState(null);

  function handleMouseEnter(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    setCoords({
      top: rect.top,
      bottom: rect.bottom,
      left: rect.left,
      right: window.innerWidth - rect.right,
    });
  }

  function handleMouseLeave() {
    setCoords(null);
  }

  useEffect(() => {
    if (!coords) return undefined;
    const handleScroll = () => setCoords(null);
    window.addEventListener("scroll", handleScroll, true);
    return () => window.removeEventListener("scroll", handleScroll, true);
  }, [coords]);

  const showBelow = coords && coords.top < 130;
  const alignLeft = align === "left";

  return (
    <div
      className="inline-flex items-center"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {children}

      {coords &&
        content &&
        createPortal(
          <div
            style={{
              position: "fixed",
              top: showBelow ? coords.bottom + 10 : coords.top - 10,
              ...(alignLeft
                ? { left: Math.max(16, coords.left) }
                : { right: Math.max(16, coords.right) }),
              transform: showBelow ? "none" : "translateY(-100%)",
              zIndex: 99999,
            }}
            className="pointer-events-none w-72 rounded-xl bg-slate-900/95 backdrop-blur-xs p-3 text-xs text-white shadow-2xl whitespace-pre-line text-center border border-slate-700/80 animate-in fade-in duration-150"
          >
            {title && (
              <div className="font-semibold text-amber-300 text-[11px] mb-1 flex items-center justify-center gap-1">
                <span>{title}</span>
              </div>
            )}
            <div className="text-slate-200 text-xs leading-relaxed font-normal">
              {content}
            </div>

            {showBelow ? (
              <div
                className={`absolute bottom-full ${alignLeft ? "left-6" : "right-8"} -mb-px border-4 border-transparent border-b-slate-900/95`}
              />
            ) : (
              <div
                className={`absolute top-full ${alignLeft ? "left-6" : "right-8"} -mt-px border-4 border-transparent border-t-slate-900/95`}
              />
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

function getLeaveStatusTone(status) {
  switch (status) {
    case "Approved":
      return "success";
    case "Pending Approval":
      return "warning";
    case "Rejected":
      return "danger";
    case "Cancelled":
      return "neutral";
    default:
      return "info";
  }
}

export function LeaveStatusBadge({ status, tooltipTitle = null, tooltipContent = null }) {
  if (status === "Pending Approval" && tooltipContent) {
    return (
      <FloatingTooltip
        title={tooltipTitle || "Approval Progress"}
        content={tooltipContent}
        align="left"
      >
        <span className="inline-flex cursor-help items-center gap-1">
          <Badge tone={getLeaveStatusTone(status)}>{status}</Badge>
        </span>
      </FloatingTooltip>
    );
  }
  return <Badge tone={getLeaveStatusTone(status)}>{status}</Badge>;
}
