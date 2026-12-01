import { useState, useEffect, useRef, useCallback } from "react";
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

  const loadNotifications = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const res = await notificationsApi.list({ limit: 25 });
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
        const res = await notificationsApi.list({ limit: 25 });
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

  async function handleItemClick(item) {
    if (!item.isRead) {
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
    setOpen(false);
    if (item.linkUrl) {
      navigate(item.linkUrl);
    }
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

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-label="Notifications"
        aria-expanded={open}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-ink-soft transition-colors hover:bg-surface-sunken hover:text-ink focus:outline-none focus:ring-2 focus:ring-brand/30"
        title="Notifications"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={1.75}
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>

        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] h-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-none text-white shadow-xs">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-80 sm:w-96 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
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

          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                Loading notifications...
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center space-y-1">
                <p className="text-xs font-medium text-slate-700">No notifications yet</p>
                <p className="text-[11px] text-slate-400">
                  Leave request updates and CC notifications will appear here.
                </p>
              </div>
            ) : (
              items.map((item) => {
                const ts = formatNotificationTimestamp(item.createdAt, timezone);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleItemClick(item)}
                    className={`w-full text-left px-4 py-3 transition-colors hover:bg-slate-50 flex items-start gap-2.5 ${
                      item.isRead ? "bg-white" : "bg-indigo-50/40"
                    }`}
                  >
                    <span
                      className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                        item.isRead ? "bg-slate-300" : "bg-indigo-600"
                      }`}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p
                          className={`text-xs leading-snug ${
                            item.isRead
                              ? "font-medium text-slate-700"
                              : "font-semibold text-slate-900"
                          }`}
                        >
                          {item.title}
                        </p>
                        <span
                          className="shrink-0 text-[10px] text-slate-400 whitespace-nowrap"
                          title={ts.full ? `${ts.full} (${timezone})` : ""}
                        >
                          {ts.relative}
                          {ts.clock ? ` • ${ts.clock}` : ""}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                        {item.message}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
