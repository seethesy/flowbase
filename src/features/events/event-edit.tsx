import { useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { actorFor } from "../../../shared/access";
import { isInternalEventType, type FlowEvent } from "../../../shared/core-records";
import { fieldAvailable } from "../../../shared/field-availability";
import { can as roleCan, eventScope } from "../../../shared/policy";
import type { ListKey } from "../../../shared/settings";
import { T, useCopy } from "../../app/copy";
import { recordFieldEditor } from "../../app/live-edit/record-editing";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { focusInvalidTime, TimeInput } from "../../components/shared/time-input";
import { isStale } from "../../components/stale-reload";
import { Dropdown } from "../../components/ui/Dropdown";
import { allPages, eventsApi, venuesApi } from "../../services/core";
import { eventStaffApi } from "../../services/event-staff";
import { staffApi } from "../../services/staff";
import { ListSelect, ListSuggestions } from "../common/list-fields";
import { AddressInput } from "./address-input";
import { EventClientInput } from "./event-client-input";
import { countOf, draftOf, EventTypePicker, isInternalDraft, MarketingSwitch, withEventType, type EventDraft } from "./event-form";
import { SalespeoplePicker } from "./event-salesperson";
import { confirmClientEvent, confirmInternalSwitch } from "./record-confirm";

type Leads = { productionLeadId: string | null; assistantLeadIds: string[] };
const leadsOf = (event: FlowEvent): Leads => ({ productionLeadId: event.productionLeadId, assistantLeadIds: event.assistantLeadIds });

// The Edit of the event page and of its Operations page: one draft of the event,
// edited in the page's header and in the field boxes of the "This record" cards
// an Admin added, and saved together. Every other value the event has goes back as it was, so a save
// clears nothing the page doesn't show.
export function useEventEdit({ id, event, onChange, onSaved }: {
  id: string;
  event: FlowEvent | undefined;
  // The event as the API has it now: after the event's own save, or read again
  // when someone else changed it.
  onChange: (event: FlowEvent) => void;
  // Everything saved.
  onSaved: () => void;
}) {
  const { actor, can } = usePermissions();
  // Null when not editing.
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [version, setVersion] = useState<string>();
  // Production Lead and Assistants save through the production-leads route (its
  // own permission and checks).
  const [leads, setLeads] = useState<Leads | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const noLead = useCopy("events.event-detail.no-production-lead", "Not named");
  const searchVenues = useCopy("events.new-event.venue.placeholder", "Search venues");
  const editing = draft !== null;
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), { reference: true, enabled: editing });
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true, enabled: editing && can("events.production_leads") });
  // A draft belongs to one event: opening another leaves Edit mode.
  const [draftFor, setDraftFor] = useState(id);
  if (draftFor !== id) {
    setDraftFor(id);
    setDraft(null);
    setLeads(null);
    setError("");
  }
  const idle = { editing: false as const, draft: null, dirty: false, saving, error, internal: Boolean(event?.internal), start: () => {}, cancel: async () => {}, save: async () => {}, version: () => {}, header: null, titleInput: null, editor: null, incomplete: false };
  if (!event) return idle;

  const start = () => {
    setError("");
    setVersion(event.updatedAt);
    setDraft(draftOf(event));
    setLeads(leadsOf(event));
  };
  if (!draft) return { ...idle, start };

  // The chosen event type shows the page as it will save.
  const internal = isInternalDraft(draft);
  const leadsChanged = leads !== null && JSON.stringify(leads) !== JSON.stringify(leadsOf(event));
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(event)) || leadsChanged;
  const incomplete = !draft.title.trim() || !draft.date || !draft.startTime;
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const change = (values: Partial<EventDraft>) => setDraft((current) => (current ? { ...current, ...values } : current));

  // Event type is the one way to make the event internal or not. Choosing
  // Internal for a client event names what it will archive first (when there
  // is anything); another type for an internal event asks to make it a client
  // event. Cancel leaves the type as it was.
  const setEventType = async (eventType: string) => {
    const toInternal = isInternalEventType(eventType);
    try {
      if (toInternal && !internal && !event.internal && !(await confirmInternalSwitch(event.id))) return;
      if (!toInternal && internal && event.internal && !(await confirmClientEvent())) return;
    } catch (cause) {
      return setError((cause as Error).message);
    }
    setDraft((current) => (current ? withEventType(current, eventType) : current));
  };
  const cancel = async () => {
    if (dirty && !(await discardChanges())) return;
    setDraft(null);
    setLeads(null);
    setError("");
  };
  const save = async () => {
    if (focusInvalidTime()) return;
    if (incomplete) return setError("Title, date and start time are required.");
    setError("");
    setSaving(true);
    try {
      const saved = await eventsApi.update(event.id, {
        ...draft,
        clientId: internal ? null : draft.clientId || null,
        pocContactId: internal ? null : draft.pocContactId ?? null,
        guestCount: countOf(draft.guestCount),
        servingsCount: countOf(draft.servingsCount),
        // Left out, the areas follow a newly picked venue (the API copies its).
        areas: undefined,
        // The Financials card saves it on its own.
        paymentMethod: undefined,
        updatedAt: version ?? event.updatedAt,
      });
      onChange(saved);
      if (leadsChanged && can("events.production_leads")) {
        try {
          await eventStaffApi.setProductionLeads(event.id, {
            productionLeadId: leads.productionLeadId,
            // Assistants need a primary (the API refuses them otherwise).
            assistantLeadIds: leads.productionLeadId ? leads.assistantLeadIds.filter((lead) => lead !== leads.productionLeadId) : [],
          });
        } catch (cause) {
          // The event's own fields saved; stay in Edit with the leads' error.
          setVersion(saved.updatedAt);
          setDraft(draftOf(saved));
          throw cause;
        }
      }
      setDraft(null);
      setLeads(null);
      onSaved();
    } catch (cause) {
      if (isStale(cause)) {
        // Start again from the current version.
        try {
          const current = await eventsApi.get(event.id);
          onChange(current);
          setDraft(draftOf(current));
          setVersion(current.updatedAt);
          setError("This event changed since you opened it, so your changes weren't saved. The page now shows the current version: make your changes again and save.");
        } catch (reload) {
          setError((reload as Error).message);
        }
      } else setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const timeInput = (key: "startTime" | "endTime" | "arrivalTime", label: string, compact = false) => (
    <TimeInput aria-label={label} value={draft[key] ?? ""} required={key === "startTime"} compact={compact}
      onChange={(event) => set(key, (event.target.value || (key === "startTime" ? "" : null)) as never)} />
  );
  const countInput = (key: "guestCount" | "servingsCount", label: string) => (
    <input aria-label={label} type="number" min={0} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
  );
  const listInput = (key: "serviceType" | "foodServiceStyle", label: string, list: ListKey) => (
    <ListSelect label={label} list={list} value={draft[key] ?? ""} onChange={(value) => set(key, value)} />
  );
  const field = (label: ReactNode, row: number, input: ReactNode) => (
    <div className="event-header-field" data-row={row}><span className="field-label">{label}</span>{input}</div>
  );
  // What the page itself edits, a grid across the header: Date, Start and End;
  // Venue and Address; Client and Point of contact (narrower screens let them
  // flow). Each time is one compact group with its own ×.
  const header = (
    <>
      <div className="event-header-fields" role="group" aria-label="Event basics">
        {field(<T id="events.event-detail.date">Date</T>, 1, <input aria-label="Date" type="date" required value={draft.date} onChange={(event) => set("date", event.target.value)} />)}
        {field(<T id="events.event-detail.start">Start</T>, 1, timeInput("startTime", "Start time", true))}
        {field(<T id="events.event-detail.end">End</T>, 1, timeInput("endTime", "End time", true))}
        {fieldAvailable("events", "venue") && field(<T id="events.event-detail.venue">Venue</T>, 2, (
          <Dropdown aria-label="Venue" variant="field" searchable value={draft.venueId ?? ""} placeholder={searchVenues}
            options={[{ value: "", label: <T id="events.event-detail.no-venue-use-address">No venue (use an address)</T>, text: "No venue" },
              ...(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name, text: venue.name }))]}
            onValueChange={(value) => set("venueId", value || null)} />
        ))}
        {fieldAvailable("events", "address") && field(<T id="events.event-detail.address">Address</T>, 2, <AddressInput aria-label="Address" value={draft.address ?? ""} onChange={(value) => set("address", value)} />)}
        {/* An internal event has no client and no point of contact. */}
        {!internal && fieldAvailable("events", "client") && <>
          {field(<T id="events.event-detail.client">Client</T>, 3, <EventClientInput only="client" clientId={draft.clientId} pocContactId={draft.pocContactId ?? null} onChange={change} />)}
          {field(<T id="events.event-edit.point-of-contact">Point of contact</T>, 3, <EventClientInput only="contact" clientId={draft.clientId} pocContactId={draft.pocContactId ?? null} onChange={change} />)}
        </>}
      </div>
      <div className="event-header-switches">
        {/* Lists the event on Marketing › Events and shows its Poster card. */}
        <MarketingSwitch checked={Boolean(draft.marketing)} onChange={(next) => set("marketing", next)} />
      </div>
    </>
  );
  // The title's own box; its missing-value line is under the header's fields.
  const titleInput = (
    <input className="record-title-input" aria-label="Event name" value={draft.title} maxLength={200} required
      aria-invalid={Boolean(error && !draft.title.trim()) || undefined} onChange={(event) => set("title", event.target.value)} />
  );
  // Only managers whose scope is every event pick the salespeople, the first
  // being the lead salesperson; for anyone else the API keeps them.
  const picksSalespeople = Boolean(actor && eventScope(actor) === "all");
  const picksLeads = leads !== null && can("events.production_leads");
  // The field boxes of an Admin's "This record" cards. A field the header edits
  // stays read-only in its box.
  const editor = recordFieldEditor({
    source: "events",
    inputs: {
      title: null, status: null, date: null, startsAt: null, endsAt: null, venue: null, address: null, client: null, eventNotes: null, documents: null, paymentMethod: null,
      eventType: <EventTypePicker value={draft.eventType ?? ""} onChange={(value) => void setEventType(value)} />,
      serviceType: listInput("serviceType", "Service type", "service_type"),
      foodServiceStyle: listInput("foodServiceStyle", "Food service style", "food_service_style"),
      guestCount: countInput("guestCount", "Guests"),
      servingsCount: countInput("servingsCount", "Servings"),
      arrivalTime: timeInput("arrivalTime", "Arrival at venue"),
      dressCode: <>
        <input aria-label="Dress code" list="dress-code-presets" value={draft.dressCode ?? ""} onChange={(event) => set("dressCode", event.target.value)} />
        <ListSuggestions id="dress-code-presets" list="dress_code" />
      </>,
      assignedSalespersonId: picksSalespeople && !internal ? <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} /> : null,
      productionLeadId: picksLeads ? (
        <Dropdown searchable aria-label="Production Lead" value={leads.productionLeadId ?? "none"}
          options={[
            // The primary's role must see contact details, and staff
            // without an account can't receive its alerts.
            ...(staff.data ?? []).filter((member) => member.active && member.hasAccount && member.role !== null && roleCan(actorFor(member.id, member.role), "contacts.read"))
              .map((member) => ({ value: member.id, label: member.name })),
            { value: "none", label: noLead, text: noLead },
          ]}
          onValueChange={(value) => setLeads({ ...leads, productionLeadId: value === "none" ? null : value })} />
      ) : null,
      assistantLeadIds: picksLeads ? (
        <Dropdown multiple checkboxes searchable aria-label="Assistants" value={leads.assistantLeadIds}
          options={(staff.data ?? []).filter((member) => member.active && member.id !== leads.productionLeadId)
            .map((member) => ({ value: member.id, label: member.name, text: member.name }))}
          onValueChange={(value) => setLeads({ ...leads, assistantLeadIds: value })} />
      ) : null,
    },
    errors: {},
  });
  return { editing: true as const, draft, dirty, saving, error, internal, start, cancel, save, version: setVersion, header, titleInput, editor, incomplete: Boolean(error && incomplete) };
}

export type EventEdit = ReturnType<typeof useEventEdit>;

// The header's Edit, or Cancel and Save changes while editing.
export function EventEditButtons({ edit }: { edit: EventEdit }) {
  return edit.editing ? (
    <span className="page-actions">
      <Button variant="outline" onClick={() => void edit.cancel()}><T id="events.event-detail.cancel">Cancel</T></Button>
      <Button disabled={edit.saving} onClick={() => void edit.save()}><T id="events.event-detail.save-changes">Save changes</T></Button>
    </span>
  ) : (
    <Button onClick={edit.start}><Pencil size={14} aria-hidden /><T id="events.event-detail.edit">Edit</T></Button>
  );
}

// The fields under the name while editing, and what is missing among them.
export function EventEditFields({ edit }: { edit: EventEdit }) {
  const requiredText = useCopy("events.event-detail.required", "Required.");
  return <>{edit.header}{edit.incomplete && <p className="error-message" role="alert">{requiredText}</p>}</>;
}
