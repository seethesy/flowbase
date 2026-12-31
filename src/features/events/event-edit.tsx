import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { actorFor } from "../../../shared/access";
import { isInternalEventType, type ClientContactChange, type FlowEvent, type LeadContactChange } from "../../../shared/core-records";
import type { LeadAccess } from "../../../shared/event-hub";
import { can as roleCan, eventScope } from "../../../shared/policy";
import type { ListKey } from "../../../shared/settings";
import { T, useCopy } from "../../app/copy";
import { recordFieldEditor } from "../../app/live-edit/record-editing";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { focusField, useEditFocus } from "../../components/shared/page-edit";
import { focusInvalidTime, TimeInput } from "../../components/shared/time-input";
import { isStale } from "../../components/stale-reload";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventsApi } from "../../services/core";
import { eventStaffApi } from "../../services/event-staff";
import { staffApi } from "../../services/staff";
import { ListSelect, ListSuggestions } from "../common/list-fields";
import { countOf, draftOf, EventTypePicker, isInternalDraft, withEventType, type EventDraft } from "./event-form";
import { SalespeoplePicker } from "./event-salesperson";
import { confirmClientEvent, confirmInternalSwitch } from "./record-confirm";

type Leads = { productionLeadId: string | null; assistantLeadIds: string[] };
const leadsOf = (event: FlowEvent): Leads => ({ productionLeadId: event.productionLeadId, assistantLeadIds: event.assistantLeadIds });

// The event as typed, with who inquired (kept on its lead, and shown while there
// is no client record) and what was typed over the client's phone and email.
export type EventEditDraft = EventDraft & {
  lead: { name: string; phone: string; email: string };
  contact: ClientContactChange | null;
};
export const editDraftOf = (event: FlowEvent): EventEditDraft => ({
  ...draftOf(event),
  // An event with no date yet has a stand-in one, which nobody typed.
  ...(event.dateTbd && { date: "" }),
  lead: { name: event.lead?.contactName ?? "", phone: event.lead?.phone ?? "", email: event.lead?.email ?? "" },
  contact: null,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// The page's Edit as it is open: the event it started from, as the page's own
// cards have left it since, and what is typed. Production Lead and Assistants
// save through the production-leads route (its own permission and checks).
export type OpenEdit = { base: FlowEvent; draft: EventEditDraft; leads: Leads };
const openOn = (event: FlowEvent): OpenEdit => ({ base: event, draft: editDraftOf(event), leads: leadsOf(event) });

// The values kept as they were follow the event when a card of the page saves
// it; what was typed stays. Null when a value typed over has changed too.
export const rebased = <D extends object>(draft: D, from: D, to: D): D | null => {
  const keys = Object.keys({ ...to, ...draft }) as (keyof D)[];
  if (keys.some((key) => !same(draft[key], from[key]) && !same(from[key], to[key]) && !same(draft[key], to[key]))) return null;
  return Object.fromEntries(keys.map((key) => [key, same(draft[key], from[key]) ? to[key] : draft[key]])) as D;
};
// The open Edit after a card of the page saved the event. With someone else's
// change under a typed value it stays on the version it had, so the page's save
// is refused instead of writing over that change.
export function afterCardSave(edit: OpenEdit, saved: FlowEvent): OpenEdit {
  const draft = rebased(edit.draft, editDraftOf(edit.base), editDraftOf(saved));
  const leads = rebased(edit.leads, leadsOf(edit.base), leadsOf(saved));
  return draft && leads ? { base: saved, draft, leads } : edit;
}

// What the page's save writes of the event. The status, the payment method and
// the Marketing flag are saved on their own, so a change to one of them is no
// reason to refuse the page's save.
const savedByPage = (event: FlowEvent) => ({ ...editDraftOf(event), status: null, paymentMethod: null, marketing: null });

// Who inquired, as the save sends it: only what was typed, each with the value
// it had when Edit began.
export function leadContactOf(base: EventEditDraft["lead"], draft: EventEditDraft["lead"]): LeadContactChange | undefined {
  const typed = (["name", "phone", "email"] as const).filter((key) => draft[key] !== base[key]);
  if (!typed.length) return undefined;
  return { ...Object.fromEntries(typed.map((key) => [key, draft[key]])), was: Object.fromEntries(typed.map((key) => [key, base[key]])) };
}

// The Edit of the event page and of its Operations page: one draft of the event,
// edited in the title, in At a glance and in the field boxes of the "This record"
// cards an Admin added, and saved together, with the event's lead where the two
// share the field and with the client's phone and email. Every other value the
// event has goes back as it was, so a save clears nothing the page doesn't show.
export function useEventEdit({ id, event, leadAccess, onChange, onSaved }: {
  id: string;
  event: FlowEvent | undefined;
  // What this person may do with the event's lead; none for an event without one.
  leadAccess: LeadAccess | undefined;
  // The event as the API has it now: after the event's own save, or read again
  // when someone else changed it.
  onChange: (event: FlowEvent) => void;
  // Everything saved.
  onSaved: (event: FlowEvent) => void;
}) {
  const { actor, can } = usePermissions();
  // Null when not editing.
  const [open, setOpen] = useState<OpenEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // The boxes an event can't be saved without are marked once a save was
  // refused for one; each refusal puts the keyboard in the first of them.
  const [tried, setTried] = useState(false);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (!refusals) return;
    const first = document.querySelector<HTMLElement>("[data-edit-field][data-missing]");
    if (first) focusField(first.dataset.editField!);
  }, [refusals]);
  const noLead = useCopy("events.event-detail.no-production-lead", "Not named");
  const editing = open !== null;
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true, enabled: editing && can("events.production_leads") });
  // A draft belongs to one event: opening another leaves Edit mode.
  const [draftFor, setDraftFor] = useState(id);
  if (draftFor !== id) {
    setDraftFor(id);
    setOpen(null);
    setError("");
    setTried(false);
  }
  const idle = {
    editing: false as const, draft: null, change: () => {}, dirty: false, saving, error, internal: Boolean(event?.internal), locked: false, typed: false,
    start: () => {}, cancel: async () => true, save: async () => {}, seen: () => {}, titleInput: null, titleError: null, missing: {}, editor: null,
  };
  if (!event) return idle;

  const start = () => {
    setError("");
    setTried(false);
    setOpen(openOn(event));
  };
  if (!open) return { ...idle, start };
  const { base, draft, leads } = open;
  const setDraft = (next: (draft: EventEditDraft) => EventEditDraft) => setOpen((current) => current && { ...current, draft: next(current.draft) });
  const setLeads = (next: Leads) => setOpen((current) => current && { ...current, leads: next });

  // A card of the page saved the event: the save that ends Edit starts from there.
  const seen = (saved: FlowEvent) => setOpen((current) => current && afterCardSave(current, saved));

  // The chosen event type shows the page as it will save.
  const internal = isInternalDraft(draft);
  // The event's lead has the same name, client, date, venue, guests, type and
  // service style: they change only for someone who may change the lead too.
  const locked = leadAccess === "refused";
  // A typed name, phone and email are the lead's own.
  const typed = leadAccess === "change";
  const leadsChanged = !same(leads, leadsOf(base));
  const dirty = !same(draft, editDraftOf(base)) || leadsChanged;
  // An event with no date yet keeps none until its date is given; a time needs one.
  const undated = base.dateTbd && draft.startTime === base.startTime && (draft.endTime || null) === base.endTime;
  const empty = { title: !draft.title.trim(), date: !(draft.date || undated), startTime: !draft.startTime };
  const incomplete = empty.title || empty.date || empty.startTime;
  const missing = tried ? {
    title: empty.title ? <T id="events.event-edit.name-missing">Enter the event's name.</T> : undefined,
    date: empty.date ? <T id="events.event-edit.date-missing">Choose the event's date.</T> : undefined,
    startTime: empty.startTime ? <T id="events.event-edit.start-missing">Enter the start time.</T> : undefined,
  } : {};
  const set = <K extends keyof EventEditDraft>(key: K, value: EventEditDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const change = (values: Partial<EventEditDraft>) => setDraft((current) => ({ ...current, ...values }));

  // Event type is the one way to make the event internal or not. Choosing
  // Internal for a client event names what it will archive first (when there
  // is anything); another type for an internal event asks to make it a client
  // event. Cancel leaves the type as it was.
  const setEventType = async (eventType: string) => {
    const toInternal = isInternalEventType(eventType);
    try {
      if (toInternal && !internal && !base.internal && !(await confirmInternalSwitch(event.id))) return;
      if (!toInternal && internal && base.internal && !(await confirmClientEvent())) return;
    } catch (cause) {
      return setError((cause as Error).message);
    }
    setDraft((current) => ({ ...withEventType(current, eventType), contact: null }));
  };
  const cancel = async () => {
    if (dirty && !(await discardChanges())) return false;
    setOpen(null);
    setError("");
    return true;
  };
  const write = (updatedAt: string) => {
    const { lead, contact, ...values } = draft;
    return eventsApi.update(event.id, {
      ...values,
      date: draft.date || base.date,
      // The date box was filled in, with the stand-in date too.
      ...(base.dateTbd && draft.date && { dated: true }),
      clientId: internal ? null : draft.clientId || null,
      pocContactId: internal ? null : draft.pocContactId ?? null,
      guestCount: countOf(draft.guestCount),
      servingsCount: countOf(draft.servingsCount),
      // Left out, the areas follow a newly picked venue (the API copies its).
      areas: undefined,
      // Saved on their own, in the Financials card and from More.
      paymentMethod: undefined,
      marketing: undefined,
      ...(contact && !internal && draft.clientId && { clientContact: contact }),
      ...(typed && !internal && !draft.clientId && { leadContact: leadContactOf(editDraftOf(base).lead, lead) }),
      updatedAt,
    });
  };
  // A card that saved something else about the event may have given it a new
  // version: with every value this save writes still the one Edit started from,
  // it goes again on that version.
  const writeOnCurrent = async () => {
    try {
      return await write(base.updatedAt);
    } catch (cause) {
      if (!isStale(cause)) throw cause;
      const current = await eventsApi.get(event.id);
      if (current.updatedAt === base.updatedAt || !same(savedByPage(current), savedByPage(base))
        || (leadsChanged && !same(leadsOf(current), leadsOf(base)))) throw cause;
      return write(current.updatedAt);
    }
  };
  const save = async () => {
    if (incomplete) {
      setTried(true);
      setRefusals((count) => count + 1);
      return;
    }
    if (focusInvalidTime()) return;
    setError("");
    setSaving(true);
    try {
      const saved = await writeOnCurrent();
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
          setOpen({ ...openOn(saved), leads });
          throw cause;
        }
      }
      setOpen(null);
      onSaved(saved);
    } catch (cause) {
      if (isStale(cause)) {
        // Start again from the current version.
        try {
          const current = await eventsApi.get(event.id);
          onChange(current);
          setOpen(openOn(current));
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
  const titleInput = locked ? null : (
    <input className="record-title-input" aria-label="Event Name" value={draft.title} maxLength={200} required
      data-edit-field="title" data-missing={missing.title ? "" : undefined} aria-invalid={missing.title ? true : undefined}
      aria-describedby={missing.title ? "event-name-error" : undefined} onChange={(event) => set("title", event.target.value)} />
  );
  const titleError = missing.title ? <p id="event-name-error" role="alert" className="record-title-error">{missing.title}</p> : null;
  // Only managers whose scope is every event pick the salespeople, the first
  // being the lead salesperson; for anyone else the API keeps them.
  const picksSalespeople = Boolean(actor && eventScope(actor) === "all");
  const salespeoplePicker = picksSalespeople && !internal
    ? <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} />
    : null;
  const picksLeads = can("events.production_leads");
  // The field boxes of an Admin's "This record" cards. A field the title or
  // At a glance edits stays read-only in its box.
  const editor = recordFieldEditor({
    source: "events",
    inputs: {
      title: null, status: null, date: null, startsAt: null, endsAt: null, venue: null, address: null, client: null, eventNotes: null, documents: null, paymentMethod: null,
      eventType: locked ? null : <EventTypePicker value={draft.eventType ?? ""} onChange={(value) => void setEventType(value)} />,
      serviceType: listInput("serviceType", "Service Type", "service_type"),
      foodServiceStyle: locked ? null : listInput("foodServiceStyle", "Food Service Style", "food_service_style"),
      guestCount: locked ? null : countInput("guestCount", "Guests"),
      servingsCount: countInput("servingsCount", "Servings"),
      arrivalTime: timeInput("arrivalTime", "Arrival At Venue"),
      dressCode: <>
        <input aria-label="Dress Code" list="dress-code-presets" value={draft.dressCode ?? ""} onChange={(event) => set("dressCode", event.target.value)} />
        <ListSuggestions id="dress-code-presets" list="dress_code" />
      </>,
      salespeople: salespeoplePicker,
      assignedSalespersonId: salespeoplePicker,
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
  return { editing: true as const, draft, change, dirty, saving, error, internal, locked, typed, start, cancel, save, seen, titleInput, titleError, missing, editor };
}

export type EventEdit = ReturnType<typeof useEventEdit>;

// The header's Edit, or Cancel and Save Changes while editing.
export function EventEditButtons({ edit }: { edit: EventEdit }) {
  const start = useEditFocus(edit.editing);
  return edit.editing ? (
    <span className="page-actions">
      <Button variant="outline" shortcut="cancel-editing" onClick={() => void edit.cancel()}><T id="events.event-detail.cancel">Cancel</T></Button>
      <Button shortcut="save" disabled={edit.saving} onClick={() => void edit.save()}><T id="events.event-detail.save-changes">Save Changes</T></Button>
    </span>
  ) : (
    <Button ref={start} shortcut="edit-record" onClick={edit.start}><Pencil size={14} aria-hidden /><T id="events.event-detail.edit">Edit</T></Button>
  );
}

// The page's cards that save by themselves, as the line above it in Edit names
// them; `shown` are the blocks this person has on the page.
export function useOwnSavingCards(page: "event" | "operations", shown: readonly string[]): string[] {
  const notes = useCopy("notes.card.title", "Notes");
  const names: Record<typeof page, Record<string, string>> = {
    event: {
      "event-notes": notes,
      "guest-restrictions": useCopy("events.guest-restrictions.title", "Guest Restrictions"),
      "kitchen-menu": useCopy("event-preparation.event-kitchen-menu-section.kitchen-menu", "Menu"),
      staff: useCopy("event-staffing.title", "Staffing"),
      "pull-list": useCopy("event-pull-list.title", "Pull List"),
      financials: useCopy("event-financials.event-financials-section.financials", "Financials"),
    },
    operations: {
      "event-notes": notes,
      "communication-log": `the ${useCopy("communications.communication-log.communication-log", "Communication Log")}`,
      tasks: useCopy("task-lists.event-tasks-section.tasks", "Tasks"),
      timeline: useCopy("event-timeline.event-timeline-section.timeline", "Timeline"),
      files: useCopy("events.content.title", "Content and Files"),
    },
  };
  return Object.entries(names[page]).flatMap(([id, name]) => (shown.includes(id) ? [name] : []));
}
