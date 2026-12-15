import { AddressInput } from "./address-input";
import { RecordLoadError } from "../../components/shared";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { EventGlance } from "./event-glance";
import { SalespeopleNames, SalespeoplePicker, SalespersonName } from "./event-salesperson";
import "./event-detail.css";
import { PageHeader } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { TimeInput, focusInvalidTime } from "../../components/shared/time-input";
import { formatPhone } from "../../../shared/phone";
import { TrailBackLink } from "../../app/navigation-trail";
import { useEffect, useState, type ReactNode } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { contactRoleLabels, eventStatusSchema, type Client, type FlowEvent } from "../../../shared/core-records";
import { type HubSection } from "../../../shared/event-hub";
import { allPages, clientsApi, eventsApi, venuesApi } from "../../services/core";
import { preparationApi } from "../../services/preparation";
import { useResource } from "../../app/useResource";
import { useDebounced } from "../../app/paging";
import { Button, RecordBubble, Section, FoldableSections, InfoItem, LoadingSkeleton, ErrorText, UnsavedLeaveGuard } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { isStale } from "../../components/stale-reload";
import { ListSelect, ListSuggestions } from "../common/list-fields";
import type { ListKey } from "../../../shared/settings";
import { hidden, initials } from "../../components/record-display";
import { time } from "./event-format";
import { EventProductionSection } from "./production";
import { EventPaymentsSection } from "./event-payments";
import { EventStaffSection } from "./event-staff";
import { EventKitchenMenuSection, EventPullListSection } from "./event-preparation";
import { cardCounts, EventCardsMenu } from "./event-cards-menu";
import { EventDrinksSection } from "./event-drinks";
import { pullListCards, pullListKeys, pullListLabels } from "../../../shared/pull-list";
import { EventProposalsSection } from "./event-proposals";
import { EventDocsMenu, EventDocsRow } from "./event-docs";
import { EmailDraftCard, emailPermission } from "../common/email-draft";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FieldCard, useShownFields } from "../../app/live-edit/field-card";
import { fieldAvailable } from "../../../shared/field-availability";
import { useUnsentCheck } from "./unsent-check";
import { recordFieldEditor, RecordEditing } from "../../app/live-edit/record-editing";
import { refreshCards } from "../../components/custom-card";
import { T, LabelT, Plural, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { copySlug } from "../../../shared/copy";
import { legacyProposalRedirect } from "../../../shared/proposals";
import { paymentMethodLabels, paymentMethods, type PaymentMethod } from "../../../shared/payments";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { statusLabels, when } from "./event-list";
import { countOf, draftOf, INTERNAL_CLIENT, InternalClientText, internalClientOption, InternalSwitch, MarketingSwitch, type EventDraft } from "./event-form";
import { PosterCard } from "./poster-card";
import { askStatusReason, InternalTag, statusOptionsFor } from "./internal-event";
import { RecordWarnings } from "./record-warnings";
import { leadsApi } from "../../services/leads";
import { EventNotesBody } from "./event-notes";
import { VersionHistoryButton, type VersionHistorySource } from "../notes/version-history";
import { QuickClient } from "./quick-client";
import { confirmArchive, confirmClientEvent, confirmInternalSwitch } from "./record-confirm";
import { usePermissions } from "../../app/permissions";
import { CanvaDesignsCard, useCanvaDesigns } from "../home/marketing-cards";
import { EventInfluencersCard } from "./event-influencers";
import { can as roleCan, eventScope } from "../../../shared/policy";
import { staffApi } from "../../services/staff";
import { eventStaffApi } from "../../services/event-staff";
import { formatBusinessWeekdayDate } from "../../../shared/time";
import { Calendar, Clock, MapPin, Pencil, Users } from "lucide-react";
import { eventAlbumId } from "../../../shared/content";
import { actorFor } from "../../../shared/access";

// The client and point of contact in the event page's Edit mode (FLOW-335),
// as the New event form picks them (FLOW-693): the Client box searches clients
// and their contacts on the server as you type, the chosen client stays
// selectable, and the Point of contact lists that client's contacts.
// FLOW-694: the event page shows each in its own box (`only`); the proposal
// page shows both together.
// FLOW-795: with `internal`, "Internal (no client)" is the first choice: it
// turns Internal on (`onChange(true)`); while on, the box reads "Internal" and
// a real client turns it off first (`onChange(false)`, which may ask and
// answer false to keep it).
export function EventClientInput({
  clientId,
  pocContactId,
  onChange,
  only,
  internal,
}: {
  clientId: string;
  pocContactId: string | null;
  onChange: (change: { clientId: string; pocContactId: string | null }) => void;
  only?: "client" | "contact";
  internal?: { on: boolean; onChange: (on: boolean) => boolean | Promise<boolean> };
}) {
  const searchPlaceholder = useCopy("events.new-event.client.placeholder", "Search clients or contacts");
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const clients = useResource(
    ["clients", "search", term],
    async () => (await clientsApi.list({ search: term || undefined })).rows,
    { reference: true, keepPrevious: true, enabled: only !== "contact" },
  );
  const listed = clients.data?.find((client) => client.id === clientId);
  const fetched = useResource(["clients", clientId], () => clientsApi.get(clientId), { enabled: Boolean(clientId && !listed) });
  // A client picked from a search, or made with + New client (FLOW-370),
  // before the list or the fetch has it.
  const [picked, setPicked] = useState<Client | null>(null);
  const chosen = listed ?? (fetched.data?.id === clientId ? fetched.data : picked?.id === clientId ? picked : undefined);
  const options = [...(chosen && !listed ? [chosen] : []), ...(clients.data ?? [])];
  const isInternal = Boolean(internal?.on);
  const clientBox = (
    <Dropdown aria-label="Client" variant="field" searchable value={isInternal ? INTERNAL_CLIENT : clientId} placeholder={searchPlaceholder}
      summary={isInternal ? <InternalClientText /> : undefined}
      onQueryChange={setSearch}
      options={[
        ...(internal ? [internalClientOption()] : []),
        { value: "", label: <T id="events.event-detail.no-client">No client</T>, text: "No client" },
        ...options.map((client) => ({
          value: client.id,
          label: client.name,
          // A contact's name finds their client.
          text: [client.name, ...client.contacts.map((contact) => contact.name)].join(" · "),
        })),
      ]}
      onValueChange={async (value) => {
        if (value === INTERNAL_CLIENT) {
          if (!isInternal) await internal?.onChange(true);
          return;
        }
        if (isInternal && !(await internal?.onChange(false))) return;
        setPicked(options.find((client) => client.id === value) ?? null);
        onChange({ clientId: value, pocContactId: null });
      }} />
  );
  const contactBox = (
    <Dropdown aria-label="Point of contact" variant="field" value={pocContactId ?? ""} onChange={(event) => onChange({ clientId, pocContactId: event.target.value || null })}>
      <option value="">No point of contact</option>
      {(chosen?.contacts ?? []).map((contact) => <option key={contact.id} value={contact.id}>{contact.name}</option>)}
    </Dropdown>
  );
  if (only === "contact") return contactBox;
  return (
    <span className="info-item-inputs client-inputs">
      {clientBox}
      {only !== "client" && contactBox}
      {!isInternal && <QuickClient onCreated={(client) => { setPicked(client); onChange({ clientId: client.id, pocContactId: client.contacts[0]?.id ?? null }); }} />}
      <ErrorText message={clients.error ?? ""} />
    </span>
  );
}

// The event hub (FLOW-57): one page per event with a section for each part of it.
// Hub sections as page blocks (FLOW-253), named for the edit chrome.
const hubSectionNames: Record<HubSection, string> = {
  details: "Details",
  client: "Client",
  proposal: "Proposals",
  booking: "Booking",
  payments: "Payments",
  beo: "BEO",
  pull_list: "Pull list",
  kitchen_menu: "Menu",
  inventory: "Inventory",
  tasks: "Tasks",
  production: "Production",
  timeline: "Timeline",
  staff: "Staffing",
  trucks: "Trucks",
  closeout: "Closeout",
  files: "Files",
  history: "History",
};

// FLOW-350: the hub sections whose cards start open. Details is three blocks
// (FLOW-429, detailBlocks below), each with its own default.
const openByDefault: ReadonlySet<HubSection> = new Set(["client", "proposal", "payments"]);

// The API decides which sections the user may see; a section whose module doesn't
// exist yet is never listed.
export function EventDetail() {
  const { id = "" } = useParams();
  const hub = useResource(
    ["event-hub", id],
    () => eventsApi.hub(id),
  );
  // FLOW-483: the cards this event shows or hides, and the ones this viewer
  // could see on the page (for the Cards menu).
  const cards = useResource(["event-cards", id], () => eventsApi.cards(id));
  // FLOW-492: a non-Admin is sent only the pull lists they pull, so only those
  // cards are on the page (and in the Cards menu). Shared with each card's load.
  const pulls = useResource(["event-pull-list", id], () => preparationApi.pullList(id), {
    enabled: Boolean(hub.data?.sections.includes("pull_list")),
  });
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  // FLOW-694: the Cards menu, opened from More.
  const [cardsOpen, setCardsOpen] = useState(false);
  // More › Email's draft card (FLOW-807).
  const [emailing, setEmailing] = useState(false);
  const navigate = useNavigate();
  // Edit mode (FLOW-335, FLOW-694): one Edit for the page turns the name, the
  // line under it, Event details and Notes into one form, saved together.
  // Null when not editing.
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [draftVersion, setDraftVersion] = useState<string>();
  const [areas, setAreas] = useState<string | undefined>(undefined);
  // FLOW-666: Production Lead and Assistants are edited in Event details and
  // saved through the production-leads route (its own permission and checks).
  const [leads, setLeads] = useState<{ productionLeadId: string | null; assistantLeadIds: string[] } | null>(null);
  const { actor, can } = usePermissions();
  // FLOW-778: the record's warnings for the triangle beside its status: the
  // lead's own detail, without the lead cards this page doesn't show. An
  // internal event never has one (FLOW-775).
  const internalEvent = Boolean(hub.data?.event.internal);
  const warnings = useResource(["leads", id, "warnings"], () => leadsApi.get(id), {
    enabled: Boolean(hub.data) && !internalEvent && can("leads.read"),
  });
  // FLOW-781: Canva designs tagged with this event (a movie poster), for
  // anyone with marketing.read; the card shows only when there are some.
  const designs = useCanvaDesigns({ eventId: id }, can("marketing.read"));
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const [statusError, setStatusError] = useState("");
  const unsent = useUnsentCheck();
  const requiredText = useCopy("events.event-detail.required", "Required.");
  const noLead = useCopy("events.event-detail.no-production-lead", "Not named");
  const searchVenues = useCopy("events.new-event.venue.placeholder", "Search venues");
  // Edit shows the fields the page shows (FLOW-255): every one with the code
  // default, else the card's visible boxes.
  const shows = useShownFields("events.detail", "event-facts");
  const venues = useResource(["venues", "all"], () => allPages((cursor) => venuesApi.list({}, cursor)), {
    reference: true,
    enabled: draft !== null,
  });
  const staff = useResource(["staff"], () => staffApi.list(), { reference: true, enabled: draft !== null && can("events.production_leads") });
  // A draft belongs to one event: opening another leaves Edit mode.
  const [draftFor, setDraftFor] = useState(id);
  if (draftFor !== id) {
    setDraftFor(id);
    setDraft(null);
    setLeads(null);
    setEditError("");
  }
  // ?tab=<card> (Leads › Payment, the Docs card's Payment link) scrolls to that
  // card once the page has loaded (FLOW-379).
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const loaded = Boolean(hub.data);
  useEffect(() => {
    if (!tab || !loaded) return;
    const section = document.querySelector(`[data-hub-section="${CSS.escape(tab.replace(/-/g, "_"))}"]`);
    section?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    section?.scrollIntoView({ block: "start" });
  }, [tab, loaded, cards.data]);
  // FLOW-386: a lead is this record (FLOW-375), so its lead cards are here.
  // FLOW-436: the page's Edit edits the lead's fields too.

  const back = (
    <TrailBackLink to="/events/overview">
      <T id="events.event-detail.all-events">← All events</T>
    </TrailBackLink>
  );
  // FLOW-419: an old link to the proposal drawer (?proposal=<id>) lands on
  // the proposal's own page.
  const legacyProposal = legacyProposalRedirect(`?${params.toString()}`);
  if (legacyProposal) return <Navigate to={legacyProposal} replace />;
  if (tab && ["timeline", "trucks", "closeout", "files", "history", "activity", "tasks", "inventory", "planning", "preparation", "beo", "booking", "communication-log"].includes(tab))
    return <Navigate to={`/events/${id}/operations?${params}`} replace />;
  // FLOW-717: a 403 is the no-access page; other errors keep the error line.
  if (hub.error)
    return <RecordLoadError load={hub} backTo="/events/overview" trail={back}
      title={<T id="events.event-detail.no-access">You can't open this event</T>} />;
  if (!hub.data) return <LoadingSkeleton />;
  const { event: e, client, sections, canEdit, canChangeStatus } = hub.data;
  // FLOW-776: Edit's Internal event switch shows the page as it will save.
  const internal = draft ? Boolean(draft.internal) : Boolean(e.internal);
  const hiddenHere = new Set(cards.data?.hidden ?? []);
  if (tab === "payments") hiddenHere.delete("payments");
  const setEvent = (event: FlowEvent) => hub.replace({ ...hub.data!, event });
  const editing = draft !== null;
  const areaText = e.areas.map((area) => area.name).join("\n");
  const leadsOf = (event: FlowEvent) => ({ productionLeadId: event.productionLeadId, assistantLeadIds: event.assistantLeadIds });
  const leadsChanged = leads !== null && JSON.stringify(leads) !== JSON.stringify(leadsOf(e));
  const dirty = editing && (JSON.stringify(draft) !== JSON.stringify(draftOf(e)) || (areas !== undefined && areas !== areaText) || leadsChanged);
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) =>
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  const startEditing = () => {
    setEditError("");
    setAreas(undefined);
    setDraftVersion(e.updatedAt);
    setDraft(draftOf(e));
    setLeads(leadsOf(e));
  };
  // FLOW-795: the client picker's "Internal (no client)" and the switch share
  // this. Turning Internal off on an event that is internal asks first.
  const setInternal = async (on: boolean) => {
    if (!on && e.internal && !(await confirmClientEvent())) return false;
    setDraft((current) => (current ? { ...current, internal: on, ...(on && { clientId: "", pocContactId: null }) } : current));
    return true;
  };
  const cancelEditing = async () => {
    if (dirty && !(await discardChanges())) return;
    setDraft(null);
    setLeads(null);
    setEditError("");
  };
  const saveEditing = async () => {
    if (!draft || focusInvalidTime()) return;
    if (!draft.title.trim() || !draft.date || !draft.startTime)
      return setEditError("Title, date and start time are required.");
    setEditError("");
    // FLOW-776: turning Internal on names what it archives first (FLOW-775).
    if (draft.internal && !e.internal) {
      try {
        if (!(await confirmInternalSwitch(e.id))) return;
      } catch (cause) {
        return setEditError((cause as Error).message);
      }
    }
    setSaving(true);
    try {
      const saved = await eventsApi.update(e.id, {
        ...draft,
        clientId: draft.internal ? null : draft.clientId || null,
        pocContactId: draft.internal ? null : draft.pocContactId ?? null,
        guestCount: countOf(draft.guestCount),
        servingsCount: countOf(draft.servingsCount),
        // Left untouched, areas follow a newly picked venue (the API copies its).
        areas: areas === undefined ? undefined : areas.split("\n").map((area) => area.trim()).filter(Boolean),
        updatedAt: draftVersion ?? e.updatedAt,
      });
      setEvent(saved);
      if (leadsChanged && can("events.production_leads")) {
        try {
          await eventStaffApi.setProductionLeads(e.id, {
            productionLeadId: leads.productionLeadId,
            // Assistants need a primary (the API refuses them otherwise).
            assistantLeadIds: leads.productionLeadId ? leads.assistantLeadIds.filter((lead) => lead !== leads.productionLeadId) : [],
          });
        } catch (cause) {
          // The event's own fields saved; stay in Edit with the leads' error.
          setDraftVersion(saved.updatedAt);
          setDraft(draftOf(saved));
          setAreas(undefined);
          hub.reload();
          throw cause;
        }
      }
      setDraft(null);
      setLeads(null);
      // The client may have changed, so reload the whole hub, and the page's
      // "This record" cards (FLOW-388).
      hub.reload();
      void refreshCards();
    } catch (cause) {
      if (isStale(cause)) {
        // FLOW-186: start again from the current version.
        try {
          const current = await eventsApi.get(e.id);
          setEvent(current);
          setDraft(draftOf(current));
          setDraftVersion(current.updatedAt);
          setAreas(undefined);
          setEditError("This event changed since you opened it, so your changes weren't saved. The page now shows the current version: make your changes again and save.");
        } catch (reload) {
          setEditError((reload as Error).message);
        }
      } else setEditError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };
  // FLOW-694: an empty value reads "Not set", in grey.
  const notSet = <span className="not-set"><T id="events.event-detail.not-set">Not set</T></span>;
  // FLOW-696: the Address box suggests Google Maps places as you type.
  const textInput = (key: "address" | "dressCode", label: string) =>
    key === "address" ? (
      <AddressInput aria-label={label} value={draft?.address ?? ""} onChange={(value) => set("address", value)} />
    ) : (
      <input aria-label={label} value={draft?.[key] ?? ""} onChange={(event) => set(key, event.target.value)} />
    );
  const timeInput = (key: "startTime" | "endTime" | "arrivalTime", label: string, compact = false) => (
    <TimeInput aria-label={label} value={draft?.[key] ?? ""} required={key === "startTime"} compact={compact}
      onChange={(event) => set(key, (event.target.value || (key === "startTime" ? "" : null)) as never)} />
  );
  const countInput = (key: "guestCount" | "servingsCount", label: string) => (
    <input aria-label={label} type="number" min={0} value={draft?.[key] ?? ""} onChange={(event) => set(key, event.target.value)} />
  );
  const listInput = (key: "eventType" | "serviceType" | "foodServiceStyle", label: string, list: ListKey) => (
    <ListSelect label={label} list={list} value={draft?.[key] ?? ""} onChange={(value) => set(key, value)} />
  );
  const venueInput = draft && (
    <Dropdown aria-label="Venue" variant="field" searchable value={draft.venueId ?? ""} placeholder={searchVenues}
      options={[{ value: "", label: <T id="events.event-detail.no-venue-use-address">No venue (use an address)</T>, text: "No venue" },
        ...(venues.data ?? []).map((venue) => ({ value: venue.id, label: venue.name, text: venue.name }))]}
      onValueChange={(value) => set("venueId", value || null)} />
  );
  // Only managers whose scope is every event pick the salespeople (FLOW-666);
  // for anyone else the API keeps them, so they see them read-only.
  // FLOW-794: several, the first being the lead salesperson.
  const picksSalesperson = Boolean(actor && eventScope(actor) === "all");
  const salespersonInput = draft && picksSalesperson ? (
    <SalespeoplePicker value={draft.salespeopleIds ?? []} onChange={(ids) => set("salespeopleIds", ids)} />
  ) : undefined;
  const pocName = client?.contacts.find((contact) => contact.id === e.pocContactId)?.name;
  // Each fact: its label, its value, the field box it belongs to (Edit shows
  // only what the card shows, FLOW-255) and, for a stored field, its input in
  // Edit mode. Status changes beside the name, so it has no input.
  type Fact = { label: string; value: ReactNode; field?: string; input?: ReactNode };
  const facts: Fact[] = [
    // FLOW-434 (A1: C): real start and end times, with a free-text note beside them.
    { label: "Date & time", value: <>{when(e)}{e.timeNote && <span className="event-time-note"> · {e.timeNote}</span>}</>, field: "date", input: draft && (
      <input aria-label="Date" type="date" value={draft.date} onChange={(event) => set("date", event.target.value)} />
    ) },
    // FLOW-350: outside Edit mode the client's name opens the client's page
    // (a record bubble, FLOW-662).
    // FLOW-795: an internal event's Client reads "Internal"; in Edit, the
    // picker's "Internal (no client)" turns Internal on, a real client off.
    { label: "Client", value: e.client ? <RecordBubble kind="client" id={e.client.id}>{e.client.name}</RecordBubble> : e.internal ? <InternalClientText /> : notSet, field: "client", input: draft && (
      <EventClientInput only="client" clientId={draft.clientId} pocContactId={draft.pocContactId ?? null}
        internal={{ on: Boolean(draft.internal), onChange: setInternal }}
        onChange={(change) => setDraft((current) => (current ? { ...current, ...change } : current))} />
    ) },
    // FLOW-694: the point of contact beside the client (not a field box of its own).
    { label: "Point of contact", value: pocName ?? notSet, input: draft && (
      <EventClientInput only="contact" clientId={draft.clientId} pocContactId={draft.pocContactId ?? null}
        onChange={(change) => setDraft((current) => (current ? { ...current, ...change } : current))} />
    ) },
    { label: "Venue", value: e.venue ? <RecordBubble kind="venue" id={e.venue.id}>{e.venue.name}</RecordBubble> : notSet, field: "venue", input: venueInput },
    { label: "Address", value: e.address || notSet, field: "address", input: draft && textInput("address", "Address") },
    { label: "Areas", value: e.areas.map((area) => area.name).join(", ") || notSet, input: draft && (
      <textarea aria-label="Areas, one per line" rows={3} value={areas ?? areaText} onChange={(event) => setAreas(event.target.value)} />
    ) },
    { label: "Event type", value: e.eventType || notSet, field: "eventType", input: draft && listInput("eventType", "Event type", "event_type") },
    { label: "Service type", value: e.serviceType || notSet, field: "serviceType", input: draft && listInput("serviceType", "Service type", "service_type") },
    { label: "Food service style", value: e.foodServiceStyle || notSet, field: "foodServiceStyle", input: draft && listInput("foodServiceStyle", "Food service style", "food_service_style") },
    { label: "Guests", value: e.guestCount?.toString() ?? notSet, field: "guestCount", input: draft && countInput("guestCount", "Guests") },
    { label: "Servings", value: e.servingsCount?.toString() ?? notSet, field: "servingsCount", input: draft && countInput("servingsCount", "Servings") },
    { label: "Arrival at venue", value: e.arrivalTime ? time(e.arrivalTime) : notSet, field: "arrivalTime", input: draft && timeInput("arrivalTime", "Arrival at venue") },
    { label: "Dress code", value: e.dressCode || notSet, field: "dressCode", input: draft && (
      <>
        <input aria-label="Dress code" list="dress-code-presets" value={draft.dressCode ?? ""} onChange={(event) => set("dressCode", event.target.value)} />
        <ListSuggestions id="dress-code-presets" list="dress_code" />
      </>
    ) },
    // FLOW-418: picked when the record moved to Closing; editable here.
    { label: "Payment method", value: e.paymentMethod ? <LabelT id="labels.payment-method" value={e.paymentMethod}>{paymentMethodLabels[e.paymentMethod]}</LabelT> : notSet, field: "paymentMethod", input: draft && (
      <Dropdown aria-label="Payment method" value={draft.paymentMethod ?? ""} onChange={(event) => set("paymentMethod", (event.target.value || null) as PaymentMethod | null)}>
        <option value="">—</option>
        {paymentMethods.map((method) => <option key={method} value={method}>{paymentMethodLabels[method]}</option>)}
      </Dropdown>
    ) },
    { label: "Documents", value: <EventDocsRow eventId={e.id} />, field: "documents" },
    // FLOW-794: every salesperson as bubbles, the first two by name then "+N".
    { label: "Salespeople", field: "assignedSalespersonId", value: <SalespeopleNames people={e.salespeople} />, input: salespersonInput },
    // FLOW-666: Production Lead and Assistants moved here from the Staffing card.
    { label: "Production Lead", field: "productionLeadId", value: <SalespersonName id={e.productionLeadId} empty={<T id="events.event-detail.no-production-lead">Not named</T>} />,
      input: leads && can("events.production_leads") ? (
        <Dropdown searchable aria-label="Production Lead" value={leads.productionLeadId ?? "none"}
          options={[
            // The primary's role must see contact details (FLOW-688), and staff
            // without an account can't receive its alerts (FLOW-270 A3).
            ...(staff.data ?? []).filter((member) => member.active && member.hasAccount && member.role !== null && roleCan(actorFor(member.id, member.role), "contacts.read"))
              .map((member) => ({ value: member.id, label: member.name })),
            { value: "none", label: noLead, text: noLead },
          ]}
          onValueChange={(value) => setLeads({ ...leads, productionLeadId: value === "none" ? null : value })} />
      ) : undefined },
    { label: "Assistants", field: "assistantLeadIds", value: e.assistantLeadIds.length
      ? <span className="event-assistants">{e.assistantLeadIds.map((lead) => <SalespersonName key={lead} id={lead} />)}</span> : notSet,
      input: leads && can("events.production_leads") ? (
        <Dropdown multiple checkboxes searchable aria-label="Assistants" value={leads.assistantLeadIds}
          options={(staff.data ?? []).filter((member) => member.active && member.id !== leads.productionLeadId)
            .map((member) => ({ value: member.id, label: member.name, text: member.name }))}
          onValueChange={(value) => setLeads({ ...leads, assistantLeadIds: value })} />
      ) : undefined },
    { label: "Status", value: <LabelT id="labels.pipeline-status" value={e.status}>{statusLabels[e.status]}</LabelT> },
  ];
  // FLOW-388: Edit mode keeps the page's layout; each shown field box (in this
  // card or a "This record" card) becomes its input, from the facts above.
  const editor = draft
    ? recordFieldEditor({
        source: "events",
        inputs: {
          ...Object.fromEntries(facts.flatMap((fact) => (fact.field ? [[fact.field, fact.input ?? null]] : []))),
          // FLOW-694: the name and times are edited in the page's header.
          title: null,
          startsAt: null,
          endsAt: null,
          date: null,
          venue: null,
          address: null,
          guestCount: null,
          assignedSalespersonId: null,
          // FLOW-678: the notes as a field box edit as rich text too.
          eventNotes: <EventNotesBody notes={draft.eventNotes} editing onChange={(notes) => set("eventNotes", notes)} />,
          // The status changes beside the name (FLOW-388 AC6).
          status: null,
        },
        errors: {},
      })
    : null;
  // FLOW-694: Event details lists the event's own details; the date, times,
  // venue, address, guests and salesperson are in the line under the name.
  // FLOW-718: the Operations page no longer repeats Event details, so the
  // facts only it showed (event type, servings, areas, payment method) are here.
  const detailsOrder = ["client", "pocContactId", "eventType", "serviceType", "foodServiceStyle", "servingsCount", "arrivalTime", "dressCode", "areas", "paymentMethod", "productionLeadId", "assistantLeadIds"];
  const factOf = (field: string) => field === "pocContactId" ? facts.find((fact) => fact.label === "Point of contact")
    : field === "areas" ? facts.find((fact) => fact.label === "Areas") : facts.find((fact) => fact.field === field);
  // FLOW-776: an internal event has no point of contact or payment (FLOW-775).
  // Its Client fact stays and reads "Internal" (FLOW-795): in Edit, picking a
  // client there is how it becomes a client event again.
  const internalHides = new Set(["pocContactId", "paymentMethod"]);
  const shownFacts = detailsOrder.filter((field) => !(internal && internalHides.has(field))).flatMap((field) => {
    const fact = factOf(field);
    return fact ? [fact] : [];
  });
  const factGrid = (
    <div className="info-grid event-facts">
      {shownFacts.filter((fact) => !fact.field || (fieldAvailable("events", fact.field) && (!editing || shows(fact.field)))).map((fact) => (
        <InfoItem key={fact.label} label={<T id={`events.event-detail.${copySlug(fact.label)}`}>{fact.label}</T>}
          editing={editing} input={fact.input ?? undefined}>
          {fact.value}
        </InfoItem>
      ))}
    </div>
  );
  const notesHistory: VersionHistorySource = {
    what: "event",
    queryKey: ["event-notes-history", e.id],
    load: (cursor) => eventsApi.notesHistory(e.id, cursor),
    loadVersion: (versionId) => eventsApi.notesVersion(e.id, versionId),
    restore: async (entry) => setEvent(await eventsApi.restoreNotes(e.id, entry.id, { updatedAt: e.updatedAt })),
    stale: "reload",
    onReload: hub.reload,
  };
  // FLOW-429: the hub's Details section is three cards, each its own block
  // (moved, resized, styled and folded on its own): Event details, Notes and
  // the Communication log. Never combine cards into one block.
  // FLOW-350: Event details starts open; FLOW-694: Notes too, so its empty
  // box says what to do.
  const detailBlocks: { id: string; name: string; h: number; open: boolean; render: () => ReactNode }[] = [
    { id: "event-details", name: "Event details", h: 8, open: true, render: () => (
          // Edit mode shows the card as view mode does (FLOW-388): its saved
          // boxes become inputs; with none, the facts show their inputs.
          <RecordEditing source="events" editor={editor}><FieldCard cardKey="event-facts" source="events" row={e as unknown as Record<string, unknown>}
            title={<T id="events.event-detail.event-details">Event details</T>}
            fields={detailsOrder.filter((field) => field !== "pocContactId" && field !== "areas")}>
          <Section title={<T id="events.event-detail.event-details">Event details</T>}>
            {factGrid}
          </Section>
          </FieldCard></RecordEditing>
    ) },
    { id: "event-notes", name: "Notes", h: 2, open: true, render: () => (
          <Section title={<T id="events.event-detail.notes">Notes</T>} action={
            // FLOW-813: earlier versions of the notes. Restore saves one as an
            // edit of the event, for whoever may edit it, outside Edit (whose
            // Save would otherwise meet a newer version).
            <LayoutItem id="events.event-detail.notes-history" name="Notes history">
              <VersionHistoryButton source={notesHistory} canRestore={canEdit && !editing}
                title={<T id="events.event-detail.notes-history-title">Event notes</T>} />
            </LayoutItem>
          }>
            {/* FLOW-531: the notes are one part of the card, restyled or moved as one. */}
            <LayoutItem id="events.event-detail.notes-body" name="Notes body"><div className="event-notes-body">
            {/* FLOW-678: one rich-text block, no built-in headings. */}
            {draft
              ? <EventNotesBody notes={draft.eventNotes} editing onChange={(notes) => set("eventNotes", notes)} />
              : <EventNotesBody notes={e.eventNotes} editing={false} onChange={() => undefined} />}
            </div></LayoutItem>
          </Section>
    ) },
  ];
  // FLOW-350: every card folds. Client and Proposals start open; the rest
  // start closed (the Block wraps each section in FoldableSections below).
  const render: Partial<Record<HubSection, () => ReactNode>> = {
    client: () =>
      client && (
        <Section key="client" title={<T id="events.event-detail.client">Client</T>}>
          <div className="contact-profile">
            <span className="avatar">{initials(client.name)}</span>
            <div>
              <strong><RecordBubble kind="client" id={client.id}>{client.name}</RecordBubble></strong>
              <small>
                {client.kind === "organization" ? <T id="events.event-detail.organization" values={{ value: client.tags.length ? ` · ${client.tags.join(", ")}` : "" }}>{"Organization{value}"}</T> : <T id="events.event-detail.person" values={{ value: client.tags.length ? ` · ${client.tags.join(", ")}` : "" }}>{"Person{value}"}</T>}
              </small>
            </div>
          </div>
          {client.contacts.map((contact) => (
            <div className="contact-profile" key={contact.id}>
              <span className="avatar">{initials(contact.name)}</span>
              <div>
                <strong>
                  {contact.name}
                  {contact.id === e.pocContactId && <T id="events.event-detail.point-of-contact">{" (point of contact)"}</T>}
                </strong>
                <small>
                  <LabelT id="labels.contact-role" value={contact.role}>{contactRoleLabels[contact.role]}</LabelT> · {hidden(contact.email)} ·{" "}
                  {contact.phone === null ? hidden(contact.phone) : formatPhone(contact.phone) || "—"}
                </small>
              </div>
            </div>
          ))}
        </Section>
      ),
    proposal: () => (
      <EventProposalsSection
        key={`proposal:${e.id}`}
        event={e}
        onEventChanged={() => hub.reload()}
      />
    ),
    production: () => <EventProductionSection key={`production:${e.id}`} eventId={e.id} />,
    // FLOW-694: the page's Edit shows the role rows; the add row needs no Edit.
    staff: () => (
      <EventStaffSection key={`staff:${e.id}`} event={e} editing={editing} />
    ),
    kitchen_menu: () => (
      <EventKitchenMenuSection key={`kitchen-menu:${e.id}`} event={e} />
    ),
    payments: () => <EventPaymentsSection key={`payments:${e.id}`} event={e} />,
  };
  const statusBand = (      <div className="record-summary"><div>
          <div className="record-heading-meta">
            {/* FLOW-350: the status changes here, for Admin or the event's
                salesperson (any status, FLOW-56); others see the pill.
                FLOW-694: it works with or without Edit. */}
            {canChangeStatus ? (
              <StatusSelect
                label="Event status"
                value={e.status}
                includeEventStages
                internal={Boolean(e.internal)}
                options={statusOptionsFor(e)}
                onChange={async (value) => {
                  setStatusError("");
                  const status = eventStatusSchema.parse(value);
                  // A record marked Lost keeps why (FLOW-375: the lead's lost reason).
                  // FLOW-667: it asks to confirm; the reason is optional.
                  // FLOW-776: an internal event's Canceled asks with no reason box.
                  const reason = await askStatusReason(e, status);
                  if (reason === null) return;
                  const save = async ({ paymentMethod }: { paymentMethod?: PaymentMethod | null }) => {
                    try {
                      const saved = await eventsApi.setStatus(e.id, { status, reason, paymentMethod });
                      setEvent(saved);
                      // A save from Edit after this starts from the new version.
                      if (draft) setDraftVersion(saved.updatedAt);
                    } catch (cause) {
                      setStatusError((cause as Error).message);
                    }
                  };
                  // FLOW-395: P Sent or Closed before the proposal is sent or
                  // the contract signed asks first (never for an internal event).
                  // FLOW-418: Closing asks for an optional payment method.
                  if (e.internal) await save({});
                  else await unsent.check(e.id, status, save);
                }}
              />
            ) : (
              <StatusPill status={e.status} internal={Boolean(e.internal)} />
            )}
            {/* FLOW-778: the record's warnings, a triangle right of the status. */}
            {warnings.data && !e.internal && <RecordWarnings lead={warnings.data} onChanged={(lead) => warnings.replace(lead)} />}
            {internal && <InternalTag />}
            {e.archivedAt && <span className="badge error"><T id="events.event-detail.archived">Archived</T></span>}
          </div>
          <ErrorText message={statusError} />
          {unsent.alert}
        </div></div>
  );
  // FLOW-694: the line under the name: date, start–end, venue and address,
  // guests and the salesperson, each with a small icon. Edit turns it into
  // their inputs.
  // The header's fields show in Edit as they do in view mode: they aren't
  // boxes of the Event details card, so its saved boxes don't hide them.
  const headerShows = (field: string) => fieldAvailable("events", field);
  // FLOW-850 (R3): in Edit the fields are a grid across the whole header:
  // Date, Start and End; Venue, Address and Guests; Salespeople and the time
  // note (data-row; narrower screens let them flow). Each time is one compact
  // group with its own ×.
  const headerLine = draft ? (
    <div className="event-header-fields" role="group" aria-label="Event basics">
      <label className="event-header-field" data-row="1"><span className="field-label"><T id="events.event-detail.date">Date</T></span>
        <input aria-label="Date" type="date" required value={draft.date} onChange={(event) => set("date", event.target.value)} /></label>
      <div className="event-header-field" data-row="1"><span className="field-label"><T id="events.event-detail.start">Start</T></span>{timeInput("startTime", "Start time", true)}</div>
      <div className="event-header-field" data-row="1"><span className="field-label"><T id="events.event-detail.end">End</T></span>{timeInput("endTime", "End time", true)}</div>
      {headerShows("venue") && <div className="event-header-field" data-row="2"><span className="field-label"><T id="events.event-detail.venue">Venue</T></span>{venueInput}</div>}
      {headerShows("address") && <label className="event-header-field" data-row="2"><span className="field-label"><T id="events.event-detail.address">Address</T></span>{textInput("address", "Address")}</label>}
      {headerShows("guestCount") && <label className="event-header-field event-header-field--narrow" data-row="2"><span className="field-label"><T id="events.event-detail.guests">Guests</T></span>{countInput("guestCount", "Guests")}</label>}
      {/* Someone who may not pick the salesperson sees it read-only (FLOW-666 AC3). */}
      {!internal && headerShows("assignedSalespersonId") && (salespersonInput || e.salespeople?.length) && <div className="event-header-field" data-row="3"><span className="field-label"><T id="events.event-detail.salespeople">Salespeople</T></span>
        {salespersonInput ?? <span className="event-header-readonly"><SalespeopleNames people={e.salespeople} /></span>}</div>}
      <label className="event-header-field event-header-field--note" data-row="3"><span className="field-label"><T id="events.event-detail.time-note">Time note</T></span>
        <input aria-label="Time note" maxLength={200} value={draft.timeNote ?? ""} onChange={(event) => set("timeNote", event.target.value)} /></label>
    </div>
  ) : (
    <ul className="event-header-line record-dot-line" aria-label="Event basics">
      <li><Calendar size={15} aria-hidden />{e.dateTbd ? <T id="events.event-detail.no-date-yet">No date yet</T> : formatBusinessWeekdayDate(e.date)}</li>
      {!e.dateTbd && <li><Clock size={15} aria-hidden />{time(e.startTime)}{e.endTime && <>{" – "}{time(e.endTime)}</>}{e.timeNote && <span className="event-time-note">{"·\u00a0"}{e.timeNote}</span>}</li>}
      {(e.venue || e.address) && <li><MapPin size={15} aria-hidden />{[e.venue?.name, e.address].filter(Boolean).join(", ")}</li>}
      {e.guestCount !== null && <li><Users size={15} aria-hidden /><Plural id="events.event-detail.guests-count" count={e.guestCount} one="{count} guest" other="{count} guests" /></li>}
      {Boolean(e.salespeople?.length) && !internal && <li><SalespeopleNames people={e.salespeople} /></li>}
    </ul>
  );
  const editErrors = editError && draft && (!draft.title.trim() || !draft.date || !draft.startTime);
  // FLOW-848: Canva designs is listed in Cards even on an event with no design
  // tagged, greyed: it shows only once one is.
  const unavailableCards = can("marketing.read") && designs.data && !designs.data.length ? ["canva-designs"] : [];
  const counts = cards.data ? cardCounts(cards.data, visibleIds, unavailableCards) : null;
  const showCards = Boolean(cards.data?.canEdit && counts?.cards.length);
  const canArchive = canEdit && can("events.write");
  const archive = async (archived: boolean) => {
    setStatusError("");
    try {
      if (archived && !(await confirmArchive(e.title))) return;
      setEvent(await eventsApi.setArchived(e.id, archived));
    } catch (cause) {
      setStatusError((cause as Error).message);
    }
  };
  return (
    <>
      {back}
      <div className="record-heading record-page-heading event-page-heading" data-editing={editing || undefined}>
      <PageHeader pageKey="events.detail"
        eyebrowAside={editing && <T id="events.event-detail.editing">{" · Editing"}</T>}
        title={draft
          ? <input className="record-title-input" aria-label="Event name" value={draft.title} maxLength={200} required
              aria-invalid={Boolean(editErrors && !draft.title.trim()) || undefined}
              onChange={(event) => set("title", event.target.value)} />
          : e.title}
        titleAside={statusBand}
        recordName={internal ? <T id="events.event-detail.internal-event">Internal event</T> : undefined}
        belowTitle={<>{headerLine}{editErrors && <p className="error-message" role="alert">{requiredText}</p>}
          {/* FLOW-850: the two switches share one row under the form. */}
          {draft && <div className="event-header-switches">
            {/* FLOW-776: Edit can turn Internal on or off; on asks first when it archives anything. */}
            <InternalSwitch checked={Boolean(draft.internal)}
              onChange={(next) => setDraft((current) => (current ? { ...current, internal: next, ...(next && { clientId: "", pocContactId: null }) } : current))} />
            {/* FLOW-790: lists the event on Marketing › Events and shows its Poster card. */}
            <MarketingSwitch checked={Boolean(draft.marketing)} onChange={(next) => set("marketing", next)} />
          </div>}</>}>
        {/* The record header rule: Edit, Documents and More (Operations, Photos
            and videos, Email, Cards, then Archive or Restore). FLOW-694: one
            Edit for the page; Cancel and Save changes take its place while
            editing, and Documents and More stay. */}
        <RecordHeaderActions
          edit={canEdit && <LayoutItem id="events.detail.edit" name="Edit">
            {editing ? (
              <span className="page-actions">
                <Button variant="outline" onClick={() => void cancelEditing()}><T id="events.event-detail.cancel">Cancel</T></Button>
                <Button disabled={saving} onClick={() => void saveEditing()}><T id="events.event-detail.save-changes">Save changes</T></Button>
              </span>
            ) : (
              <Button onClick={startEditing}><Pencil size={14} aria-hidden /><T id="events.event-detail.edit">Edit</T></Button>
            )}
          </LayoutItem>}
          documents={<EventDocsMenu eventId={e.id} />}
          more={[
            { id: "operations", kind: "navigate", label: <T id="events.navigation.operations">Operations</T>, text: "Operations",
              onSelect: () => navigate(`/events/${id}/operations`) },
            // FLOW-789: this event's album in the content library.
            !editing && { id: "photos-and-videos", kind: "navigate", label: <T id="events.event-detail.photos-and-videos">Photos and videos</T>,
              text: "Photos and videos", onSelect: () => navigate(`/marketing?album=${encodeURIComponent(eventAlbumId(e.id))}`) },
            // FLOW-807: draft an email to the client from a template.
            !editing && !internal && can(emailPermission({ eventId: e.id })) && { id: "email", label: <T id="email-draft.open">Email</T>,
              text: "Email", onSelect: () => setEmailing(true) },
            showCards && counts && { id: "cards", kind: "cards", text: `Cards · ${counts.shown.length} of ${counts.available.length}`,
              label: <T id="events.event-cards-menu.summary" values={{ shown: counts.shown.length, total: counts.available.length }}>{"Cards · {shown} of {total}"}</T>,
              onSelect: () => setCardsOpen(true) },
            // FLOW-667: Archive (Restore once archived).
            canArchive && (e.archivedAt
              ? { id: "restore", kind: "restore", label: <T id="events.event-detail.restore">Restore</T>, text: "Restore", onSelect: () => archive(false) }
              : { id: "archive", kind: "destructive", label: <T id="events.event-detail.archive">Archive</T>, text: "Archive", onSelect: () => archive(true) }),
          ]}
          moreExtra={<>
            {cardsOpen && cards.data && <EventCardsMenu eventId={e.id} state={cards.data} visibleIds={visibleIds} unavailable={unavailableCards}
              onChange={(next) => cards.replace(next)} onClose={() => setCardsOpen(false)} />}
            {emailing && <EmailDraftCard target={{ eventId: e.id }} onClose={() => setEmailing(false)} />}
          </>}
        />
      </PageHeader>

      </div>
      <ErrorText message={editError} />
      {editing && <UnsavedLeaveGuard dirty={dirty} />}
      {/* FLOW-718: the page's one Edit also edits This record cards (FLOW-388),
          which the ops page's Edit did before it went. */}
      <RecordEditing source="events" editor={editor}>
      <RecordPageLayout pageKey="events.detail">
      <PageGrid
        pageKey="events.detail"
        columns={{ columns: [["event-details", "proposal", "kitchen-menu", "drinks", "production", "payments"], ["client", "event-notes", "venue", "poster", "canva-designs", "influencers", "staff", "rental-pull-list", "bar-pull-list", "misc-pull-list"]], above: ["at-a-glance"], weights: [2, 1] }}
        record={{ source: "events", id: e.id, row: e as unknown as Record<string, unknown> }}
        // The hub's sections, as block ids (FLOW-277 key manifest).
        blockIds={["at-a-glance", "venue", "event-details", "event-notes", "client", "proposal", "payments", "rental-pull-list", "bar-pull-list", "misc-pull-list", "kitchen-menu", "drinks", "production", "staff", "poster", "canva-designs", "influencers"]}
        hiddenHere={hiddenHere}
        onVisibleIds={setVisibleIds}
      >
        {<Block id="at-a-glance" name="At a glance" h={4}><EventGlance event={e} /></Block>}
        {<Block id="venue" name="Venue" h={2}><FoldableSections defaultOpen={false}><Section title={<T id="events.event-detail.venue">Venue</T>}>
          {e.venue ? <RecordBubble kind="venue" id={e.venue.id}>{e.venue.name}</RecordBubble> : <T id="events.event-detail.no-venue">No venue</T>}
          <p>{e.address || notSet}</p>
        </Section></FoldableSections></Block>}
        {/* FLOW-790: the poster of an event on Marketing › Events (hidden by default elsewhere; the Cards menu shows it). */}
        {<Block id="poster" name="Poster" h={4}><PosterCard event={e} onChanged={setEvent} canEdit={canEdit || can("marketing.write")} /></Block>}
        {Boolean(designs.data?.length) && <Block id="canva-designs" name="Canva designs" h={4}><CanvaDesignsCard eventId={e.id} /></Block>}
        {/* FLOW-784: who was tagged on this event; Marketing readers see it, writers tag.
            FLOW-848: shown on marketing events and events with someone tagged
            unless the event's Cards say otherwise (hiddenCardsOf). */}
        {can("marketing.read") && <Block id="influencers" name="Influencers" h={4}><EventInfluencersCard eventId={e.id} /></Block>}
        {sections.filter((section) => ["details", "client", "proposal", "payments", "pull_list", "kitchen_menu", "production", "staff"].includes(section)).flatMap((section) => section === "details"
          ? detailBlocks.map((block) => (
            <Block key={block.id} id={block.id} name={block.name} h={block.h}>
              <div className="event-hub-section" data-hub-section={block.id === "event-details" ? "details" : block.id.replace(/-/g, "_")}>
                <FoldableSections defaultOpen={block.open}>{block.render()}</FoldableSections>
              </div>
            </Block>
          ))
          // FLOW-489: the pull list is three cards, one per list.
          : section === "pull_list"
          ? pullListKeys.filter((key) => pulls.error || pulls.data?.lists.some((each) => each.list === key)).map((key) => (
            <Block key={pullListCards[key]} id={pullListCards[key]} name={pullListLabels[key]} h={2}>
              <div className="event-hub-section" data-hub-section="pull_list" data-pull-list={key}>
                <FoldableSections defaultOpen={false}>
                  <EventPullListSection key={`${key}:${e.id}`} event={e} list={key} />
                </FoldableSections>
              </div>
            </Block>
          ))
          : render[section] ? [
            <Block key={section} id={section.replace(/_/g, "-")} name={hubSectionNames[section]} h={openByDefault.has(section) ? 6 : 2}>
              <div className="event-hub-section" data-hub-section={section}>
                <FoldableSections defaultOpen={openByDefault.has(section)}>{render[section]!()}</FoldableSections>
              </div>
            </Block>,
            // FLOW-487: Drinks sits with the Kitchen menu (Food & drinks).
            ...(section === "kitchen_menu" ? [
              <Block key="drinks" id="drinks" name="Drinks" h={2}>
                <div className="event-hub-section" data-hub-section="drinks">
                  <FoldableSections defaultOpen={false}><EventDrinksSection key={`drinks:${e.id}`} event={e} /></FoldableSections>
                </div>
              </Block>,
            ] : []),
          ] : [])}
      </PageGrid>
      </RecordPageLayout>
      </RecordEditing>

    </>
  );
}
