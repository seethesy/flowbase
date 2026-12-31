import { useState } from "react";
import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import type {
  Notification,
  NotificationInbox,
} from "../../../shared/notifications";
import { myNotificationsLink } from "../../../shared/settings-tabs";
import { queryClient } from "../../app/queryClient";
import { showSaved } from "../../app/saved-value";
import { Button, DetailDrawer, LoadingSkeleton, ErrorText } from "../../components/shared";
import { notificationsApi } from "../../services/notifications";
import { dateTimeLabel } from "../inventory/inventory-labels";
import "./notifications.css";
import { T } from "../../app/copy";

// The notification center. The bell shows the unread count; opening a
// notification marks it read and goes to its record. Notification Settings goes
// to the person's email and text choices (notification-settings.tsx).

const INBOX_KEY = ["notifications", "inbox"];
// Notifications are created by the cron, which sends no "changed" ping, so the
// bell also checks on its own while the page is visible.
const POLL_MS = 60_000;

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  // Hidden again each time the bell opens.
  const [showTimes, setShowTimes] = useState(false);
  const [error, setError] = useState("");
  const navigate = useNavigate();
  const inbox = useQuery(
    {
      queryKey: INBOX_KEY,
      queryFn: () => notificationsApi.inbox(),
      refetchInterval: POLL_MS,
      retry: false,
    },
    queryClient,
  );
  const show = (value: NotificationInbox) =>
    showSaved(INBOX_KEY, value);
  const unread = inbox.data?.unreadCount ?? 0;
  const openNotification = async (notification: Notification) => {
    setError("");
    try {
      if (!notification.readAt) {
        await notificationsApi.markRead(notification.id);
        void inbox.refetch();
      }
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (notification.link) {
      setOpen(false);
      navigate(notification.link);
    }
  };
  const readAll = async () => {
    setError("");
    try {
      show(await notificationsApi.markAllRead());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={unread ? `Notifications, ${unread} Unread` : "Notifications"}
        className="notification-button"
        onClick={() => {
          setOpen(true);
          setShowTimes(false);
          void inbox.refetch();
        }}
      >
        <Bell size={19} />
        {unread > 0 && (
          <span className="notification-count" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </Button>
      <DetailDrawer
        open={open}
        onClose={() => setOpen(false)}
        title={<T id="notifications.notification-bell.notifications">Notifications</T>}
        description={
          unread ? <T id="notifications.notification-bell.unread" values={{ unread }}>{"{unread} unread"}</T> : <T id="notifications.notification-bell.things-that-need-your-attention">Things that need your attention.</T>
        }
      >
        <ErrorText message={error} />
        {inbox.error && !inbox.data ? (
          <ErrorText message={<T id="notifications.notification-bell.notifications-couldn-t-load" values={{ message: inbox.error.message }}>{"Notifications couldn't load. {message}"}</T>} />
        ) : !inbox.data ? (
          <LoadingSkeleton />
        ) : (
          <>
            <div className="notification-actions">
              {unread > 0 && (
                <Button variant="outline" onClick={() => void readAll()}>
                  <T id="notifications.notification-bell.mark-all-as-read">Mark All As Read</T>
                </Button>
              )}
              {/* Dates and times are hidden until asked for; no toggle when
                  there is nothing to show. */}
              {inbox.data.notifications.length > 0 && <Button variant="ghost" aria-pressed={showTimes} onClick={() => setShowTimes((shown) => !shown)}>
                {showTimes
                  ? <T id="notifications.notification-bell.hide-date-time">Hide Date & Time</T>
                  : <T id="notifications.notification-bell.view-date-time">View Date & Time</T>}
              </Button>}
              <Button asChild variant="ghost">
                <Link to={myNotificationsLink} onClick={() => setOpen(false)}>
                  <T id="notifications.notification-bell.settings">Notification Settings</T>
                </Link>
              </Button>
            </div>
            {inbox.data.notifications.length ? (
              <ul className="notification-list">
                {inbox.data.notifications.map((notification) => (
                  <li key={notification.id}>
                    <button
                      type="button"
                      className={`notification-item${notification.readAt ? "" : " unread"}`}
                      onClick={() => void openNotification(notification)}
                    >
                      {!notification.readAt && (
                        <span className="notification-unread-dot">
                          <span className="sr-only"><T id="notifications.notification-bell.unread-2">{"Unread: "}</T></span>
                        </span>
                      )}
                      <span>
                        <strong>{notification.title}</strong>
                        {notification.body && <span>{notification.body}</span>}
                        {showTimes && <small>{dateTimeLabel(notification.createdAt)}</small>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="notification-empty"><T id="notifications.notification-bell.you-re-all-caught-up">{"You're all caught up."}</T></p>
            )}
          </>
        )}
      </DetailDrawer>
    </>
  );
}
