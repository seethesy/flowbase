import { T } from "../../app/copy";
import { confirmDialog, promptDialog } from "../../components/shared/dialog";
import { internalArchiveText, internalArchiveTotal } from "../../../shared/core-records";
import { eventsApi } from "../../services/core";

// The questions Archive and Lost ask, the same on every screen that
// offers them (event page, Operations page, Events tables, lead inbox).

// Archive: true to go ahead.
export const confirmArchive = (name: string) =>
  confirmDialog({
    title: <T id="events.confirm-archive.title" values={{ name }}>{"Archive {name}?"}</T>,
    body: <p><T id="events.confirm-archive.body">It leaves Events and Sales lists. You can restore it later.</T></p>,
    confirmLabel: <T id="events.confirm-archive.archive">Archive</T>,
    cancelLabel: <T id="events.confirm-archive.cancel">Cancel</T>,
  });

// Lost: the optional reason ("" when left empty), or null for Cancel. No
// reason is required anywhere. `count` asks for several
// selected records at once.
export const confirmLost = (target: { name: string } | { count: number }) =>
  promptDialog({
    title: "name" in target
      ? <T id="events.confirm-lost.title" values={{ name: target.name }}>{"Mark {name} as Lost?"}</T>
      : <T id="events.confirm-lost.title-many" values={{ count: target.count }}>{"Mark {count} records as Lost?"}</T>,
    input: { label: <T id="events.confirm-lost.reason">Reason (optional)</T>, ariaLabel: "Reason (optional)", maxLength: 1000 },
    confirmLabel: <T id="events.confirm-lost.mark-lost">Mark lost</T>,
    cancelLabel: <T id="events.confirm-lost.cancel">Cancel</T>,
  });

// Canceling an event, from its page or a table: "" or the reason to go ahead,
// null for Keep it. With a lead that isn't Lost yet (`losesLead`) it says the
// lead moves to Lost too and needs the reason, which is kept on both.
export const confirmCancelEvent = (losesLead: boolean): Promise<string | null> => {
  const labels = {
    title: <T id="events.cancel-event.title">Cancel this event?</T>,
    confirmLabel: <T id="events.confirm-canceled.confirm">Mark canceled</T>,
    cancelLabel: <T id="events.confirm-canceled.keep">Keep it</T>,
  };
  return losesLead
    ? promptDialog({
        ...labels,
        body: <p><T id="events.cancel-event.loses-lead">Its lead moves to Lost.</T></p>,
        input: { label: <T id="events.cancel-event.reason">Reason</T>, ariaLabel: "Reason", maxLength: 1000, required: true },
      })
    : confirmDialog({
        ...labels,
        body: <p><T id="events.cancel-event.body">The Events lists leave it out unless you filter for Canceled.</T></p>,
      }).then((ok) => (ok ? "" : null));
};

// Turning Internal on for an event with proposals, an invoice or
// payments names what will be archived first (the switch archives them).
export const confirmMakeInternal = (archived: string) =>
  confirmDialog({
    title: <T id="events.confirm-internal.title">Make this an internal event?</T>,
    body: <p><T id="events.confirm-internal.body" values={{ archived }}>{"{archived} will be archived. An internal event has no client, proposal or invoice, and stays off Leads, Pipeline and Sales."}</T></p>,
    confirmLabel: <T id="events.confirm-internal.confirm">Archive and make internal</T>,
    cancelLabel: <T id="events.confirm-internal.cancel">Cancel</T>,
  });

// Picking a real client for an internal event turns Internal off;
// on an existing event that asks first. True to go ahead.
export const confirmClientEvent = () =>
  confirmDialog({
    title: <T id="events.confirm-client-event.title">Make this a client event?</T>,
    body: <p><T id="events.confirm-client-event.body">It stops being internal: it can have proposals, an invoice and payments again, and shows on Leads, Pipeline and Sales.</T></p>,
    confirmLabel: <T id="events.confirm-client-event.confirm">Make it a client event</T>,
    cancelLabel: <T id="events.confirm-client-event.cancel">Keep it internal</T>,
  });

// True when turning Internal on may go ahead: nothing to archive, or the
// person confirmed what will be.
export async function confirmInternalSwitch(eventId: string) {
  const counts = await eventsApi.internalArchive(eventId);
  return internalArchiveTotal(counts) === 0 || confirmMakeInternal(internalArchiveText(counts));
}
