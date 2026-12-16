import { AddressInput } from "./address-input";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { TimeInput } from "../../components/shared/time-input";
import { useRef, useState, type ReactNode } from "react";
import type { Client, EventInput, FlowEvent } from "../../../shared/core-records";
import { QuickClient } from "./quick-client";
import { allPages, clientsApi, eventsApi, venuesApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { useDebounced } from "../../app/paging";
import { AddField, created, ErrorText, FormDrawer, MissingBanner, OptionalGroup, PickedBubble, RequiredGroup, RequiredStatus, useRequiredFields } from "../../components/shared";
import { T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { eventScope } from "../../../shared/policy";
import { SalespeoplePicker } from "./event-salesperson";
import "./new-event.css";

// The draft the event page's Edit, the proposal page and
// the structured editor edit.
export type EventDraft = Omit<EventInput, "guestCount" | "servingsCount" | "clientId"> & {
  guestCount: string;
  servingsCount: string;
  // "" is no client.
  clientId: string;
};

type Draft = EventDraft;

export const draftOf = (event?: FlowEvent, clientId = ""): Draft => ({
  title: event?.title ?? "",
  date: event?.date ?? "",
  startTime: event?.startTime ?? "",
  endTime: event?.endTime ?? null,
  clientId: event?.client?.id ?? clientId,
  pocContactId: event?.pocContactId ?? null,
  venueId: event?.venue?.id ?? null,
  address: event?.address ?? "",
  eventType: event?.eventType ?? "",
  serviceType: event?.serviceType ?? "",
  foodServiceStyle: event?.foodServiceStyle ?? "",
  guestCount: event?.guestCount?.toString() ?? "",
  servingsCount: event?.servingsCount?.toString() ?? "",
  dressCode: event?.dressCode ?? "",
  timeNote: event?.timeNote ?? "",
  arrivalTime: event?.arrivalTime ?? null,
  // Edited in the Notes card, as rich text.
  eventNotes: event?.eventNotes ?? null,
  paymentMethod: event?.paymentMethod ?? null,
  // The salespeople, edited in the event page's Edit (the first
  // is the lead salesperson). A new event leaves them out unless chosen, so
  // the API takes the client's salesperson.
  ...(event ? { salespeopleIds: event.salespeople?.map((person) => person.id) ?? (event.assignedSalespersonId ? [event.assignedSalespersonId] : []) } : {}),
  status: event?.status ?? "inquiry",
  // The Internal event switch (New event and the page's Edit).
  internal: event?.internal ?? false,
  // Listed on Marketing › Events.
  marketing: event?.marketing ?? false,
});

export const countOf = (value: string) =>
  value.trim() === "" ? null : Math.max(0, Math.round(Number(value)));

// The client picker's first choice, "Internal (no client)": picking
// it turns the Internal switch on and clears the client and point
// of contact; while Internal is on the box reads "Internal". Picking a real
// client turns Internal off again.
export const INTERNAL_CLIENT = "__internal__";
export function internalClientOption() {
  return {
    value: INTERNAL_CLIENT,
    label: <span className="internal-client-option">
      <T id="events.client.internal-option">Internal (no client)</T>
      <small><T id="events.client.internal-hint">Training, staff meals, marketing events…</T></small>
    </span>,
    text: "Internal (no client) Training, staff meals, marketing events",
  };
}
export const InternalClientText = () => <T id="events.client.internal">Internal</T>;

// The New event form, on the shared add-form pieces: a Required box
// (Title, Date, Start time) and an Optional group (Client, Salespeople, End
// time, Venue, Address). Everything else (point of contact, arrival, event
// details, areas) is set on the event page. A new event starts Closed.
type Required = "title" | "date" | "startTime";

export function EventForm({ onClose, onSaved, initial }: {
  onClose: () => void;
  onSaved: (event: FlowEvent) => void;
  // How the form starts, e.g. Marketing › Events' New event turns
  // Internal and "Show on Marketing › Events" on.
  initial?: Partial<Pick<Draft, "internal" | "marketing">>;
}) {
  const searchClients = useCopy("events.new-event.client.placeholder", "Search clients or contacts");
  const searchVenues = useCopy("events.new-event.venue.placeholder", "Search venues");
  const { actor } = usePermissions();
  // Only managers whose scope is every event pick the salespeople.
  const picksSalespeople = Boolean(actor && eventScope(actor) === "all");
  const [draft, setDraft] = useState<Draft>(() => ({ ...draftOf(), status: "closed", ...initial }));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  // The client box searches clients and their contacts on the server as you
  // type; the chosen client stays listed.
  const [clientSearch, setClientSearch] = useState("");
  const clientTerm = useDebounced(clientSearch.trim());
  const clients = useResource(["clients", "search", clientTerm],
    async () => (await clientsApi.list({ search: clientTerm || undefined })).rows, { reference: true, keepPrevious: true });
  const [newClient, setNewClient] = useState<Client | null>(null);
  const [picked, setPicked] = useState<Client | null>(null);
  const chosen = [newClient, picked].find((client) => client?.id === draft.clientId);
  const clientOptions = [...(chosen && !clients.data?.some((client) => client.id === chosen.id) ? [chosen] : []), ...(clients.data ?? [])];
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true });
  const venue = draft.venueId ? venues.data?.find((each) => each.id === draft.venueId) : undefined;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const required = useRequiredFields<Required>({
    title: Boolean(draft.title.trim()),
    date: Boolean(draft.date),
    startTime: Boolean(draft.startTime),
  });
  const { missing, shows } = required;
  const focusField = (key: Required) => form.current?.querySelector<HTMLElement>(`#new-event-${key}`)?.focus();
  const save = async () => {
    if (!required.attempt()) return focusField(missing[0]);
    const input: EventInput = {
      ...draft,
      title: draft.title.trim(),
      clientId: draft.internal ? null : draft.clientId || null,
      pocContactId: draft.internal ? null : draft.pocContactId ?? null,
      guestCount: null,
      servingsCount: null,
      // Left empty, the API takes the client's salesperson.
      salespeopleIds: draft.salespeopleIds?.length ? draft.salespeopleIds : undefined,
    };
    setSaving(true);
    setError("");
    try {
      const event = await eventsApi.create(input);
      // New event opens the new event's page, so the toast has no Open.
      return created({
        lead: <T id="events.new-event.event-created">Event created</T>,
        name: event.title,
        id: event.id,
        done: () => { onSaved(event); onClose(); },
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const errorOf: Record<Required, ReactNode> = {
    title: <T id="events.new-event.title-missing">Give the event a title.</T>,
    date: <T id="events.new-event.date-missing">Pick a date.</T>,
    startTime: <T id="events.new-event.start-time-missing">Pick a start time.</T>,
  };
  const nameOf: Record<Required, string> = { title: "Title", date: "Date", startTime: "Start time" };
  const errorProps = (key: Required) => ({ error: shows(key) ? errorOf[key] : undefined, errorId: `new-event-${key}-error` });
  const invalid = (key: Required) => ({ "aria-invalid": shows(key) || undefined, "aria-describedby": shows(key) ? `new-event-${key}-error` : undefined });
  const clearClient = () => {
    setPicked(null);
    setNewClient(null);
    setDraft((current) => ({ ...current, clientId: "", pocContactId: null }));
  };

  return (
    <FormDrawer
      add
      onClose={onClose}
      className="new-event-form"
      title={<T id="events.event-form-fields.new-event">New event</T>}
      wide
      onSubmit={save}
      error={error}
      saving={saving}
      // Nothing red until the first Create event.
      footerNote={<RequiredStatus missing={missing.length} tried={required.tried} />}
      saveLabel={<T id="events.new-event.create">Create event</T>}
      cancelLabel={<T id="events.event-form-fields.cancel">Cancel</T>}
    >
      <div ref={form}>
        {(clients.error || venues.error) && <ErrorText message={clients.error ?? venues.error ?? ""} />}
        {/* an internal event has no client, so Client hides
            while it's on; it starts Scheduled (stored Closed). */}
        <InternalSwitch checked={Boolean(draft.internal)}
          onChange={(internal) => setDraft((current) => ({ ...current, internal, ...(internal && { clientId: "", pocContactId: null }) }))} />
        <MarketingSwitch checked={Boolean(draft.marketing)} onChange={(marketing) => set("marketing", marketing)} />
        <RequiredGroup>
          <AddField label={<T id="events.new-event.title">Title</T>} htmlFor="new-event-title" required {...errorProps("title")}>
            <input id="new-event-title" aria-label="Title" aria-required="true" value={draft.title} autoFocus
              onChange={(e) => set("title", e.target.value)} {...invalid("title")} />
          </AddField>
          <div className="new-event__row">
            <AddField label={<T id="events.new-event.date">Date</T>} htmlFor="new-event-date" required {...errorProps("date")}>
              <input id="new-event-date" type="date" aria-label="Date" aria-required="true" value={draft.date}
                onChange={(e) => set("date", e.target.value)} {...invalid("date")} />
            </AddField>
            <AddField label={<T id="events.new-event.start-time">Start time</T>} htmlFor="new-event-startTime" required {...errorProps("startTime")}>
              <TimeInput id="new-event-startTime" aria-label="Start time" required value={draft.startTime}
                onChange={(e) => set("startTime", e.target.value)} />
            </AddField>
          </div>
        </RequiredGroup>
        {required.tried && <MissingBanner count={missing.length}>
          <T id="events.new-event.banner" values={{ fields: missing.map((key) => nameOf[key]).join(missing.length === 2 ? " and " : ", ") }}>{"Fill in {fields} to create the event."}</T>
        </MissingBanner>}
        <OptionalGroup>
          {/* "Internal (no client)" is the first choice; while Internal
              is on (here or by the switch) the box reads "Internal". A
              chosen client shows as its bubble, with × to clear it. */}
          <AddField label={<T id="events.event-form-fields.client">Client</T>}>
            <div className="new-event__client">
              {chosen && !draft.internal
                ? <PickedBubble kind="client" id={chosen.id} onRemove={clearClient}>{chosen.name}</PickedBubble>
                : <Dropdown aria-label="Client" variant="field" searchable value={draft.internal ? INTERNAL_CLIENT : draft.clientId} placeholder={searchClients}
                  summary={draft.internal ? <InternalClientText /> : undefined}
                  onQueryChange={setClientSearch}
                  options={[
                    internalClientOption(),
                    // "No client" only while Internal is on, so the box shows its placeholder.
                    ...(draft.internal ? [{ value: "", label: <T id="events.new-event.no-client">No client</T>, text: "No client" }] : []),
                    ...clientOptions.map((client) => ({
                      value: client.id,
                      label: client.name,
                      // A contact's name finds their client.
                      text: [client.name, ...client.contacts.map((contact) => contact.name)].join(" · "),
                    }))]}
                  onValueChange={(value) => {
                    if (value === INTERNAL_CLIENT) {
                      setPicked(null);
                      setDraft((current) => ({ ...current, internal: true, clientId: "", pocContactId: null }));
                      return;
                    }
                    setPicked(clientOptions.find((client) => client.id === value) ?? null);
                    setDraft((current) => ({ ...current, internal: false, clientId: value, pocContactId: null }));
                  }} />}
              {!draft.internal && <QuickClient link onCreated={(client) => {
                setNewClient(client);
                setDraft((current) => ({ ...current, internal: false, clientId: client.id, pocContactId: client.contacts[0]?.id ?? null }));
              }} />}
            </div>
          </AddField>
          {picksSalespeople && <AddField label={<T id="events.event-form-fields.salespeople">Salespeople</T>}
            hint={<T id="events.new-event.salespeople-hint">{"Leave empty to use the client's salesperson. The first person is the lead salesperson."}</T>}>
            <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} />
          </AddField>}
          <div className="new-event__row">
            <AddField label={<T id="events.new-event.end-time">End time</T>}>
              <TimeInput aria-label="End time" value={draft.endTime ?? ""} onChange={(e) => set("endTime", e.target.value || null)} />
            </AddField>
            <AddField label={<T id="events.event-form-fields.venue">Venue</T>}>
              {venue
                ? <span className="new-event__picked"><PickedBubble kind="venue" id={venue.id} onRemove={() => set("venueId", null)}>{venue.name}</PickedBubble></span>
                : <Dropdown aria-label="Venue" variant="field" searchable value={draft.venueId ?? ""} placeholder={searchVenues}
                  options={(venues.data ?? []).map((each) => ({ value: each.id, label: each.name, text: each.name }))}
                  onValueChange={(value) => set("venueId", value || null)} />}
            </AddField>
          </div>
          <AddField label={<T id="events.event-form-fields.address">Address</T>} htmlFor="new-event-address"
            hint={<T id="events.new-event.address-hint">{"Leave empty to use the venue's address."}</T>}>
            <AddressInput id="new-event-address" aria-label="Address" value={draft.address ?? ""} onChange={(value) => set("address", value)} />
          </AddField>
          <p className="new-event__note">{draft.internal
            ? <T id="events.new-event.later-internal">Status starts at Scheduled. Arrival time and the event details are set later on the event page.</T>
            : <T id="events.new-event.later">Status starts at Closed. Point of contact, arrival time and the event details are set later on the event page.</T>}</p>
        </OptionalGroup>
      </div>
    </FormDrawer>
  );
}

// The Internal event switch, on New event and in the event page's Edit.
export function InternalSwitch({ checked, onChange, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className="internal-switch" data-checked={checked || undefined}>
      <RoundCheck role="switch" aria-label="Internal event" checked={checked} disabled={disabled}
        onChange={(event) => onChange(event.target.checked)} />
      <span className="internal-switch__text">
        <strong><T id="events.internal-switch.label">Internal event</T></strong>
        <small><T id="events.internal-switch.hint">Training, staff meals, pickups. No client, proposal or invoice; stays off Leads, Pipeline and Sales.</T></small>
      </span>
    </label>
  );
}

// The "Show on Marketing › Events" switch, on New event and in the
// event page's Edit. The flag lists the event on that tab and adds its Poster
// and Influencers cards; nothing else about the event changes.
export function MarketingSwitch({ checked, onChange, disabled = false }: { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <label className="internal-switch" data-checked={checked || undefined}>
      <RoundCheck role="switch" aria-label="Show on Marketing › Events" checked={checked} disabled={disabled}
        onChange={(event) => onChange(event.target.checked)} />
      <span className="internal-switch__text">
        <strong><T id="events.marketing-switch.label">Show on Marketing › Events</T></strong>
        <small><T id="events.marketing-switch.hint">Movie nights, pop-ups, open houses. Lists the event on that tab with its poster, menu and schedule.</T></small>
      </span>
    </label>
  );
}
