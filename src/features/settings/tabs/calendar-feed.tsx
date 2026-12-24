import { useState, type ReactNode } from "react";
import { Copy } from "lucide-react";
import { T } from "../../../app/copy";
import { LayoutRow } from "../../../app/live-edit/layout-row";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText, Section, confirmDialog } from "../../../components/shared";
import { calendarApi } from "../../../services/core";
import type { CalendarFeed } from "../../../../shared/calendar";

// Company settings › Calendar feed: a private address that Google
// Calendar or another calendar app subscribes to, showing the person's
// Flowbase events and shifts read-only. Making a new address or turning it
// off stops the old one at once.
export function CalendarFeedCard() {
  const feed = useResource(["calendar-feed"], calendarApi.feed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<ReactNode>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const address = feed.data?.path ? `${window.location.origin}${feed.data.path}` : "";
  const change = async (send: () => Promise<CalendarFeed>, done: ReactNode) => {
    setBusy(true);
    setError("");
    setNotice(null);
    setCopyFailed(false);
    try {
      feed.replace(await send());
      setNotice(done);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const make = async () => {
    if (address) {
      const sure = await confirmDialog({
        title: <T id="settings.calendar-feed.replace-title">Make a new address?</T>,
        body: <T id="settings.calendar-feed.replace-body">Calendars subscribed to the current address stop updating. Subscribe again with the new one.</T>,
        confirmLabel: <T id="settings.calendar-feed.replace-confirm">Make a new address</T>,
      });
      if (!sure) return;
    }
    await change(calendarApi.newFeed, <T id="settings.calendar-feed.made">Your new address is ready. Copy it into your calendar app.</T>);
  };
  const stop = async () => {
    const sure = await confirmDialog({
      title: <T id="settings.calendar-feed.stop-title">Turn off your calendar feed?</T>,
      body: <T id="settings.calendar-feed.stop-body">Calendars subscribed to it stop updating, and the address stops working.</T>,
      confirmLabel: <T id="settings.calendar-feed.stop-confirm">Turn off</T>,
      tone: "danger",
    });
    if (sure) await change(calendarApi.stopFeed, <T id="settings.calendar-feed.stopped">Your calendar feed is off.</T>);
  };
  const copy = async () => {
    setNotice(null);
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(address);
      setNotice(<T id="settings.calendar-feed.copied">Address copied.</T>);
    } catch {
      setCopyFailed(true);
    }
  };
  return (
    <Section title={<T id="settings.calendar-feed.title">Calendar feed</T>} collapsible>
      <p className="settings-hint">
        <T id="settings.calendar-feed.intro">{"See your {crmName} events and shifts in Google Calendar or another calendar app, read-only. Anyone with the address can see them, so keep it private."}</T>
      </p>
      <p className="settings-hint" data-testid="calendar-feed-refresh">
        <T id="settings.calendar-feed.refresh">{"Google Calendar refreshes subscribed calendars on its own schedule, often hours apart, so today's changes may not show there yet. {crmName} always has the latest."}</T>
      </p>
      {address && (
        <>
          <div className="settings-inline">
            <input aria-label="Calendar feed address" readOnly value={address} onFocus={(event) => event.currentTarget.select()} />
            <Button variant="outline" type="button" onClick={() => void copy()}>
              <Copy size={14} aria-hidden /><T id="settings.calendar-feed.copy">Copy address</T>
            </Button>
          </div>
          <p className="settings-hint">
            <T id="settings.calendar-feed.how-to">In Google Calendar, choose Other calendars, then +, then From URL, and paste the address.</T>
          </p>
        </>
      )}
      {notice && <p role="status" className="settings-hint">{notice}</p>}
      {copyFailed && <p role="alert" className="error-message"><T id="settings.calendar-feed.copy-failed">Couldn't copy. Select the address and copy it yourself.</T></p>}
      <ErrorText message={error || feed.error} />
      {feed.data && (
        <div className="form-actions">
          <LayoutRow rowKey="my-settings.calendar-feed.actions">
            <Button variant="outline" disabled={busy} onClick={() => void make()}>
              {address
                ? <T id="settings.calendar-feed.new-address">Make a new address</T>
                : <T id="settings.calendar-feed.get-address">Get my calendar address</T>}
            </Button>
            {address && <Button variant="ghost" disabled={busy} onClick={() => void stop()}>
              <T id="settings.calendar-feed.stop">Turn off</T>
            </Button>}
          </LayoutRow>
        </div>
      )}
    </Section>
  );
}
