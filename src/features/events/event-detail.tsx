/* eslint complexity: ["error", 80] -- a flat list of the event's cards, each shown by the event's state and the viewer's access. */
import { RecordPageLayout } from "../../app/live-edit/record-page";
import { EventGlance } from "./event-glance";
import "./event-detail.css";
import { keepTrailState, TrailBackLink } from "../../app/navigation-trail";
import { useLanding } from "../../app/open-card";
import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import type { FlowEvent } from "../../../shared/core-records";
import { leadPath } from "../../../shared/leads";
import type { EventTabState } from "../../../shared/event-tabs";
import { eventPage } from "../../../shared/page-layout-defaults";
import { legacyProposalRedirect } from "../../../shared/proposals";
import { eventsApi } from "../../services/core";
import { useOpenEvent } from "./open-event";
import { preparationApi } from "../../services/preparation";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordEditing } from "../../app/live-edit/record-editing";
import { Button, ErrorText, FoldableSections, LoadingSkeleton, PageHeader, RecordLoadError, UnsavedLeaveGuard } from "../../components/shared";
import { RecordPlaceholder } from "../../components/shared/record-placeholder";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { refreshCards } from "../../components/custom-card";
import { EmailDraftCard, emailPermission } from "../common/email-draft";
import { CanvaDesignsCard, useCanvaDesigns } from "../home/marketing-cards";
import { NotesCard } from "../notes/notes-card";
import { GuestRestrictionsCard, type RestrictionsDraft } from "./guest-restrictions-card";
import { cardCounts, EventCardsMenu } from "./event-cards-menu";
import { useEventDocs } from "./event-docs";
import { EditingNote } from "../../components/shared/page-edit";
import { refreshEventDays, refreshRecords } from "../common/shared-details";
import { EventEditButtons, useEventEdit, useOwnSavingCards } from "./event-edit";
import { EventHistoryDialog } from "./event-history";
import { EventFinancialsCard } from "./event-financials-card";
import { EventInfluencersCard } from "./event-influencers";
import { EventMenuCard } from "./event-menu-card";
import { EventPullListCard } from "./event-pull-list";
import { EventStaffSection } from "./event-staff";
import { EventStatusBand } from "./event-status";
import { PosterCard } from "./poster-card";
import { confirmArchive } from "./record-confirm";

// The event page, /events/:id: At a glance, then Notes and the menu beside
// Staffing and the pull lists, the marketing cards of an event that has them,
// and the money across the page.
const { columns: eventColumns, heights } = eventPage;

// ?tab= values of the Financials card, and of cards on the event's Operations page.
const moneyTabs = ["financials", "payments"];
const operationsTabs = ["timeline", "trucks", "closeout", "files", "tasks", "inventory", "planning", "preparation", "beo", "booking", "communication-log"];

// The Menu and Pull List cards wait for the tabs the event has.
const TabbedCardPending = ({ error }: { error?: string }) => (error ? <ErrorText message={error} /> : <LoadingSkeleton />);

export function EventDetail() {
  const { id = "" } = useParams();
  const hub = useResource(["event-hub", id], () => eventsApi.hub(id));
  useOpenEvent(hub.data ? id : null);
  // The cards this event shows or hides, and the ones this viewer
  // could see on the page (for the Cards menu).
  const cards = useResource(["event-cards", id], () => eventsApi.cards(id));
  // A non-Admin is sent only the pull lists they pull; with none, the page has
  // no Pull List card. Shared with the card's own load.
  const pulls = useResource(["event-pull-list", id], () => preparationApi.pullList(id), {
    enabled: Boolean(hub.data?.sections.includes("pull_list")),
  });
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  // The Cards menu, the email draft and History, opened from More.
  const [cardsOpen, setCardsOpen] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const [historyOpen, setHistoryOpen] = useState(tab === "history" || tab === "activity");
  const navigate = useNavigate();
  const { can } = usePermissions();
  // Canva designs tagged with this event (a movie poster), for
  // anyone with marketing.read; the card shows only when there are some.
  const designs = useCanvaDesigns({ eventId: id }, can("marketing.read"));
  const { creating, create, error: docError, docs, stateOf } = useEventDocs(id);
  const [statusError, setStatusError] = useState("");
  // The Guest restrictions card's own edit.
  const [restrictionsDraft, setRestrictionsDraft] = useState<RestrictionsDraft | null>(null);
  const setEvent = (event: FlowEvent) => hub.update((current) => ({ ...current, event }));
  const edit = useEventEdit({
    id,
    event: hub.data?.event,
    leadAccess: hub.data?.leadAccess,
    onChange: setEvent,
    // The client may have changed, so the whole hub reloads, and the page's
    // "This record" cards. The Marketing flag decides which cards show
    // (Poster, Influencers), so the event's cards reload too, and so do the lead
    // and the client the save may have changed.
    onSaved: (saved) => {
      hub.reload();
      cards.reload();
      void refreshCards();
      refreshRecords({ clientId: saved.client?.id, leadId: saved.lead?.id ?? hub.data?.event.lead?.id });
      refreshEventDays(id);
    },
  });
  const ownSaving = useOwnSavingCards("event", visibleIds.filter((block) => !cards.data?.hidden.includes(block)));
  // ?tab=<card> scrolls to that card once the page has loaded.
  const loaded = Boolean(hub.data);
  useLanding(tab, loaded && (cards.data ?? true), () => {
    const name = tab === "drinks" ? "kitchen_menu" : tab === "payments" ? "financials" : tab!.replace(/-/g, "_");
    const section = document.querySelector(`[data-hub-section="${CSS.escape(name)}"]`);
    section?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    return section;
  });
  const back = (
    <TrailBackLink to="/events/overview">
      <T id="events.event-detail.all-events">← All Events</T>
    </TrailBackLink>
  );
  // An old link to the proposal drawer (?proposal=<id>) lands on
  // the proposal's own page.
  const legacyProposal = legacyProposalRedirect(`?${params.toString()}`);
  if (legacyProposal) return <Navigate to={legacyProposal} replace />;
  if (tab && operationsTabs.includes(tab)) return <Navigate to={`/events/${id}/operations?${params}`} replace />;
  // An address that names a lead (an old link to a record that is a lead)
  // opens the lead's page.
  if (hub.errorLeadId) return <Navigate to={leadPath(hub.errorLeadId)} replace state={keepTrailState} />;
  // An event this person may not open is the no-access page; other errors keep
  // the error line.
  if (hub.error)
    return <RecordLoadError unseen load={hub} backTo="/events/overview" trail={back}
      title={<T id="events.event-detail.no-access">You can't open this event</T>} />;
  if (!hub.data) return <>{back}<RecordPlaceholder pageKey="events.detail" columns={eventColumns} /></>;
  const { event: e, sections, canEdit, canChangeStatus } = hub.data;
  const { editing, internal } = edit;
  const hiddenHere = new Set(cards.data?.hidden ?? []);
  if (tab && moneyTabs.includes(tab)) hiddenHere.delete("financials");
  const has = (section: (typeof sections)[number]) => sections.includes(section);
  // A tab added to or removed from the Menu or Pull List card.
  const setTabs = (tabs: EventTabState[]) => cards.update((current) => ({ ...current, tabs }));
  // A card, its fold and the ?tab= name it answers to.
  const card = (section: string, body: ReactNode) => (
    <div className="event-hub-section" data-hub-section={section}><FoldableSections defaultOpen>{body}</FoldableSections></div>
  );
  // A card or the status saved the event: a save from Edit after this starts
  // from the new version.
  const savedHere = (saved: FlowEvent) => {
    setEvent(saved);
    edit.seen(saved);
  };
  // The status changes beside the name, with or without Edit.
  const statusBand = (
    <EventStatusBand event={e} canChangeStatus={canChangeStatus} internal={internal}
      onSaved={(saved) => {
        savedHere(saved);
        // The status decides which cards the page has, and a Finished event may
        // have got its client.
        hub.reload();
      }} />
  );
  // Canva designs is listed in Cards even on an event with no design
  // tagged, greyed: it shows only once one is.
  const unavailableCards = can("marketing.read") && designs.data && !designs.data.length ? ["canva-designs"] : [];
  const showCards = Boolean(cards.data?.canEdit && cardCounts(cards.data, visibleIds, unavailableCards).cards.length);
  const archive = async (archived: boolean) => {
    setStatusError("");
    try {
      if (archived && !(await confirmArchive(e.title))) return;
      setEvent(await eventsApi.setArchived(e.id, archived));
    } catch (cause) {
      setStatusError((cause as Error).message);
    }
  };
  // Whether Marketing › Events lists the event, which decides the page's
  // marketing cards too.
  const setMarketing = async (marketing: boolean) => {
    setStatusError("");
    try {
      savedHere(await eventsApi.setMarketing(e.id, marketing));
      cards.reload();
    } catch (cause) {
      setStatusError((cause as Error).message);
    }
  };
  // The event's invoice, made on the first click by whoever may.
  const invoice = stateOf("invoice");
  const openInvoice = async () => {
    const url = docs.data?.invoice.url ?? (await create("invoice"));
    if (url) navigate(url);
  };
  return (
    <>
      {back}
      <div className="record-heading record-page-heading event-page-heading" data-editing={editing || undefined}>
        <PageHeader pageKey="events.detail"
          eyebrowAside={editing && <T id="events.event-detail.editing">{" · Editing"}</T>}
          title={edit.titleInput ?? e.title}
          titleAside={statusBand} belowTitle={edit.titleError}
          recordName={internal ? <T id="events.event-detail.internal-event">Internal Event</T> : undefined}>
          {/* One Edit for the page: Cancel and Save Changes take the place of
              every button while editing. */}
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="events.detail.edit" name="Edit">
              <EventEditButtons edit={edit} />
            </LayoutItem>}
            page={!editing && <LayoutItem id="events.detail.operations" name="Operations">
              <Button asChild variant="outline"><Link to={`/events/${id}/operations`}><T id="events.navigation.operations">Operations</T></Link></Button>
            </LayoutItem>}
            more={editing ? [] : [
              showCards && { id: "cards", kind: "cards", label: <T id="events.event-cards-menu.title">Cards</T>, text: "Cards", onSelect: () => setCardsOpen(true) },
              // Draft an email to the client.
              !internal && can(emailPermission({ eventId: e.id })) && { id: "email", label: <T id="email-draft.open">Email</T>,
                text: "Email", onSelect: () => setEmailing(true) },
              !internal && invoice !== "hidden" && { id: "invoice", label: <T id="events.docs.invoice">Invoice</T>, text: "Invoice",
                disabled: invoice === "none" || creating !== null, hint: "None yet", onSelect: openInvoice },
              // Marketing › Events lists no archived event.
              canEdit && can("events.write") && !e.archivedAt && (e.marketing
                ? { id: "marketing", label: <T id="events.event-detail.hide-from-marketing">Hide From Marketing</T>, text: "Hide From Marketing", onSelect: () => setMarketing(false) }
                : { id: "marketing", label: <T id="events.event-detail.show-on-marketing">Show on Marketing</T>, text: "Show on Marketing", onSelect: () => setMarketing(true) }),
              has("history") && { id: "history", label: <T id="event-history.title">History</T>, text: "History", onSelect: () => setHistoryOpen(true) },
              // Archive (Restore once archived).
              canEdit && can("events.write") && (e.archivedAt
                ? { id: "restore", kind: "restore", label: <T id="events.event-detail.restore">Restore</T>, text: "Restore", onSelect: () => archive(false) }
                : { id: "archive", kind: "destructive", label: <T id="events.event-detail.archive">Archive</T>, text: "Archive", onSelect: () => archive(true) }),
            ]}
            moreExtra={<>
              {cardsOpen && cards.data && <EventCardsMenu eventId={e.id} state={cards.data} visibleIds={visibleIds} unavailable={unavailableCards}
                onChange={(next) => cards.replace(next)} onClose={() => setCardsOpen(false)} />}
              {emailing && <EmailDraftCard target={{ eventId: e.id }} onClose={() => setEmailing(false)} />}
              {has("history") && <EventHistoryDialog eventId={e.id} open={historyOpen} onClose={() => setHistoryOpen(false)} />}
            </>}
          />
        </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <ErrorText message={statusError || docError} />
      {editing && <UnsavedLeaveGuard dirty={edit.dirty} />}
      {editing && <EditingNote cards={ownSaving} />}
      {/* The page's one Edit also edits the This record cards an Admin added. */}
      <RecordEditing source="events" editor={edit.editor}>
        <RecordPageLayout pageKey="events.detail">
          <PageGrid
            pageKey="events.detail"
            columns={eventColumns}
            record={{ source: "events", id: e.id, row: e as unknown as Record<string, unknown> }}
            blockIds={["at-a-glance", "event-notes", "guest-restrictions", "kitchen-menu", "staff", "pull-list", "poster", "canva-designs", "influencers", "financials"]}
            hiddenHere={hiddenHere}
            onVisibleIds={setVisibleIds}
          >
            <Block id="at-a-glance" name="At a Glance" h={heights["at-a-glance"]}><EventGlance event={e} edit={edit} /></Block>
            {/* Its notes save by themselves, apart from the page's Edit. */}
            {has("details") && <Block id="event-notes" name="Notes" h={heights["event-notes"]}>{card("event_notes", <NotesCard place={{ kind: "event", key: e.id }} />)}</Block>}
            {has("details") && <Block id="guest-restrictions" name="Guest Restrictions" h={heights["guest-restrictions"]}>{card("guest_restrictions",
              <GuestRestrictionsCard event={e} canEdit={canEdit && can("events.write")} draft={restrictionsDraft} onDraft={setRestrictionsDraft}
                onSaved={savedHere} onStale={hub.reload} />)}</Block>}
            {has("kitchen_menu") && <Block id="kitchen-menu" name="Menu" h={heights["kitchen-menu"]}>{card("kitchen_menu", cards.data
              ? <EventMenuCard key={`menu:${e.id}`} event={e} tabs={cards.data.tabs} onTabs={setTabs} first={tab === "drinks" ? "drinks" : undefined} />
              : <TabbedCardPending error={cards.error} />)}</Block>}
            {has("staff") && <Block id="staff" name="Staffing" h={heights.staff}>{card("staff", <EventStaffSection key={`staff:${e.id}`} event={e} />)}</Block>}
            {has("pull_list") && Boolean(pulls.error || pulls.data?.lists.length) && <Block id="pull-list" name="Pull List" h={heights["pull-list"]}>{card("pull_list", cards.data
              ? <EventPullListCard key={`pull-list:${e.id}`} event={e} tabs={cards.data.tabs} onTabs={setTabs} />
              : <TabbedCardPending error={cards.error} />)}</Block>}
            {/* The poster of an event on Marketing › Events (hidden by default elsewhere; the Cards menu shows it). */}
            <Block id="poster" name="Poster" h={heights.poster}><PosterCard event={e} onChanged={savedHere} canEdit={canEdit || can("marketing.write")} /></Block>
            {Boolean(designs.data?.length) && <Block id="canva-designs" name="Canva Designs" h={heights["canva-designs"]}><CanvaDesignsCard eventId={e.id} /></Block>}
            {/* Who was tagged on this event; Marketing readers see it, writers tag.
                Shown on marketing events and events with someone tagged
                unless the event's Cards say otherwise (hiddenCardsOf). */}
            {can("marketing.read") && <Block id="influencers" name="Influencers" h={heights.influencers}><EventInfluencersCard eventId={e.id} /></Block>}
            {/* An internal event takes no payment. */}
            {has("details") && !e.internal && <Block id="financials" name="Financials" h={heights.financials}>{card("financials", <EventFinancialsCard key={`financials:${e.id}`} event={e}
              sees={{ profit: has("financials"), payments: has("payments") }} canEdit={canEdit}
              onEvent={savedHere}
              onPaid={() => { if (e.status === "finished") hub.reload(); }} />)}</Block>}
          </PageGrid>
        </RecordPageLayout>
      </RecordEditing>
    </>
  );
}
