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
import { ErrorText, FormDrawer } from "../../components/shared";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { eventScope } from "../../../shared/policy";
import { SalespeoplePicker } from "./event-salesperson";
import "./new-event.css";

// The draft the event page's Edit (FLOW-335, FLOW-694), the proposal page and
// the structured editor edit.
export type EventDraft = Omit<EventInput, "guestCount" | "servingsCount" | "clientId"> & {
  guestCount: string;
  servingsCount: string;
  // "" is no client (FLOW-370).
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
  // FLOW-678: edited in the Notes card, as rich text.
  eventNotes: event?.eventNotes ?? null,
  paymentMethod: event?.paymentMethod ?? null,
  // FLOW-666/793: the salespeople, edited in the event page's Edit (the first
  // is the lead salesperson). A new event leaves them out unless chosen, so
  // the API takes the client's salesperson.
  ...(event ? { salespeopleIds: event.salespeople?.map((person) => person.id) ?? (event.assignedSalespersonId ? [event.assignedSalespersonId] : []) } : {}),
  status: event?.status ?? "inquiry",
  // FLOW-776: the Internal event switch (New event and the page's Edit).
  internal: event?.internal ?? false,
  // FLOW-790: listed on Marketing › Events.
  marketing: event?.marketing ?? false,
});

export const countOf = (value: string) =>
  value.trim() === "" ? null : Math.max(0, Math.round(Number(value)));

// FLOW-795: the client picker's first choice, "Internal (no client)": picking
// it turns the Internal switch on (FLOW-776) and clears the client and point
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

// The New event form (FLOW-25, FLOW-693): a Required box (Title, Date, Start
// time) and an Optional group (Client, Salespeople, End time, Venue, Address). Everything
// else (point of contact, arrival, event details, areas) is set on the event
// page. A new event starts Closed.
type Required = "title" | "date" | "startTime";
const requiredFields: Required[] = ["title", "date", "startTime"];

export function EventForm({ onClose, onSaved, initial }: {
  onClose: () => void;
  onSaved: (event: FlowEvent) => void;
  // FLOW-790: how the form starts, e.g. Marketing › Events' New event turns
  // Internal and "Show on Marketing › Events" on.
  initial?: Partial<Pick<Draft, "internal" | "marketing">>;
}) {
  const searchClients = useCopy("events.new-event.client.placeholder", "Search clients or contacts");
  const searchVenues = useCopy("events.new-event.venue.placeholder", "Search venues");
  const { actor } = usePermissions();
  // Only managers whose scope is every event pick the salespeople (FLOW-666).
  const picksSalespeople = Boolean(actor && eventScope(actor) === "all");
  const [draft, setDraft] = useState<Draft>(() => ({ ...draftOf(), status: "closed", ...initial }));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  // The client box searches clients and their contacts on the server as you
  // type (FLOW-179); the chosen client stays listed.
  const [clientSearch, setClientSearch] = useState("");
  const clientTerm = useDebounced(clientSearch.trim());
  const clients = useResource(["clients", "search", clientTerm],
    async () => (await clientsApi.list({ search: clientTerm || undefined })).rows, { reference: true, keepPrevious: true });
  const [created, setCreated] = useState<Client | null>(null);
  const [picked, setPicked] = useState<Client | null>(null);
  const chosen = [created, picked].find((client) => client?.id === draft.clientId);
  const clientOptions = [...(chosen && !clients.data?.some((client) => client.id === chosen.id) ? [chosen] : []), ...(clients.data ?? [])];
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true });
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const missing = requiredFields.filter((key) => !String(draft[key] ?? "").trim());
  const shows = (key: Required) => tried && missing.includes(key);
  const focusField = (key: Required) =>
    form.current?.querySelector<HTMLElement>(key === "startTime" ? "#new-event-startTime" : `#new-event-${key}`)?.focus();
  const save = async () => {
    setTried(true);
    if (missing.length) return focusField(missing[0]);
    const input: EventInput = {
      ...draft,
      title: draft.title.trim(),
      clientId: draft.internal ? null : draft.clientId || null,
      pocContactId: draft.internal ? null : draft.pocContactId ?? null,
      guestCount: null,
      servingsCount: null,
      // FLOW-794: left empty, the API takes the client's salesperson.
      salespeopleIds: draft.salespeopleIds?.length ? draft.salespeopleIds : undefined,
    };
    setSaving(true);
    setError("");
    try {
      onSaved(await eventsApi.create(input));
      onClose();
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
  const field = (key: Required, label: ReactNode, control: ReactNode) => (
    <div className={`new-event__field${shows(key) ? " is-invalid" : ""}`}>
      <label className="new-event__label" htmlFor={`new-event-${key}`}>
        {label} <span className="new-event__tag"><T id="events.new-event.required">Required</T></span>
      </label>
      {control}
      {shows(key) && <p className="new-event__error" id={`new-event-${key}-error`}>{errorOf[key]}</p>}
    </div>
  );
  const invalid = (key: Required) => ({ "aria-invalid": shows(key) || undefined, "aria-describedby": shows(key) ? `new-event-${key}-error` : undefined });

  return (
    <FormDrawer
      onClose={onClose}
      className="new-event-form"
      title={<T id="events.event-form-fields.new-event">New event</T>}
      description={<T id="events.new-event.description">Fill in the required fields. The rest is optional and can wait.</T>}
      wide
      onSubmit={save}
      error={error}
      saving={saving}
      // FLOW-739 AC2: nothing red until the first Create event.
      footerNote={missing.length
        ? tried && <span className="new-event__left"><Plural id="events.new-event.fill-in" count={missing.length} one="Fill in {count} required field" other="Fill in {count} required fields" /></span>
        : <T id="events.new-event.all-filled">Required fields filled</T>}
      saveLabel={<T id="events.new-event.create">Create event</T>}
      cancelLabel={<T id="events.event-form-fields.cancel">Cancel</T>}
    >
      <div ref={form}>
        {(clients.error || venues.error) && <ErrorText message={clients.error ?? venues.error ?? ""} />}
        {/* FLOW-776: an internal event (FLOW-775) has no client, so Client hides
            while it's on; it starts Scheduled (stored Closed). */}
        <InternalSwitch checked={Boolean(draft.internal)}
          onChange={(internal) => setDraft((current) => ({ ...current, internal, ...(internal && { clientId: "", pocContactId: null }) }))} />
        <MarketingSwitch checked={Boolean(draft.marketing)} onChange={(marketing) => set("marketing", marketing)} />
        <section className="new-event__required" aria-labelledby="new-event-required">
          <h3 className="new-event__group" id="new-event-required"><T id="events.new-event.required-heading">Required</T></h3>
          {field("title", <T id="events.new-event.title">Title</T>,
            <input id="new-event-title" aria-label="Title" aria-required="true" value={draft.title} autoFocus
              onChange={(e) => set("title", e.target.value)} {...invalid("title")} />)}
          <div className="new-event__row">
            {field("date", <T id="events.new-event.date">Date</T>,
              <input id="new-event-date" type="date" aria-label="Date" aria-required="true" value={draft.date}
                onChange={(e) => set("date", e.target.value)} {...invalid("date")} />)}
            {field("startTime", <T id="events.new-event.start-time">Start time</T>,
              <TimeInput id="new-event-startTime" aria-label="Start time" required value={draft.startTime}
                onChange={(e) => set("startTime", e.target.value)} />)}
          </div>
        </section>
        {tried && missing.length > 0 && <div className="new-event__banner" role="alert">
          <strong><Plural id="events.new-event.banner-count" count={missing.length} one="{count} required field is empty." other="{count} required fields are empty." /></strong>{" "}
          <T id="events.new-event.banner" values={{ fields: missing.map((key) => nameOf[key]).join(missing.length === 2 ? " and " : ", ") }}>{"Fill in {fields} to create the event."}</T>
        </div>}
        <section className="new-event__optional" aria-labelledby="new-event-optional">
          <h3 className="new-event__group" id="new-event-optional"><T id="events.new-event.optional-heading">Optional</T></h3>
          {/* FLOW-795: "Internal (no client)" is the first choice; while Internal
              is on (here or by the switch) the box reads "Internal". */}
          <div className="new-event__field">
            <span className="new-event__label"><T id="events.event-form-fields.client">Client</T></span>
            <div className="new-event__client">
              <Dropdown aria-label="Client" variant="field" searchable value={draft.internal ? INTERNAL_CLIENT : draft.clientId} placeholder={searchClients}
                summary={draft.internal ? <InternalClientText /> : undefined}
                onQueryChange={setClientSearch}
                options={[
                  internalClientOption(),
                  // "No client" only once one is chosen, so the box shows its placeholder.
                  ...(draft.clientId || draft.internal ? [{ value: "", label: <T id="events.new-event.no-client">No client</T>, text: "No client" }] : []),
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
                }} />
              {!draft.internal && <QuickClient link onCreated={(client) => {
                setCreated(client);
                setDraft((current) => ({ ...current, internal: false, clientId: client.id, pocContactId: client.contacts[0]?.id ?? null }));
              }} />}
            </div>
          </div>
          {picksSalespeople && <div className="new-event__field">
            <span className="new-event__label"><T id="events.event-form-fields.salespeople">Salespeople</T></span>
            <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} />
            <small className="new-event__hint"><T id="events.new-event.salespeople-hint">{"Leave empty to use the client's salesperson. The first person is the lead salesperson."}</T></small>
          </div>}
          <div className="new-event__row">
            <div className="new-event__field">
              <span className="new-event__label"><T id="events.new-event.end-time">End time</T></span>
              <TimeInput aria-label="End time" value={draft.endTime ?? ""} onChange={(e) => set("endTime", e.target.value || null)} />
            </div>
            <div className="new-event__field">
              <span className="new-event__label"><T id="events.event-form-fields.venue">Venue</T></span>
              <Dropdown aria-label="Venue" variant="field" searchable value={draft.venueId ?? ""} placeholder={searchVenues}
                options={[...(draft.venueId ? [{ value: "", label: <T id="events.new-event.no-venue">No venue</T>, text: "No venue" }] : []),
                  ...(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name, text: venue.name }))]}
                onValueChange={(value) => set("venueId", value || null)} />
            </div>
          </div>
          <div className="new-event__field">
            <label className="new-event__label" htmlFor="new-event-address"><T id="events.event-form-fields.address">Address</T></label>
            <AddressInput id="new-event-address" aria-label="Address" value={draft.address ?? ""} onChange={(value) => set("address", value)} />
            <small className="new-event__hint"><T id="events.new-event.address-hint">{"Leave empty to use the venue's address."}</T></small>
          </div>
          <p className="new-event__note">{draft.internal
            ? <T id="events.new-event.later-internal">Status starts at Scheduled. Arrival time and the event details are set later on the event page.</T>
            : <T id="events.new-event.later">Status starts at Closed. Point of contact, arrival time and the event details are set later on the event page.</T>}</p>
        </section>
      </div>
    </FormDrawer>
  );
}

// FLOW-776: the Internal event switch, on New event and in the event page's Edit.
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

// FLOW-790: the "Show on Marketing › Events" switch, on New event and in the
// event page's Edit. The flag lists the event on that tab and adds its Poster
// and Influencers cards (FLOW-848); nothing else about the event changes.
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
