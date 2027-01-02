import "./event-detail.css";
import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { CalendarDays } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { leadPath } from "../../../shared/leads";
import { EVENT_STOCK_CARDS_ON } from "../../../shared/event-hub";
import { operationsPage } from "../../../shared/page-layout-defaults";
import { legacyProposalRedirect } from "../../../shared/proposals";
import { eventsApi } from "../../services/core";
import { useOpenEvent } from "./open-event";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { keepTrailState, TrailBackLink } from "../../app/navigation-trail";
import { useLanding } from "../../app/open-card";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { RecordEditing } from "../../app/live-edit/record-editing";
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, FoldableSections, PageHeader, RecordLoadError, UnsavedLeaveGuard } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { refreshCards } from "../../components/custom-card";
import { CommunicationLog, followUpPerson } from "../common/communications";
import { NotesCard } from "../notes/notes-card";
import { EventTasksSection } from "../tasks/task-lists";
import { EventContentCard } from "./event-content";
import { EditingNote } from "../../components/shared/page-edit";
import { refreshEventDays, refreshRecords } from "../common/shared-details";
import { EventEditButtons, useEventEdit, useOwnSavingCards } from "./event-edit";
import { EventGlance } from "./event-glance";
import { EventStatusBand } from "./event-status";
import { EventStockCards } from "./event-stock-cards";
import { EventTimelineSection } from "./event-timeline";

// An event's Operations page, /events/:id/operations: the event page's facts and
// Edit, then its notes and conversations beside its tasks and timeline, and its
// files, photos and videos across the page.
const { columns: operationsColumns, heights } = operationsPage;

export function EventOperationsPage() {
  const { id = "" } = useParams();
  const { can } = usePermissions();
  const hub = useResource(["event-hub", id], () => eventsApi.hub(id));
  useOpenEvent(hub.data ? id : null);
  const setEvent = (event: FlowEvent) => hub.update((current) => ({ ...current, event }));
  const edit = useEventEdit({
    id,
    event: hub.data?.event,
    leadAccess: hub.data?.leadAccess,
    onChange: setEvent,
    onSaved: (saved) => {
      hub.reload();
      void refreshCards();
      refreshRecords({ clientId: saved.client?.id, leadId: saved.lead?.id ?? hub.data?.event.lead?.id });
      refreshEventDays(id);
    },
  });
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const ownSaving = useOwnSavingCards("operations", visibleIds);
  // ?tab=<card> scrolls to that card once the page has loaded.
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const loaded = Boolean(hub.data);
  useLanding(tab, loaded, () => {
    const section = document.querySelector(`[data-hub-section="${CSS.escape(tab!.replace(/-/g, "_"))}"]`);
    section?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    return section;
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
  // History opens from the event page's More menu, and Staffing is a card there.
  if (tab === "history" || tab === "activity") return <Navigate to={`/events/${id}?tab=history`} replace />;
  if (tab === "staff" || tab === "staffing") return <Navigate to={`/events/${id}?tab=staff`} replace />;
  // An address that names a lead opens the lead's page.
  if (hub.errorLeadId) return <Navigate to={leadPath(hub.errorLeadId)} replace state={keepTrailState} />;
  // An event this person may not open is the no-access page; other errors keep
  // the error line.
  if (hub.error)
    return <RecordLoadError unseen load={hub} backTo="/production" trail={back}
      title={<T id="events.operations.no-access">You can't open this event</T>} />;
  if (!hub.data) return <>{back}<RecordPlaceholder pageKey="events.operations" columns={operationsColumns} /></>;
  const { event: e, sections, canEdit, canChangeStatus } = hub.data;
  const has = (section: (typeof sections)[number]) => sections.includes(section);
  // A card, its fold and the ?tab= name it answers to.
  const card = (section: string, body: ReactNode) => (
    <div className="event-hub-section" data-hub-section={section}><FoldableSections defaultOpen>{body}</FoldableSections></div>
  );
  // The status changes beside the name, as on the event page.
  const statusBand = (
    <EventStatusBand event={e} canChangeStatus={canChangeStatus} internal={edit.internal}
      onSaved={(saved) => {
        setEvent(saved);
        // A save from Edit after this starts from the new version.
        edit.seen(saved);
        hub.reload();
      }} />
  );
  return (
    <>
      {back}
      <div className="record-heading record-page-heading event-page-heading" data-editing={edit.editing || undefined}>
        <PageHeader pageKey="events.operations"
          eyebrowAside={edit.editing && <T id="events.event-detail.editing">{" · Editing"}</T>}
          title={edit.titleInput ?? e.title}
          titleAside={statusBand} belowTitle={edit.titleError}>
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="events.operations.edit" name="Edit"><EventEditButtons edit={edit} /></LayoutItem>}
            page={!edit.editing && <LayoutItem id="events.operations.open-event" name="Open Event">
              <Button variant="outline" asChild><Link to={`/events/${id}`}>
                <CalendarDays size={14} aria-hidden /><T id="events.operations.open-event">Open Event</T>
              </Link></Button>
            </LayoutItem>}
          />
        </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      {edit.editing && <UnsavedLeaveGuard dirty={edit.dirty} />}
      {edit.editing && <EditingNote cards={ownSaving} />}
      <RecordEditing source="events" editor={edit.editor}>
        <RecordPageLayout pageKey="events.operations">
          <PageGrid
            pageKey="events.operations"
            columns={operationsColumns}
            record={{ source: "events", id: e.id, row: e as unknown as Record<string, unknown> }}
            onVisibleIds={setVisibleIds}
          >
            <Block id="at-a-glance" name="At a Glance" h={heights["at-a-glance"]}><EventGlance event={e} edit={edit} /></Block>
            {/* The event page's notes, written on either page. */}
            {has("details") && <Block id="event-notes" name="Notes" h={heights["event-notes"]}>{card("event_notes", <NotesCard place={{ kind: "event", key: e.id }} />)}</Block>}
            {/* One log for the event and its lead, for whoever reads clients. */}
            {has("details") && can("clients.read") && <Block id="communication-log" name="Communication Log" h={heights["communication-log"]}>{card("communication_log",
              <CommunicationLog key={`communication-log:${e.id}`} target={{ eventId: e.id }} salesperson={followUpPerson(e)} />)}</Block>}
            {has("tasks") && <Block id="tasks" name="Tasks" h={heights.tasks}>{card("tasks", <EventTasksSection key={`tasks:${e.id}`} event={e} />)}</Block>}
            {has("timeline") && <Block id="timeline" name="Timeline" h={heights.timeline}>{card("timeline", <EventTimelineSection key={`timeline:${e.id}`} event={e} />)}</Block>}
            {has("files") && <Block id="files" name="Content and Files" h={heights.files}>{card("files", <EventContentCard key={`files:${e.id}`} eventId={e.id} />)}</Block>}
          </PageGrid>
          {EVENT_STOCK_CARDS_ON && <EventStockCards event={e} sections={sections} canEdit={canEdit} />}
        </RecordPageLayout>
      </RecordEditing>
    </>
  );
}
