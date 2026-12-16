import { RecordLoadError } from "../../components/shared";
import { PageHeader } from "../../components/shared";
import { discardChanges } from "../../components/shared/dialog";
import { TrailBackLink } from "../../app/navigation-trail";
import { usePermissions } from "../../app/permissions";
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Pencil } from "lucide-react";
import { eventStatusSchema, pastEventStatuses, type FlowEvent } from "../../../shared/core-records";
import { eventsApi } from "../../services/core";
import { eventStaffApi } from "../../services/event-staff";
import { useResource } from "../../app/useResource";
import { Button, Section, FoldableSections, LoadingSkeleton, ErrorText, UnsavedLeaveGuard } from "../../components/shared";
import { Attachments } from "../common/attachments";
import { CommunicationLog } from "../common/communications";
import { EventInventoryCard, type InventoryCard } from "./event-planning";
import { EventTruckSection } from "./event-trucks";
import { EventCloseoutSection } from "./event-closeout";
import { EventBeoTile } from "../beo/event-beo";
import { EventTimelineSection } from "./event-timeline";
import { EventTasksSection } from "../tasks/task-lists";
import { EventHistorySection } from "./event-activity";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordEditing } from "../../app/live-edit/record-editing";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { EventDocsMenu } from "./event-docs";
import { legacyProposalRedirect } from "../../../shared/proposals";
import { StatusPill, StatusSelect } from "../../components/ui/status-pill";
import { EventNotesBody } from "./event-notes";
import { askStatusReason, InternalTag, statusOptionsFor } from "./internal-event";
import type { PaymentMethod } from "../../../shared/payments";
import { useLeadCards } from "../leads/lead-cards";
import { leadsApi } from "../../services/leads";
import { useUnsentCheck } from "./unsent-check";
import "./event-detail.css";

// The event hub: one page per event with a section for each part of it.
// The operations page in day-of order. The event's own facts and
// their Edit live on the event page; this page has the day's work.

// The Inventory section is three blocks, one per card.
const inventoryBlocks: { id: string; name: string; card: InventoryCard }[] = [
  { id: "equipment-holds", name: "Equipment holds", card: "holds" },
  { id: "rental-requests", name: "Vendor rental requests", card: "rentals" },
  { id: "consumable-needs", name: "Consumable needs", card: "needs" },
];

// A booked event (Closed or later) folds its lead cards into one
// Lead card at the end; before that they come first.
const booked = (event: FlowEvent) => (pastEventStatuses as readonly string[]).includes(event.status);

// How many of the event's staff slots are filled; the roster itself
// is the event page's Staffing card.
function StaffingTile({ event }: { event: FlowEvent }) {
  const roster = useResource(["event-roster", event.id], () => eventStaffApi.roster(event.id));
  const slots = roster.data?.shifts.flatMap((shift) => shift.slots) ?? [];
  const filled = slots.filter((slot) => slot.assignee).length;
  return (
    <Section title={<T id="events.operations.staffing">Staffing</T>}
      action={<Link to={`/events/${event.id}?tab=staff`}><T id="events.operations.open-staffing">Open staffing</T></Link>}>
      {roster.error ? <ErrorText message={roster.error} />
        : !roster.data ? <LoadingSkeleton />
        : slots.length ? <p><T id="events.operations.staffing-filled" values={{ filled, total: slots.length }}>{"{filled} of {total} filled"}</T></p>
        : <p className="muted"><T id="events.operations.none-yet">None yet</T></p>}
    </Section>
  );
}

// The API decides which sections the user may see; a section whose module doesn't
// exist yet is never listed.
export function EventOperationsPage() {
  const { id = "" } = useParams();
  const permissions = usePermissions();
  const hub = useResource(
    ["event-hub", id],
    () => eventsApi.hub(id),
  );
  // Edit lead turns the lead cards' fields into inputs,
  // saved together. The event's own fields are edited on the event page.
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [statusError, setStatusError] = useState("");
  const unsent = useUnsentCheck();
  // Editing belongs to one event: opening another leaves it.
  const [editingFor, setEditingFor] = useState(id);
  if (editingFor !== id) {
    setEditingFor(id);
    setEditing(false);
  }
  // ?tab=<card> (Leads › Payment, the Docs card's Payment link) scrolls to that
  // card once the page has loaded.
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const loaded = Boolean(hub.data);
  useEffect(() => {
    if (!tab || !loaded) return;
    const section = document.querySelector(`[data-hub-section="${CSS.escape(tab.replace(/-/g, "_"))}"]`);
    section?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    section?.scrollIntoView({ block: "start" });
  }, [tab, loaded]);
  // The cards of the event's lead, for those who may see leads.
  const leadId = hub.data?.event.leadId ?? "";
  const leadRecord = useResource(["leads", leadId], () => leadsApi.get(leadId), { enabled: Boolean(leadId) && permissions.can("leads.read") });
  const lead = useLeadCards(leadRecord.data, {
    onSaved: (next) => { leadRecord.replace(next); hub.reload(); },
    reload: leadRecord.reload,
    pageEditing: editing,
  });
  const back = (
    <TrailBackLink to="/production">
      <T id="events.operations.back">← Production</T>
    </TrailBackLink>
  );
  // An old link to the proposal drawer (?proposal=<id>) lands on
  // the proposal's own page.
  const legacyProposal = legacyProposalRedirect(`?${params.toString()}`);
  if (legacyProposal) return <Navigate to={legacyProposal} replace />;
  // An address that names a lead opens the lead's page.
  if (hub.errorLeadId) return <Navigate to={`/leads/${hub.errorLeadId}`} replace />;
  // A 403 is the no-access page; other errors keep the error line.
  if (hub.error)
    return <RecordLoadError load={hub} backTo="/production" trail={back}
      title={<T id="events.operations.no-access">You can't open this event</T>} />;
  if (!hub.data) return <LoadingSkeleton />;
  const { event: e, sections, canEdit, canChangeStatus } = hub.data;
  const setEvent = (event: FlowEvent) => hub.replace({ ...hub.data!, event });
  const dirty = editing && Boolean(lead?.edit.dirty);
  const canEditLead = Boolean(lead && permissions.can("leads.update"));
  const cancelEditing = async () => {
    if (dirty && !(await discardChanges())) return;
    setEditing(false);
  };
  // A failure shows on the Lead contact card and keeps Edit lead open.
  const saveEditing = async () => {
    setSaving(true);
    try {
      await lead?.edit.save();
      setEditing(false);
      hub.reload();
    } catch {
      hub.reload();
    } finally {
      setSaving(false);
    }
  };
  // The header matches the event page's: the name, the status
  // (changed here for Admin or the event's salesperson) and Open event.
  const statusBand = (
    <div className="record-summary"><div>
      <div className="record-heading-meta">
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
              // A record marked Lost keeps why (the lead's lost reason).
              // It asks to confirm; the reason is optional.
              // An internal event's Canceled asks with no reason box.
              const reason = await askStatusReason(e, status);
              if (reason === null) return;
              const save = async ({ paymentMethod }: { paymentMethod?: PaymentMethod | null }) => {
                try {
                  setEvent(await eventsApi.setStatus(e.id, { status, reason, paymentMethod }));
                } catch (cause) {
                  setStatusError((cause as Error).message);
                }
              };
              // P Sent or Closed before the proposal is sent or
              // the contract signed asks first (never for an internal event).
              // Closing asks for an optional payment method.
              if (e.internal) await save({});
              else await unsent.check(e.id, status, save);
            }}
          />
        ) : (
          <StatusPill status={e.status} internal={Boolean(e.internal)} />
        )}
        {/* the record's warnings, a triangle right of the status. */}
        {!e.internal && lead?.warnings}
        {e.internal && <InternalTag />}
        {e.archivedAt && <span className="badge error"><T id="events.event-detail.archived">Archived</T></span>}
      </div>
      <ErrorText message={statusError} />
      {unsent.alert}
    </div></div>
  );
  const has = (section: (typeof sections)[number]) => sections.includes(section);
  // The lead cards, for those who may see leads: separate cards first while
  // the record is a lead, one folded Lead card at the end once booked.
  const early = lead && !booked(e) ? lead : null;
  const late = lead && booked(e) ? lead : null;
  // The day-of order. Notes are read here and edited on the event page.
  type Card = { id: string; name: string; section: string; open: boolean; w?: number; body: ReactNode };
  const cards = (list: (Card | false)[]) => list.filter((each): each is Card => Boolean(each));
  const before = cards([
    has("details") && { id: "event-notes", name: "Notes", section: "event_notes", open: true, w: 6, body: (
      <Section title={<T id="events.event-detail.notes">Notes</T>}>
        {/* the notes are one part of the card, restyled or moved as one. */}
        <LayoutItem id="events.event-detail.notes-body" name="Notes body"><div className="event-notes-body">
          <EventNotesBody notes={e.eventNotes} editing={false} onChange={() => undefined} />
        </div></LayoutItem>
      </Section>
    ) },
    // The BEO as a tile; the document is on the BEO's own page.
    has("beo") && { id: "beo", name: "BEO", section: "beo", open: true, w: 6, body: <EventBeoTile key={`beo:${e.id}`} event={e} /> },
    has("staff") && { id: "staffing", name: "Staffing", section: "staffing", open: true, body: <StaffingTile key={`staffing:${e.id}`} event={e} /> },
    has("tasks") && { id: "tasks", name: "Tasks", section: "tasks", open: true, body: <EventTasksSection key={`tasks:${e.id}`} event={e} /> },
    has("timeline") && { id: "timeline", name: "Timeline", section: "timeline", open: false, body: <EventTimelineSection key={`timeline:${e.id}`} event={e} /> },
  ]);
  const after = cards([
    has("trucks") && { id: "trucks", name: "Trucks", section: "trucks", open: false, body: <EventTruckSection key={`trucks:${e.id}`} event={e} /> },
    has("closeout") && { id: "closeout", name: "Closeout", section: "closeout", open: false, body: <EventCloseoutSection key={`closeout:${e.id}`} event={e} /> },
    has("files") && { id: "files", name: "Files", section: "files", open: false, body: <Attachments key="files" recordType="event" recordId={e.id} title="Event files" /> },
    // Its clients.read gate stays: without it the block isn't rendered.
    has("details") && permissions.can("clients.read") && { id: "communication-log", name: "Communication log", section: "communication_log", open: false, body: <CommunicationLog target={{ eventId: e.id }} /> },
    // A status change reloads the status history too.
    has("history") && { id: "history", name: "History", section: "history", open: false, body: <EventHistorySection key={`history:${e.id}`} eventId={e.id} version={`${e.updatedAt}:${e.status}`} internal={e.internal} /> },
  ]);
  const inventory = has("inventory") ? inventoryBlocks : [];
  return (
    <>
      {back}
      <div className="record-heading record-page-heading event-page-heading">
      <PageHeader pageKey="events.operations" titleAside={statusBand} title={e.title}>
        {/* The record header rule: Edit (the lead cards, for leads.update),
            Documents and More › Open event. */}
        <RecordHeaderActions
          edit={canEditLead && <LayoutItem id="events.operations.edit-lead" name="Edit">
            {editing ? (
              <span className="page-actions">
                <Button variant="outline" onClick={() => void cancelEditing()}><T id="events.event-detail.cancel">Cancel</T></Button>
                <Button disabled={saving} onClick={() => void saveEditing()}><T id="events.event-detail.save">Save</T></Button>
              </span>
            ) : (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil size={14} aria-hidden />
                <T id="events.operations.edit">Edit</T>
              </Button>
            )}
          </LayoutItem>}
          documents={<EventDocsMenu eventId={e.id} />}
          more={[{ id: "open-event", kind: "navigate", label: <T id="events.operations.open-event">Open event</T>, text: "Open event",
            onSelect: () => navigate(`/events/${id}`) }]}
        />
      </PageHeader>
      </div>
      {editing && <UnsavedLeaveGuard dirty={dirty} />}
      <RecordEditing source="events" editor={null}>
      <PageGrid
        pageKey="events.operations"
        record={{ source: "events", id: e.id, row: e as unknown as Record<string, unknown> }}
        // The hub's sections, as block ids (key manifest).
        blockIds={["lead-duplicates", "lead-contact", "lead-source", "lead-assignment", "lead-notes", "lead-payload", "event-notes", "beo", "staffing", "tasks", "timeline", "equipment-holds", "rental-requests", "consumable-needs", "trucks", "closeout", "files", "communication-log", "history", "lead"]}
        hiddenHere={new Set()}
      >
        {early?.duplicates && <Block id="lead-duplicates" name="Possible duplicates" h={8}>{early.duplicates}</Block>}
        {early && <Block id="lead-contact" name="Lead contact" w={6} h={10}>{early.contact}</Block>}
        {early && <Block id="lead-source" name="Lead source" w={6} h={10}>{early.source}</Block>}
        {early && <Block id="lead-assignment" name="Salesperson" w={6} h={8}>{early.assignment}</Block>}
        {early && <Block id="lead-notes" name="Lead notes" w={6} h={10}>{early.notes}</Block>}
        {early?.payload && <Block id="lead-payload" name="Raw payload" h={8}>{early.payload}</Block>}
        {before.map((each) => (
          <Block key={each.id} id={each.id} name={each.name} w={each.w} h={each.open ? 6 : 2}>
            <div className="event-hub-section" data-hub-section={each.section}>
              <FoldableSections defaultOpen={each.open}>{each.body}</FoldableSections>
            </div>
          </Block>
        ))}
        {inventory.map((block) => (
          <Block key={block.id} id={block.id} name={block.name} h={4}>
            <div className="event-hub-section" data-hub-section="inventory" data-inventory-card={block.card}>
              <FoldableSections defaultOpen>
                <EventInventoryCard key={`${block.card}:${e.id}`} event={e} canEdit={canEdit} card={block.card} />
              </FoldableSections>
            </div>
          </Block>
        ))}
        {after.map((each) => (
          <Block key={each.id} id={each.id} name={each.name} w={each.w} h={each.open ? 6 : 2}>
            <div className="event-hub-section" data-hub-section={each.section}>
              <FoldableSections defaultOpen={each.open}>{each.body}</FoldableSections>
            </div>
          </Block>
        ))}
        {late && (
          <Block id="lead" name="Lead" h={2}>
            <div className="event-hub-section" data-hub-section="lead">
              <FoldableSections defaultOpen={false}>
                <Section title={<T id="events.operations.lead">Lead</T>}
                  action={<small className="muted"><T id="events.operations.lead-summary">contact, source, salesperson, notes</T></small>}>
                  <FoldableSections defaultOpen>
                    <div className="operations-lead-cards">
                      {late.duplicates}
                      {late.contact}
                      {late.source}
                      {late.assignment}
                      {late.notes}
                      {late.payload}
                    </div>
                  </FoldableSections>
                </Section>
              </FoldableSections>
            </div>
          </Block>
        )}
      </PageGrid>
      </RecordEditing>
    </>
  );
}
