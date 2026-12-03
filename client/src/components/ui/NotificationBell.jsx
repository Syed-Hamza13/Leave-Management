import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { DEFAULT_TIMEZONE, formatNotificationTimestamp } from "../../lib/timezones.js";
import { notifications as notificationsApi } from "../../services/resources.js";

export default function NotificationBell() {
  const navigate = useNavigate();
  const containerRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const res = await notificationsApi.list({ limit: 50 });
      const data = res?.data;
      if (data) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setUnreadCount(Number(data.unreadCount || 0));
        if (data.timezone) setTimezone(data.timezone);
      }
    } catch {
      // Fail silently on background poll so shell UI stays uninterrupted
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function fetchSilent() {
      try {
        const res = await notificationsApi.list({ limit: 50 });
        const data = res?.data;
        if (active && data) {
          setItems(Array.isArray(data.items) ? data.items : []);
          setUnreadCount(Number(data.unreadCount || 0));
          if (data.timezone) setTimezone(data.timezone);
        }
      } catch {
        // Fail silently on background poll
      }
    }

    fetchSilent();

    const intervalId = setInterval(fetchSilent, 30000);
    window.addEventListener("focus", fetchSilent);
    window.addEventListener("notifications:refresh", fetchSilent);

    return () => {
      active = false;
      clearInterval(intervalId);
      window.removeEventListener("focus", fetchSilent);
      window.removeEventListener("notifications:refresh", fetchSilent);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    function handleOutsideClick(e) {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    }
    function handleEsc(e) {
      if (e.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  function handleToggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      loadNotifications({ silent: items.length > 0 });
    }
  }

  async function markSingleAsRead(item) {
    if (item.isRead) return;
    setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
    setUnreadCount((prev) => Math.max(0, prev - 1));
    try {
      const res = await notificationsApi.markRead(item.id);
      if (typeof res?.data?.unreadCount === "number") {
        setUnreadCount(res.data.unreadCount);
      }
    } catch {
      // Keep optimistic UI update
    }
  }

  async function handleBodyClick(item) {
    const isNavigable = item.category !== "leave_cc" && Boolean(item.linkUrl);
    if (!isNavigable) return;

    await markSingleAsRead(item);
    setOpen(false);
    navigate(item.linkUrl);
  }

  async function handleMarkAllRead() {
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
    try {
      await notificationsApi.markAllRead();
    } catch {
      loadNotifications({ silent: true });
    }
  }

  const filteredItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return items;
    return items.filter((item) => {
      const titleMatch = (item.title || "").toLowerCase().includes(q);
      const msgMatch = (item.message || "").toLowerCase().includes(q);
      const ts = formatNotificationTimestamp(item.createdAt, timezone);
      const timeMatch =
        (ts.full || "").toLowerCase().includes(q) ||
        (ts.clock || "").toLowerCase().includes(q);
      return titleMatch || msgMatch || timeMatch;
    });
  }, [items, searchQuery, timezone]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        aria-expanded={open}
        className={`relative inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30 ${
          unreadCount > 0
            ? "border-brand/50 bg-brand-soft text-brand shadow-xs ring-2 ring-brand/15 hover:bg-indigo-100"
            : "border-line-strong bg-surface-sunken text-ink hover:border-brand/40 hover:bg-brand-soft/70 hover:text-brand"
        }`}
        title={unreadCount > 0 ? `${unreadCount} unread notification(s)` : "Notifications"}
      >
        <svg
          className={`h-5 w-5 ${unreadCount > 0 ? "animate-bell-swing" : ""}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white shadow-xs">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-[calc(100vw-2rem)] sm:w-[440px] md:w-[480px] max-w-[95vw] rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">Notifications</span>
              {unreadCount > 0 && (
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                  {unreadCount} new
                </span>
              )}
            </div>

            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-800 hover:underline"
              >
                Mark all read
              </button>
            )}
          </div>

          {/* Search Bar */}
          {items.length > 0 && (
            <div className="border-b border-slate-100 bg-white px-3.5 py-2">
              <div className="relative flex items-center">
                <svg
                  className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2}
                  aria-hidden="true"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M21 21l-4.35-4.35m0 0A7.5 7.5 0 104.5 4.5a7.5 7.5 0 0012.15 12.15z"
                  />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search notifications by name, type, or message..."
                  aria-label="Search notifications"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50/70 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear notification search"
                    className="absolute right-2 text-slate-400 hover:text-slate-600 text-xs px-1"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Notifications List */}
          <div className="max-h-[65vh] sm:max-h-[28rem] overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-slate-500">
                Loading notifications...
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-10 text-center space-y-1">
                <p className="text-xs font-medium text-slate-700">No notifications yet</p>
                <p className="text-[11px] text-slate-400">
                  Leave request updates and CC notifications will appear here.
                </p>
              </div>
            ) : filteredItems.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-1.5">
                <p className="text-xs font-medium text-slate-700">
                  No notifications matching &quot;{searchQuery}&quot;
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-800 hover:underline"
                >
                  Clear search
                </button>
              </div>
            ) : (
              filteredItems.map((item) => {
                const ts = formatNotificationTimestamp(item.createdAt, timezone);
                const isNavigable = item.category !== "leave_cc" && Boolean(item.linkUrl);
                return (
                  <div
                    key={item.id}
                    className={`w-full px-4 py-3 border-l-4 transition-colors flex items-start gap-3 ${
                      item.isRead
                        ? `border-l-transparent bg-white ${
                            isNavigable ? "hover:bg-slate-50" : ""
                          }`
                        : `border-l-indigo-600 bg-indigo-50 ${
                            isNavigable ? "hover:bg-indigo-100/75" : ""
                          }`
                    }`}
                  >
                    {/* Mark-as-Read Tick Box */}
                    <div className="pt-0.5 shrink-0">
                      <input
                        type="checkbox"
                        checked={Boolean(item.isRead)}
                        disabled={Boolean(item.isRead)}
                        onChange={() => markSingleAsRead(item)}
                        aria-label={
                          item.isRead ? "Notification read" : "Mark notification as read"
                        }
                        title={
                          item.isRead ? "Read" : "Tick to mark as read"
                        }
                        className={`h-4 w-4 rounded accent-indigo-600 transition-colors ${
                          item.isRead
                            ? "cursor-default border-slate-300 opacity-55"
                            : "cursor-pointer border-indigo-400 hover:border-indigo-600"
                        }`}
                      />
                    </div>

                    {/* Message Body */}
                    <div
                      role={isNavigable ? "button" : undefined}
                      tabIndex={isNavigable ? 0 : undefined}
                      onClick={isNavigable ? () => handleBodyClick(item) : undefined}
                      onKeyDown={
                        isNavigable
                          ? (e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                handleBodyClick(item);
                              }
                            }
                          : undefined
                      }
                      className={`min-w-0 flex-1 space-y-1 text-left ${
                        isNavigable ? "cursor-pointer" : "cursor-default"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs sm:text-[13px] leading-snug ${
                            item.isRead
                              ? "font-medium text-slate-500"
                              : "font-bold text-slate-950"
                          }`}
                        >
                          {item.title}
                        </p>
                        <span
                          className={`shrink-0 text-[10px] sm:text-[11px] whitespace-nowrap ${
                            item.isRead
                              ? "text-slate-400"
                              : "font-semibold text-indigo-700"
                          }`}
                          title={ts.full ? `${ts.full} (${timezone})` : ""}
                        >
                          {ts.relative}
                          {ts.clock ? ` • ${ts.clock}` : ""}
                        </span>
                      </div>

                      <p
                        className={`text-xs leading-relaxed whitespace-pre-line ${
                          item.isRead ? "text-slate-500" : "text-slate-800"
                        }`}
                      >
                        {item.message}
                      </p>

                      {isNavigable && (
                        <span
                          className={`inline-flex items-center gap-1 pt-0.5 text-[11px] font-semibold transition-colors ${
                            item.isRead
                              ? "text-slate-500 hover:text-indigo-600"
                              : "text-indigo-700"
                          }`}
                        >
                          Review &amp; Approve →
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
