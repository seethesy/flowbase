import { RecordPageLayout } from "../../app/live-edit/record-page";
import { EventGlance } from "./event-glance";
import "./event-detail.css";
import { TrailBackLink } from "../../app/navigation-trail";
import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Pencil } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import type { EventTabState } from "../../../shared/event-tabs";
import { eventPage } from "../../../shared/page-layout-defaults";
import { legacyProposalRedirect } from "../../../shared/proposals";
import { pullListCards, pullListKeys, pullListLabels } from "../../../shared/pull-list";
import { eventsApi } from "../../services/core";
import { preparationApi } from "../../services/preparation";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T, useCopy } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { RecordEditing } from "../../app/live-edit/record-editing";
import { Button, ErrorText, FoldableSections, LoadingSkeleton, PageHeader, RecordLoadError, RecordPlaceholder, UnsavedLeaveGuard } from "../../components/shared";
import { RecordHeaderActions } from "../../components/shared/record-header";
import { refreshCards } from "../../components/custom-card";
import { EmailDraftCard, emailPermission } from "../common/email-draft";
import { CanvaDesignsCard, useCanvaDesigns } from "../home/marketing-cards";
import { NotesCard } from "../notes/notes-card";
import { cardCounts, EventCardsMenu } from "./event-cards-menu";
import { useEventDocs } from "./event-docs";
import { useEventEdit } from "./event-edit";
import { EventHistoryDialog } from "./event-history";
import { EventFinancialsSection } from "./event-financials";
import { EventInfluencersCard } from "./event-influencers";
import { EventMenuCard } from "./event-menu-card";
import { EventPaymentsSection } from "./event-payments";
import { EventPullListSection } from "./event-preparation";
import { EventStaffSection } from "./event-staff";
import { EventStatusBand } from "./event-status";
import { PosterCard } from "./poster-card";
import { confirmArchive } from "./record-confirm";

// The event page, /events/:id: At a glance, then Notes and the menu beside
// Staffing and the pull lists, the marketing cards of an event that has them,
// and the money across the page.
const { columns: eventColumns, heights } = eventPage;

// ?tab= values of cards on the event's Operations page.
const operationsTabs = ["timeline", "trucks", "closeout", "files", "tasks", "inventory", "planning", "preparation", "beo", "booking", "communication-log"];

// The Menu card waits for the tabs the event has.
const TabbedCardPending = ({ error }: { error?: string }) => (error ? <ErrorText message={error} /> : <LoadingSkeleton />);

export function EventDetail() {
  const { id = "" } = useParams();
  const hub = useResource(["event-hub", id], () => eventsApi.hub(id));
  // The cards this event shows or hides, and the ones this viewer
  // could see on the page (for the Cards menu).
  const cards = useResource(["event-cards", id], () => eventsApi.cards(id));
  // A non-Admin is sent only the pull lists they pull, so only those
  // cards are on the page (and in the Cards menu). Shared with each card's load.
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
  const requiredText = useCopy("events.event-detail.required", "Required.");
  const setEvent = (event: FlowEvent) => hub.replace({ ...hub.data!, event });
  const edit = useEventEdit({
    id,
    event: hub.data?.event,
    onChange: setEvent,
    // The client may have changed, so the whole hub reloads, and the page's
    // "This record" cards. The Marketing flag decides which cards show
    // (Poster, Influencers), so the event's cards reload too.
    onSaved: () => {
      hub.reload();
      cards.reload();
      void refreshCards();
    },
  });
  // ?tab=<card> scrolls to that card once the page has loaded.
  const loaded = Boolean(hub.data);
  useEffect(() => {
    if (!tab || !loaded) return;
    const name = tab === "drinks" ? "kitchen_menu" : tab.replace(/-/g, "_");
    const section = document.querySelector(`[data-hub-section="${CSS.escape(name)}"]`);
    section?.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    section?.scrollIntoView({ block: "start" });
  }, [tab, loaded, cards.data]);
  const back = (
    <TrailBackLink to="/events/overview">
      <T id="events.event-detail.all-events">← All events</T>
    </TrailBackLink>
  );
  // An old link to the proposal drawer (?proposal=<id>) lands on
  // the proposal's own page.
  const legacyProposal = legacyProposalRedirect(`?${params.toString()}`);
  if (legacyProposal) return <Navigate to={legacyProposal} replace />;
  if (tab && operationsTabs.includes(tab)) return <Navigate to={`/events/${id}/operations?${params}`} replace />;
  // An address that names a lead (an old link to a record that is a lead)
  // opens the lead's page.
  if (hub.errorLeadId) return <Navigate to={`/leads/${hub.errorLeadId}`} replace />;
  // A 403 is the no-access page; other errors keep the error line.
  if (hub.error)
    return <RecordLoadError load={hub} backTo="/events/overview" trail={back}
      title={<T id="events.event-detail.no-access">You can't open this event</T>} />;
  if (!hub.data) return <>{back}<RecordPlaceholder pageKey="events.detail" columns={eventColumns} /></>;
  const { event: e, sections, canEdit, canChangeStatus } = hub.data;
  const { editing, internal } = edit;
  const hiddenHere = new Set(cards.data?.hidden ?? []);
  if (tab === "payments") hiddenHere.delete("payments");
  const has = (section: (typeof sections)[number]) => sections.includes(section);
  // A tab added to or removed from the Menu or Pull List card.
  const setTabs = (tabs: EventTabState[]) => cards.replace({ ...cards.data!, tabs });
  // A card, its fold and the ?tab= name it answers to.
  const card = (section: string, body: ReactNode) => (
    <div className="event-hub-section" data-hub-section={section}><FoldableSections defaultOpen>{body}</FoldableSections></div>
  );
  // The status changes beside the name, with or without Edit.
  const statusBand = (
    <EventStatusBand event={e} canChangeStatus={canChangeStatus} internal={internal}
      onSaved={(saved) => {
        setEvent(saved);
        // A save from Edit after this starts from the new version.
        edit.version(saved.updatedAt);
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
          titleAside={statusBand}
          recordName={internal ? <T id="events.event-detail.internal-event">Internal event</T> : undefined}
          belowTitle={edit.header && <>{edit.header}{edit.incomplete && <p className="error-message" role="alert">{requiredText}</p>}</>}>
          {/* One Edit for the page: Cancel and Save changes take its place while
              editing, and Operations and More stay. */}
          <RecordHeaderActions
            edit={canEdit && <LayoutItem id="events.detail.edit" name="Edit">
              {editing ? (
                <span className="page-actions">
                  <Button variant="outline" onClick={() => void edit.cancel()}><T id="events.event-detail.cancel">Cancel</T></Button>
                  <Button disabled={edit.saving} onClick={() => void edit.save()}><T id="events.event-detail.save-changes">Save changes</T></Button>
                </span>
              ) : (
                <Button onClick={edit.start}><Pencil size={14} aria-hidden /><T id="events.event-detail.edit">Edit</T></Button>
              )}
            </LayoutItem>}
            page={<LayoutItem id="events.detail.operations" name="Operations">
              <Button asChild variant="outline"><Link to={`/events/${id}/operations`}><T id="events.navigation.operations">Operations</T></Link></Button>
            </LayoutItem>}
            more={[
              showCards && { id: "cards", kind: "cards", label: <T id="events.event-cards-menu.title">Cards</T>, text: "Cards", onSelect: () => setCardsOpen(true) },
              // Draft an email to the client.
              !editing && !internal && can(emailPermission({ eventId: e.id })) && { id: "email", label: <T id="email-draft.open">Email</T>,
                text: "Email", onSelect: () => setEmailing(true) },
              !editing && !internal && invoice !== "hidden" && { id: "invoice", label: <T id="events.docs.invoice">Invoice</T>, text: "Invoice",
                disabled: invoice === "none" || creating !== null, hint: "None yet", onSelect: openInvoice },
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
              <EventHistoryDialog eventId={e.id} open={historyOpen} onClose={() => setHistoryOpen(false)} />
            </>}
          />
        </PageHeader>
      </div>
      <ErrorText message={edit.error} />
      <ErrorText message={statusError || docError} />
      {editing && <UnsavedLeaveGuard dirty={edit.dirty} />}
      {/* The page's one Edit also edits the This record cards an Admin added. */}
      <RecordEditing source="events" editor={edit.editor}>
        <RecordPageLayout pageKey="events.detail">
          <PageGrid
            pageKey="events.detail"
            columns={eventColumns}
            record={{ source: "events", id: e.id, row: e as unknown as Record<string, unknown> }}
            blockIds={["at-a-glance", "event-notes", "kitchen-menu", "staff", "rental-pull-list", "bar-pull-list", "misc-pull-list", "poster", "canva-designs", "influencers", "financials", "payments"]}
            hiddenHere={hiddenHere}
            onVisibleIds={setVisibleIds}
          >
            <Block id="at-a-glance" name="At a glance" h={heights["at-a-glance"]}><EventGlance event={e} /></Block>
            {/* Its notes save by themselves, apart from the page's Edit. */}
            {has("details") && <Block id="event-notes" name="Notes" h={heights["event-notes"]}>{card("event_notes", <NotesCard place={{ kind: "event", key: e.id }} />)}</Block>}
            {has("kitchen_menu") && <Block id="kitchen-menu" name="Menu" h={heights["kitchen-menu"]}>{card("kitchen_menu", cards.data
              ? <EventMenuCard key={`menu:${e.id}`} event={e} tabs={cards.data.tabs} onTabs={setTabs} first={tab === "drinks" ? "drinks" : undefined} />
              : <TabbedCardPending error={cards.error} />)}</Block>}
            {has("staff") && <Block id="staff" name="Staffing" h={heights.staff}>{card("staff", <EventStaffSection key={`staff:${e.id}`} event={e} editing={editing} />)}</Block>}
            {has("pull_list") && pullListKeys.filter((key) => pulls.error || pulls.data?.lists.some((each) => each.list === key)).map((key) => (
              <Block key={pullListCards[key]} id={pullListCards[key]} name={pullListLabels[key]} h={heights[pullListCards[key] as "rental-pull-list"]}>
                {card("pull_list", <EventPullListSection key={`${key}:${e.id}`} event={e} list={key} />)}
              </Block>
            ))}
            {/* The poster of an event on Marketing › Events (hidden by default elsewhere; the Cards menu shows it). */}
            <Block id="poster" name="Poster" h={heights.poster}><PosterCard event={e} onChanged={setEvent} canEdit={canEdit || can("marketing.write")} /></Block>
            {Boolean(designs.data?.length) && <Block id="canva-designs" name="Canva designs" h={heights["canva-designs"]}><CanvaDesignsCard eventId={e.id} /></Block>}
            {/* Who was tagged on this event; Marketing readers see it, writers tag.
                Shown on marketing events and events with someone tagged
                unless the event's Cards say otherwise (hiddenCardsOf). */}
            {can("marketing.read") && <Block id="influencers" name="Influencers" h={heights.influencers}><EventInfluencersCard eventId={e.id} /></Block>}
            {/* Leaving Finished takes the card away at once. */}
            {has("financials") && e.status === "finished" && <Block id="financials" name="Financials" h={heights.financials}>{card("financials", <EventFinancialsSection key={`financials:${e.id}`} event={e} />)}</Block>}
            {has("payments") && <Block id="payments" name="Payments" h={heights.payments}>{card("payments", <EventPaymentsSection key={`payments:${e.id}`} event={e}
              onSaved={() => { if (e.status === "finished") hub.reload(); }} />)}</Block>}
          </PageGrid>
        </RecordPageLayout>
      </RecordEditing>
    </>
  );
}
