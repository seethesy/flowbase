import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import type {
  Notification,
  NotificationInbox,
  NotificationPreference,
} from "../../../shared/notifications";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, DetailDrawer, LoadingSkeleton, Section, ErrorText, UnsavedLeaveGuard } from "../../components/shared";
import { notificationsApi } from "../../services/notifications";
import { dateTimeLabel } from "../inventory/inventory-labels";
import "./notifications.css";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";
import { LayoutRow } from "../../app/live-edit/layout-row";

// Notification center and email preferences. The bell shows the unread
// count; opening a notification marks it read and goes to its record.

const INBOX_KEY = ["notifications", "inbox"];
// Notifications are created by the cron, which sends no "changed" ping, so the
// bell also checks on its own while the page is visible.
const POLL_MS = 60_000;
// The two channels as the settings list names them.
const channelNames = { email: "Email", sms: "SMS" } as const;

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
    queryClient.setQueryData(INBOX_KEY, value);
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
        aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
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
                  <T id="notifications.notification-bell.mark-all-as-read">Mark all as read</T>
                </Button>
              )}
              {/* dates and times are hidden until asked for; email
                  preferences moved to Company settings › Email settings. */}
              {/* no toggle when there is nothing to show. */}
              {inbox.data.notifications.length > 0 && <Button variant="ghost" aria-pressed={showTimes} onClick={() => setShowTimes((shown) => !shown)}>
                {showTimes
                  ? <T id="notifications.notification-bell.hide-date-time">Hide date & time</T>
                  : <T id="notifications.notification-bell.view-date-time">View date & time</T>}
              </Button>}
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

// Email on or off per notification type, on the profile page. In-app
// notifications are always on.
export function NotificationSettings() {
  return (
    <PageGrid pageKey="notifications.settings">
    <Block id="preferences" name="Notification preferences" h={18}>
      <EmailSettings title={<T id="notifications.settings.title">Notifications</T>} />
    </Block>
    </PageGrid>
  );
}

// The same preferences as a folding card of their own: Settings' Email
// settings card, which replaced the bell's Email settings button.
// `guard` (Settings): leaving with unsaved choices asks first.
export function EmailSettings({ title, collapsible = false, guard = false }: { title: ReactNode; collapsible?: boolean; guard?: boolean }) {
  const preferences = useResource(["notifications", "preferences"], () =>
    notificationsApi.preferences(),
  );
  const [draft, setDraft] = useState<Record<string, { email: boolean; sms: boolean }>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (preferences.data)
      setDraft(
        Object.fromEntries(preferences.data.map((p) => [p.type, { email: p.email, sms: p.sms }])),
      );
  }, [preferences.data]);
  if (preferences.error) return <ErrorText message={preferences.error} />;
  if (!preferences.data) return <LoadingSkeleton />;
  const dirty = preferences.data.some((p) => draft[p.type] && (draft[p.type].email !== p.email || draft[p.type].sms !== p.sms));
  const save = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      preferences.replace(await notificationsApi.setPreferences({
        email: Object.fromEntries(Object.entries(draft).map(([type, value]) => [type, value.email])),
        sms: Object.fromEntries(Object.entries(draft).map(([type, value]) => [type, value.sms])),
      }));
      setNotice("Notification settings saved.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Section title={title} collapsible={collapsible}>
        <form
          className="notification-settings"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {guard && dirty && <UnsavedLeaveGuard dirty />}
          <LayoutRow rowKey="email-settings.hint"><p className="notification-hint">
            <T id="notifications.settings.hint">Notifications always appear in the app. Choose Email and SMS for each update.</T>
          </p></LayoutRow>
          <ErrorText message={error} />
          {notice && <p role="status">{notice}</p>}
          <ul>
            {preferences.data.map((preference: NotificationPreference) => (
              <li key={preference.type}>
                  <span className="notification-settings__text">
                    <strong>
                      {preference.label}
                      {preference.urgent && (
                        <span className="notification-urgent"><T id="notifications.notification-settings.urgent">Urgent</T></span>
                      )}
                    </strong>
                    <small>{preference.description}</small>
                  </span>
                <span className="notification-settings__channels">
                  {/* check boxes (both can be on), labelled Email and SMS. */}
                  {(["email", "sms"] as const).map((channel) => <label key={channel}>
                    <RoundCheck aria-label={`${preference.label} ${channelNames[channel]}`}
                      checked={draft[preference.type]?.[channel] ?? preference[channel]}
                      onChange={(event) => setDraft((current) => ({ ...current,
                        [preference.type]: { ...(current[preference.type] ?? { email: preference.email, sms: preference.sms }), [channel]: event.target.checked },
                      }))} />
                    <T id={`notifications.settings.${channel}`}>{channelNames[channel]}</T>
                  </label>)}
                </span>
              </li>
            ))}
          </ul>
          <div className="form-actions">
            <LayoutRow rowKey="email-settings.actions"><Button shortcut="save" type="submit" disabled={saving}>
              {saving ? <T id="notifications.settings.saving">Saving…</T> : <T id="notifications.settings.save">Save notification settings</T>}
            </Button></LayoutRow>
          </div>
        </form>
    </Section>
  );
}
