import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Button, ErrorText, Section } from "../../../components/shared";
import { T, useCopy } from "../../../app/copy";
import { useAppearance } from "../../../app/appearance";
import { chooseSound, useSounds } from "../../../app/sound-setting";
import { useAnimations, useDeviceReducesMotion } from "../../../app/animation-setting";
import { RoundCheck } from "../../../components/ui/round-check";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import type { Appearance } from "../../../../shared/appearance";
import type { SoundSwitch } from "../../../../shared/sounds";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { googleCalendarApi } from "../../../services/google-calendar";
import type { GoogleConnectResult } from "../../../../shared/google-calendar";
import { EmailSettings } from "../../home/notifications";
import { dateTimeLabel } from "../../inventory/inventory-labels";
import { CalendarFeedCard } from "./calendar-feed";
import { KeyboardShortcutsCard } from "./keyboard-shortcuts";

// Settings: each person's own settings, the Admin's included.
// Whoever sees the calendar also gets a Calendar feed card (calendar-feed.tsx).
// Its page layout is the former "My notifications" page's (settings.notifications),
// so a layout saved there still applies.
export function MySettingsPage() {
  const google = useGoogleCalendarStatus();
  const { can } = usePermissions();
  return <PageGrid pageKey="settings.notifications">
    <Block id="email-settings" name="My Notifications" h={14}>
      <EmailSettings guard collapsible title={<T id="settings.settings-page.email-settings">My Notifications</T>} />
    </Block>
    {google.data?.configured && <Block id="google-calendar" name="Google Calendar" h={6}><GoogleCalendarCard /></Block>}
    {can("events.read") && <Block id="calendar-feed" name="Calendar Feed" h={7}><CalendarFeedCard /></Block>}
    <Block id="appearance" name="Appearance" h={5}><AppearanceCard /></Block>
    <Block id="sounds" name="Sounds" h={6}><SoundsCard /></Block>
    <Block id="animations" name="Animations" h={4}><AnimationsCard /></Block>
    <Block id="keyboard-shortcuts" name="Keyboard Shortcuts" h={18}><KeyboardShortcutsCard /></Block>
  </PageGrid>;
}

// Only people who see the calendar may connect Google Calendar.
function useGoogleCalendarStatus() {
  const { can } = usePermissions();
  return useResource(["google-calendar"], googleCalendarApi.status, { enabled: can("events.read") });
}

// What Google's OAuth callback reports when it sends the browser back here.
const connectResults: Record<GoogleConnectResult, ReactNode> = {
  connected: <T id="settings.google-calendar.result-connected">{'Google Calendar connected. Your {crmName} events are being copied to the "{crmName} events" calendar in Google.'}</T>,
  cancelled: <T id="settings.google-calendar.result-cancelled">Google Calendar wasn't connected.</T>,
  failed: <T id="settings.google-calendar.result-failed">Google Calendar couldn't be connected. Try again.</T>,
};

// Connect, reconnect and disconnect the person's own Google Calendar. Hidden
// (with its block) until Google sign-in is set up for Flowbase. Showing or
// hiding the "My Google Calendar" layer stays on the calendar.
function GoogleCalendarCard() {
  const status = useGoogleCalendarStatus();
  const [params, setParams] = useSearchParams();
  // The OAuth callback's result shows once: it leaves the address so a reload
  // or Back doesn't show it again. The status is read again with it, since
  // the page may not have loaded afresh on the way back.
  const [result, setResult] = useState<GoogleConnectResult | null>(null);
  const reloadStatus = status.reload;
  useEffect(() => {
    if (!params.has("google")) return;
    setResult(params.get("google") as GoogleConnectResult);
    reloadStatus();
    const next = new URLSearchParams(params);
    next.delete("google");
    setParams(next, { replace: true });
  }, [params, setParams, reloadStatus]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = status.data;
  if (!data?.configured) return null;
  const connect = async () => {
    setBusy(true);
    setError("");
    try {
      window.location.assign((await googleCalendarApi.connect()).url);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };
  const disconnect = async () => {
    setBusy(true);
    setError("");
    try {
      status.replace(await googleCalendarApi.disconnect());
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title={<T id="settings.google-calendar.title">Google Calendar</T>} collapsible>
      {result && connectResults[result] && <p role={result === "connected" ? "status" : "alert"} className={result === "connected" ? "settings-hint" : "error-message"}>{connectResults[result]}</p>}
      <p className="settings-hint" data-google-calendar-state={!data.connected ? "not-connected" : data.needsReconnect ? "needs-reconnect" : "connected"}>
        {!data.connected && <T id="settings.google-calendar.not-connected">{"Not connected. Connect to see your own Google events on the {crmName} calendar and copy your {crmName} events to Google."}</T>}
        {data.connected && data.needsReconnect && <T id="settings.google-calendar.needs-reconnect">{"Google stopped accepting {crmName}'s access. Reconnect to keep your calendars in step."}</T>}
        {data.connected && !data.needsReconnect && <T id="settings.google-calendar.connected">{'Connected. Your {crmName} events are copied to the "{crmName} events" calendar in Google.'}</T>}
        {data.connected && data.lastSyncedAt && <> <T id="settings.google-calendar.last-synced">Last copied</T> {dateTimeLabel(data.lastSyncedAt)}.</>}
      </p>
      <ErrorText message={error} />
      <div className="form-actions">
        <LayoutRow rowKey="my-settings.google-calendar.actions">
          {!data.connected && <Button variant="outline" disabled={busy} onClick={() => void connect()}>
            <T id="settings.google-calendar.connect">Connect Google Calendar</T>
          </Button>}
          {data.connected && data.needsReconnect && <Button variant="outline" disabled={busy} onClick={() => void connect()}>
            <T id="settings.google-calendar.reconnect">Reconnect Google Calendar</T>
          </Button>}
          {data.connected && <Button variant="ghost" disabled={busy} onClick={() => void disconnect()}>
            <T id="settings.google-calendar.disconnect">Disconnect</T>
          </Button>}
        </LayoutRow>
      </div>
    </Section>
  );
}

// Appearance: Light, Dark, or Match my device (where everyone starts). It
// switches at once, is remembered in this browser and saved on the person's
// user, so it follows them to every device. Paper stays light.
function AppearanceCard() {
  const [appearance, choose] = useAppearance();
  const [error, setError] = useState("");
  const options: { value: Appearance; label: string }[] = [
    { value: "light", label: useCopy("settings.appearance.light", "Light") },
    { value: "dark", label: useCopy("settings.appearance.dark", "Dark") },
    { value: "system", label: useCopy("settings.appearance.system", "Match My Device") },
  ];
  const label = useCopy("settings.appearance.title", "Appearance");
  const pick = async (next: Appearance) => {
    setError("");
    try {
      await choose(next);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <Section title={<T id="settings.appearance.title">Appearance</T>} collapsible>
      <p className="settings-hint"><T id="settings.appearance.hint">{"How {crmName} looks for you, on every device you sign in on. Match My Device follows your device's light or dark setting. Printouts, PDFs and client previews always stay light."}</T></p>
      <SegmentedControl label={label} value={appearance} options={options} onChange={(next) => void pick(next)} />
      <ErrorText message={error} />
    </Section>
  );
}

// Sounds: Sound effects (presses, saves, deletes, errors, page changes and the
// first load; off by default) and Message sounds (on by default). Like
// Appearance each switches at once, is remembered in this browser and saved on
// the person's user. The profile menu has the same two switches.
function SoundsCard() {
  const sounds = useSounds();
  const [error, setError] = useState("");
  const toggle = async (which: SoundSwitch, on: boolean) => {
    setError("");
    try {
      await chooseSound(which, on);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <Section title={<T id="settings.sounds.title">Sounds</T>} collapsible>
      <p className="settings-hint"><T id="settings.sounds.hint">Sound effects play when you press a button, save, delete, change page, get an error or open the app. Message sounds play when a new message or notification arrives. Both follow your device's volume.</T></p>
      <div className="settings-sounds">
        <label>
          <RoundCheck role="switch" checked={sounds.soundEffects} onChange={(event) => void toggle("soundEffects", event.target.checked)} />
          <span><T id="settings.sounds.effects">Sound Effects</T></span>
        </label>
        <label>
          <RoundCheck role="switch" checked={sounds.messageSounds} onChange={(event) => void toggle("messageSounds", event.target.checked)} />
          <span><T id="settings.sounds.messages">Message Sounds</T></span>
        </label>
      </div>
      <ErrorText message={error} />
    </Section>
  );
}

// Animations: page changes, the opening screen and every other motion; on by
// default. It switches at once, is remembered in this browser and saved on the
// person's user. Off is the same as the device asking for reduced motion,
// which wins over the switch either way.
function AnimationsCard() {
  const [on, choose] = useAnimations();
  const deviceReduces = useDeviceReducesMotion();
  const [error, setError] = useState("");
  const toggle = async (next: boolean) => {
    setError("");
    try {
      await choose(next);
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return (
    <Section title={<T id="settings.animations.title">Animations</T>} collapsible>
      <p className="settings-hint"><T id="settings.animations.hint">Page changes, the opening screen and other motion. Turn this off to show everything at once.</T></p>
      <label className="settings-switch">
        <RoundCheck role="switch" checked={on} onChange={(event) => void toggle(event.target.checked)} />
        <span><T id="settings.animations.switch">Show Animations</T></span>
      </label>
      {deviceReduces && <p className="settings-hint" role="note"><T id="settings.animations.device">Your device is set to reduce motion.</T></p>}
      <ErrorText message={error} />
    </Section>
  );
}
