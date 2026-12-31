import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { useAnimations, useDeviceReducesMotion } from "../../../app/animation-setting";
import { useAppearance } from "../../../app/appearance";
import { T, useCopy } from "../../../app/copy";
import { LayoutItem, LayoutRow } from "../../../app/live-edit/layout-row";
import { usePermissions } from "../../../app/permissions";
import { useShowPictures } from "../../../app/profile-pictures";
import { chooseSound, useSounds } from "../../../app/sound-setting";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText, Section } from "../../../components/shared";
import { RoundCheck } from "../../../components/ui/round-check";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { googleCalendarApi } from "../../../services/google-calendar";
import type { Appearance } from "../../../../shared/appearance";
import type { GoogleConnectResult } from "../../../../shared/google-calendar";
import { dateTimeLabel } from "../../inventory/inventory-labels";
import { SettingRow } from "../setting-row";

// Settings' General card: one row per switch, each kept as its LayoutItem so
// the Admin can arrange them. Every choice applies at once and follows the
// person to every device; one that can't be saved goes back, and its row says so.
export function GeneralCard() {
  const google = useGoogleCalendarStatus();
  return (
    <Section title={<T id="settings.general.title">General</T>}>
      <LayoutItem id="general.appearance" name="Appearance"><AppearanceRow /></LayoutItem>
      <LayoutItem id="general.sound-effects" name="Sound Effects"><SoundEffectsRow /></LayoutItem>
      <LayoutItem id="general.first-load-sound" name="First-Load Sound"><FirstLoadSoundRow /></LayoutItem>
      <LayoutItem id="general.message-sounds" name="Message Sounds"><MessageSoundsRow /></LayoutItem>
      <LayoutItem id="general.animations" name="Animations"><AnimationsRow /></LayoutItem>
      <LayoutItem id="general.profile-pictures" name="Show Profile Pictures"><ProfilePicturesRow /></LayoutItem>
      {/* Once Google sign-in is set up. */}
      {google.data?.configured && <LayoutItem id="general.google-calendar" name="Google Calendar"><GoogleCalendarRow /></LayoutItem>}
    </Section>
  );
}

// Runs a change and keeps why it failed.
function useSaving() {
  const [error, setError] = useState("");
  const save = async (change: () => Promise<unknown>) => {
    setError("");
    try {
      await change();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  return { error, save };
}

// Light, Dark, or Match My Device (to start). Paper stays light.
function AppearanceRow() {
  const [appearance, choose] = useAppearance();
  const { error, save } = useSaving();
  const label = useCopy("settings.appearance.title", "Appearance");
  const options: { value: Appearance; label: string }[] = [
    { value: "light", label: useCopy("settings.appearance.light", "Light") },
    { value: "dark", label: useCopy("settings.appearance.dark", "Dark") },
    { value: "system", label: useCopy("settings.appearance.system", "Match My Device") },
  ];
  return (
    <SettingRow name={<T id="settings.appearance.title">Appearance</T>}
      hint={<T id="settings.general.appearance-hint">{"How {crmName} looks for you on every device you sign in on; printouts, PDFs and client previews always stay light."}</T>}
      control={(ids) => <SegmentedControl label={label} describedBy={ids["aria-describedby"]} value={appearance} options={options}
        onChange={(next) => void save(() => choose(next))} />}>
      <ErrorText message={error} />
    </SettingRow>
  );
}

// Presses, saves, deletes, errors and page changes; off to start.
function SoundEffectsRow() {
  const { soundEffects } = useSounds();
  const { error, save } = useSaving();
  return (
    <SettingRow name={<T id="settings.general.sound-effects">Sound Effects</T>}
      hint={<T id="settings.general.sound-effects-hint">Play when you press a button, save, delete, change page or get an error.</T>}
      control={(ids) => <RoundCheck role="switch" {...ids} checked={soundEffects}
        onChange={(event) => { const on = event.target.checked; void save(() => chooseSound("soundEffects", on)); }} />}>
      <ErrorText message={error} />
    </SettingRow>
  );
}

// The first-load animation; on to start.
function FirstLoadSoundRow() {
  const { firstLoadSound } = useSounds();
  const { error, save } = useSaving();
  return (
    <SettingRow name={<T id="settings.general.first-load-sound">First-Load Sound</T>}
      hint={<T id="settings.general.first-load-sound-hint">{"Plays with the opening screen of {crmName}, or at your first click when your browser blocks sound until then."}</T>}
      control={(ids) => <RoundCheck role="switch" {...ids} checked={firstLoadSound}
        onChange={(event) => { const on = event.target.checked; void save(() => chooseSound("firstLoadSound", on)); }} />}>
      <ErrorText message={error} />
    </SettingRow>
  );
}

// A new message or notification; on to start.
function MessageSoundsRow() {
  const { messageSounds } = useSounds();
  const { error, save } = useSaving();
  return (
    <SettingRow name={<T id="settings.general.message-sounds">Message Sounds</T>}
      hint={<T id="settings.general.message-sounds-hint">Play when a new message or notification arrives.</T>}
      control={(ids) => <RoundCheck role="switch" {...ids} checked={messageSounds}
        onChange={(event) => { const on = event.target.checked; void save(() => chooseSound("messageSounds", on)); }} />}>
      <ErrorText message={error} />
    </SettingRow>
  );
}

// Page changes, the opening screen and every other motion; on to start. The
// device asking for reduced motion wins over the switch.
function AnimationsRow() {
  const [on, choose] = useAnimations();
  const deviceReduces = useDeviceReducesMotion();
  const { error, save } = useSaving();
  return (
    <SettingRow name={<T id="settings.animations.title">Animations</T>}
      hint={<T id="settings.general.animations-hint">Page changes, the opening screen and other motion; off shows everything at once.</T>}
      control={(ids) => <RoundCheck role="switch" {...ids} checked={on}
        onChange={(event) => { const next = event.target.checked; void save(() => choose(next)); }} />}>
      {deviceReduces && <p role="note"><T id="settings.animations.device">Your device is set to reduce motion.</T></p>}
      <ErrorText message={error} />
    </SettingRow>
  );
}

// Everyone's profile pictures, the person's own too; on to start.
function ProfilePicturesRow() {
  const [show, choose] = useShowPictures();
  const { error, save } = useSaving();
  return (
    <SettingRow name={<T id="settings.general.profile-pictures">Show Profile Pictures</T>}
      hint={<T id="settings.general.profile-pictures-hint">Off shows everyone's initials instead of their picture.</T>}
      control={(ids) => <RoundCheck role="switch" {...ids} checked={show}
        onChange={(event) => { const next = event.target.checked; void save(() => choose(next)); }} />}>
      <ErrorText message={error} />
    </SettingRow>
  );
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

// Connect, reconnect and disconnect the person's own Google Calendar. Showing
// or hiding the "My Google Calendar" layer stays on the calendar.
function GoogleCalendarRow() {
  const status = useGoogleCalendarStatus();
  const [params, setParams] = useSearchParams();
  // The OAuth callback's result shows once: it leaves the address so a reload
  // or Back doesn't show it again. The status is read again with it, since
  // the page may not have loaded afresh on the way back.
  const [result, setResult] = useState<GoogleConnectResult | null>(null);
  const [busy, setBusy] = useState(false);
  const reloadStatus = status.reload;
  useEffect(() => {
    if (!params.has("google")) return;
    setResult(params.get("google") as GoogleConnectResult);
    setBusy(false);
    reloadStatus();
    const next = new URLSearchParams(params);
    next.delete("google");
    setParams(next, { replace: true });
  }, [params, setParams, reloadStatus]);
  const { error, save } = useSaving();
  const data = status.data;
  if (!data?.configured) return null;
  // The page leaves for Google, so the button stays off until the way back.
  const connect = () => save(async () => {
    setBusy(true);
    try {
      window.location.assign((await googleCalendarApi.connect()).url);
    } catch (cause) {
      setBusy(false);
      throw cause;
    }
  });
  const disconnect = () => save(async () => {
    setBusy(true);
    try {
      status.replace(await googleCalendarApi.disconnect());
    } finally {
      setBusy(false);
    }
  });
  return (
    <SettingRow name={<T id="settings.google-calendar.title">Google Calendar</T>}
      hint={<T id="settings.general.google-calendar-hint">{"See your own Google events on the {crmName} calendar and copy your {crmName} events to Google."}</T>}
      control={(ids) => <LayoutRow rowKey="my-settings.google-calendar.actions">
        {!data.connected && <Button variant="outline" disabled={busy} aria-describedby={ids["aria-describedby"]} onClick={() => void connect()}>
          <T id="settings.google-calendar.connect">Connect</T>
        </Button>}
        {data.connected && data.needsReconnect && <Button variant="outline" disabled={busy} aria-describedby={ids["aria-describedby"]} onClick={() => void connect()}>
          <T id="settings.google-calendar.reconnect">Reconnect</T>
        </Button>}
        {data.connected && <Button variant="ghost" disabled={busy} aria-describedby={ids["aria-describedby"]} onClick={() => void disconnect()}>
          <T id="settings.google-calendar.disconnect">Disconnect</T>
        </Button>}
      </LayoutRow>}>
      <p data-google-calendar-state={!data.connected ? "not-connected" : data.needsReconnect ? "needs-reconnect" : "connected"}>
        {!data.connected && <T id="settings.google-calendar.not-connected">Not connected.</T>}
        {data.connected && data.needsReconnect && <T id="settings.google-calendar.needs-reconnect">{"Google stopped accepting {crmName}'s access. Reconnect to keep your calendars in step."}</T>}
        {data.connected && !data.needsReconnect && <T id="settings.google-calendar.connected">{'Connected. Your {crmName} events are copied to the "{crmName} events" calendar in Google.'}</T>}
        {data.connected && data.lastSyncedAt && <> <T id="settings.google-calendar.last-synced">Last copied</T> {dateTimeLabel(data.lastSyncedAt)}.</>}
      </p>
      {result && connectResults[result] && <p role={result === "connected" ? "status" : "alert"} className={result === "connected" ? undefined : "error-message"}>{connectResults[result]}</p>}
      <ErrorText message={error} />
    </SettingRow>
  );
}
