import { useId, useState, type ReactNode } from "react";
import {
  notificationSections,
  type NotificationPreference,
  type NotificationPreferences,
  type NotificationSection,
  type NotificationType,
} from "../../../shared/notifications";
import { T } from "../../app/copy";
import { LayoutRow } from "../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { optimistic } from "../../app/optimistic";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton, Section } from "../../components/shared";
import { showToast } from "../../components/shared/toast";
import { RoundCheck } from "../../components/ui/round-check";
import { notificationsApi } from "../../services/notifications";
import "./notification-settings.css";

// Each person's email and text choices, one box per notification their role is
// told about, grouped by what it is about. In-app notifications are always on.

const PREFERENCES_KEY = ["notifications", "preferences"];
const channels = ["email", "sms"] as const;
type Channel = (typeof channels)[number];
// The two columns as a box's name says them.
const channelNames: Record<Channel, string> = { email: "Email", sms: "Text" };

const sectionTitles: Record<NotificationSection, ReactNode> = {
  tasks: <T id="notifications.settings.section.tasks">Tasks</T>,
  schedule: <T id="notifications.settings.section.schedule">My Schedule</T>,
  sales: <T id="notifications.settings.section.sales">Sales</T>,
  operations: <T id="notifications.settings.section.operations">Operations</T>,
  messages: <T id="notifications.settings.section.messages">Messages</T>,
  developer: <T id="notifications.settings.section.developer">Developer</T>,
};
const textsOffReasons: Record<NonNullable<NotificationPreferences["textsOff"]>, ReactNode> = {
  no_mobile: <T id="notifications.settings.no-mobile">Add a mobile number to your profile to get texts.</T>,
  company: <T id="notifications.settings.company-texts-off">Texts are turned off for the company.</T>,
};

// The Profile tab's card.
export function NotificationSettings() {
  return (
    <PageGrid pageKey="notifications.settings">
      <Block id="preferences" name="Notification Preferences" h={18}>
        <EmailSettings title={<T id="notifications.settings.title">Notifications</T>} />
      </Block>
    </PageGrid>
  );
}

// The same choices as a folding card on Settings. Every press saves at once; one
// that can't be saved goes back, and the card says so where it was pressed.
export function EmailSettings({ title, collapsible = false }: { title: ReactNode; collapsible?: boolean }) {
  const preferences = useResource(PREFERENCES_KEY, () => notificationsApi.preferences());
  const [failure, setFailure] = useState<{ at: NotificationType | "all"; message: string } | null>(null);
  const reasonId = useId();
  if (preferences.error) return <ErrorText message={preferences.error} />;
  if (!preferences.data) return <LoadingSkeleton />;
  const { textsOff, preferences: list } = preferences.data;

  const save = async (channel: Channel, on: boolean, changed: NotificationPreference[], at: NotificationType | "all") => {
    const types = new Set(changed.map((preference) => preference.type));
    setFailure(null);
    try {
      await optimistic({
        queries: { queryKey: PREFERENCES_KEY, exact: true },
        // One save after another, so the last press on a box is the one kept.
        queue: "notification-preferences",
        apply: (data) => {
          const shown = data as NotificationPreferences;
          return { ...shown, preferences: shown.preferences.map((preference) => types.has(preference.type) ? { ...preference, [channel]: on } : preference) };
        },
        save: () => notificationsApi.setPreferences({ [channel]: Object.fromEntries([...types].map((type) => [type, on])) }),
        commit: (_shown, saved) => saved,
      });
      showToast({ check: true, lead: <T id="notifications.settings.saved">Saved</T>, text: at === "all" ? undefined : changed[0].label });
    } catch (error) {
      setFailure({ at, message: (error as Error).message });
    }
  };
  const problem = (at: NotificationType | "all") => failure?.at === at &&
    <ErrorText message={<T id="notifications.settings.not-saved" values={{ message: failure.message }}>{"Not saved. {message}"}</T>} />;

  return (
    <Section title={title} collapsible={collapsible}>
      <div className="notification-settings">
        <LayoutRow rowKey="email-settings.hint"><p className="notification-hint">
          <T id="notifications.settings.hint">Every notification shows in the app. Choose which ones also reach you by email or text.</T>
        </p></LayoutRow>
        <div className="notification-settings__all">
          <LayoutRow rowKey="email-settings.all">
            <Button type="button" variant="outline" onClick={() => void save("email", true, list, "all")}>
              <T id="notifications.settings.select-all-email">Select All Email</T>
            </Button>
            <Button type="button" variant="outline" onClick={() => void save("email", false, list, "all")}>
              <T id="notifications.settings.unselect-all-email">Unselect All Email</T>
            </Button>
            <Button type="button" variant="outline" disabled={!!textsOff} onClick={() => void save("sms", true, list, "all")}>
              <T id="notifications.settings.select-all-text">Select All Text</T>
            </Button>
            <Button type="button" variant="outline" disabled={!!textsOff} onClick={() => void save("sms", false, list, "all")}>
              <T id="notifications.settings.unselect-all-text">Unselect All Text</T>
            </Button>
          </LayoutRow>
        </div>
        {textsOff && <p id={reasonId} className="notification-hint">{textsOffReasons[textsOff]}</p>}
        {problem("all")}
        <div className="notification-settings__sections">
          {notificationSections.map((section) => {
            const rows = list.filter((preference) => preference.section === section);
            return rows.length > 0 && (
              <PreferenceSection key={section} title={sectionTitles[section]}>
                {rows.map((preference) => (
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
                    {channels.map((channel) => (
                      <label key={channel}>
                        <RoundCheck aria-label={`${preference.label} ${channelNames[channel]}`}
                          aria-describedby={channel === "sms" && textsOff ? reasonId : undefined}
                          disabled={channel === "sms" && !!textsOff}
                          checked={preference[channel]}
                          onChange={(event) => void save(channel, event.target.checked, [preference], preference.type)} />
                      </label>
                    ))}
                    {problem(preference.type)}
                  </li>
                ))}
              </PreferenceSection>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

function PreferenceSection({ title, children }: { title: ReactNode; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <div className="notification-settings__heading">
        <h3 id={titleId}>{title}</h3>
        <span><T id="notifications.settings.email">Email</T></span>
        <span><T id="notifications.settings.text">Text</T></span>
      </div>
      <ul aria-labelledby={titleId}>{children}</ul>
    </section>
  );
}
