import type { ReactNode } from "react";
import type { CardConfig } from "../../../shared/layout";
import type { EventHub } from "../../../shared/event-hub";
import { menuTabs, pullTabs, type EventTabState } from "../../../shared/event-tabs";
import { BackgroundData } from "../../app/background-data";
import { PageLayoutProvider, usePageLayout } from "../../app/live-edit/layout-state";
import { usePageCards } from "../../app/live-edit/page-cards";
import { matchNavigation, pageHiddenFrom } from "../../app/navigation";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { useCardRows } from "../../components/custom-card";
import { eventsApi } from "../../services/core";
import { useCommunications } from "../common/communications";
import { useCanvaDesigns } from "../home/marketing-cards";
import { NotesCardData } from "../notes/notes-card";
import { useEventInvoices } from "../sales/invoices/invoice-status";
import { useEventTasks } from "../tasks/task-lists";
import { useEventContent } from "./event-content";
import { useEventDocs } from "./event-docs";
import { useEventDrinks } from "./event-drinks";
import { useEventProfit } from "./event-financials";
import { useEventGlance } from "./event-glance";
import { useEventInfluencers } from "./event-influencers";
import { useEventPayments } from "./event-payments";
import { useEventFood } from "./event-preparation";
import { usePullListTab } from "./event-pull-list";
import { useEventPullLists } from "./pull-sections";
import { useEventStaffing } from "./event-staff";
import { useEventTimeline } from "./event-timeline";
import { useEventFileNames, usePoster } from "./poster-card";

// Loads what an event's two pages show, and watches it, without drawing
// anything. Each part calls the hook its card calls, so the card finds its data
// there. A load that fails says nothing: the page asks again when it opens. A card
// added to either page gets its part here.

export function EventPagesData({ eventId }: { eventId: string }) {
  return <BackgroundData.Provider value={true}><BothPages eventId={eventId} /></BackgroundData.Provider>;
}

function BothPages({ eventId }: { eventId: string }) {
  const hub = useResource(["event-hub", eventId], () => eventsApi.hub(eventId));
  const { actor } = usePermissions();
  const opens = (path: string) => {
    const match = matchNavigation(path);
    return !match || !pageHiddenFrom(match, actor);
  };
  if (!hub.data) return null;
  return <>
    {opens(`/events/${eventId}`) && <EventPageData hub={hub.data} />}
    {opens(`/events/${eventId}/operations`) && <OperationsPageData hub={hub.data} />}
  </>;
}

// The page's layout, the cards an Admin added to it, and the code's own cards it shows.
function PageCards({ pageKey, hub, hiddenHere, children }: {
  pageKey: string;
  hub: EventHub;
  hiddenHere?: ReadonlySet<string>;
  children: (has: (id: string) => boolean) => ReactNode;
}) {
  const record = { source: "events" as const, id: hub.event.id, row: hub.event as unknown as Record<string, unknown> };
  const { layout, ready, cards, has } = usePageCards(pageKey, record, hiddenHere);
  if (!ready) return null;
  return <PageLayoutProvider value={layout}>
    {cards.map(({ id, card }) => <CardRows key={id} id={id} card={card} pageKey={pageKey} eventId={hub.event.id} />)}
    {children(has)}
  </PageLayoutProvider>;
}
function CardRows({ id, card, pageKey, eventId }: { id: string; card: CardConfig; pageKey: string; eventId: string }) {
  useCardRows(card, id, pageKey, { source: "events", id: eventId });
  return null;
}

function EventPageData({ hub }: { hub: EventHub }) {
  const { event, sections } = hub;
  const { can } = usePermissions();
  const cards = useResource(["event-cards", event.id], () => eventsApi.cards(event.id));
  useCanvaDesigns({ eventId: event.id }, can("marketing.read"));
  useEventDocs(event.id);
  if (!cards.data) return null;
  const { hidden, tabs } = cards.data;
  return <PageCards pageKey="events.detail" hub={hub} hiddenHere={new Set(hidden)}>{(has) => <>
    {has("at-a-glance") && <GlanceData hub={hub} />}
    {has("event-notes") && sections.includes("details") && <NotesCardData place={{ kind: "event", key: event.id }} />}
    {has("kitchen-menu") && sections.includes("kitchen_menu") && <MenuData eventId={event.id} tabs={tabs} />}
    {has("staff") && sections.includes("staff") && <StaffingData eventId={event.id} />}
    {has("pull-list") && sections.includes("pull_list") && <PullListData eventId={event.id} tabs={tabs} />}
    {has("poster") && <PosterData eventId={event.id} posterId={event.posterAttachmentId ?? null} />}
    {has("influencers") && can("marketing.read") && <InfluencersData eventId={event.id} />}
    {has("financials") && sections.includes("details") && !event.internal && <>
      <InvoicesData eventId={event.id} />
      {sections.includes("financials") && event.status === "finished" && <ProfitData eventId={event.id} />}
      {sections.includes("payments") && <PaymentsData eventId={event.id} />}
    </>}
  </>}</PageCards>;
}

function OperationsPageData({ hub }: { hub: EventHub }) {
  const { event, sections } = hub;
  const { can } = usePermissions();
  return <PageCards pageKey="events.operations" hub={hub}>{(has) => <>
    {has("at-a-glance") && <GlanceData hub={hub} />}
    {has("event-notes") && sections.includes("details") && <NotesCardData place={{ kind: "event", key: event.id }} />}
    {has("communication-log") && sections.includes("details") && can("clients.read") && <CommunicationsData eventId={event.id} />}
    {has("tasks") && sections.includes("tasks") && <TasksData hub={hub} />}
    {has("timeline") && sections.includes("timeline") && <TimelineData eventId={event.id} />}
    {has("files") && sections.includes("files") && <ContentData eventId={event.id} />}
  </>}</PageCards>;
}

type Of = { eventId: string };
const GlanceData = ({ hub }: { hub: EventHub }) => {
  useEventGlance(hub.event);
  useEventDocs(hub.event.id);
  return null;
};
// Each card opens on the first tab the event has.
const firstOn = <Tab extends string>(order: readonly Tab[], tabs: readonly EventTabState[]) =>
  order.find((tab) => tabs.some((state) => state.tab === tab && state.on));
const MenuData = ({ eventId, tabs }: Of & { tabs: readonly EventTabState[] }) => {
  const first = firstOn(menuTabs, tabs);
  return first === "food" ? <FoodData eventId={eventId} /> : first === "drinks" ? <DrinksData eventId={eventId} /> : null;
};
// A person who isn't an Admin is sent only the lists they pull.
const PullListData = ({ eventId, tabs }: Of & { tabs: readonly EventTabState[] }) => {
  const sent = useEventPullLists(eventId).data?.lists;
  const first = firstOn(pullTabs, tabs.filter((state) => sent?.some((each) => each.list === state.tab)));
  return first ? <PullTabData eventId={eventId} tab={first} /> : null;
};
const PullTabData = ({ eventId, tab }: Of & { tab: (typeof pullTabs)[number] }) => { usePullListTab(eventId, tab); return null; };
const FoodData = ({ eventId }: Of) => { useEventFood(eventId); return null; };
const DrinksData = ({ eventId }: Of) => { useEventDrinks(eventId); return null; };
const StaffingData = ({ eventId }: Of) => { useEventStaffing(eventId); return null; };
const PosterData = ({ eventId, posterId }: Of & { posterId: string | null }) => {
  useEventFileNames(eventId);
  usePoster(posterId);
  return null;
};
const InfluencersData = ({ eventId }: Of) => { useEventInfluencers(eventId); return null; };
const InvoicesData = ({ eventId }: Of) => { useEventInvoices(eventId); return null; };
const ProfitData = ({ eventId }: Of) => { useEventProfit(eventId); return null; };
const PaymentsData = ({ eventId }: Of) => { useEventPayments(eventId); return null; };
const CommunicationsData = ({ eventId }: Of) => { useCommunications({ eventId }); return null; };
const TasksData = ({ hub }: { hub: EventHub }) => { useEventTasks(hub.event); return null; };
// The Timeline card's parts have a layout of their own.
const TimelineData = ({ eventId }: Of) => { useEventTimeline(eventId); usePageLayout("events.timeline", [], null); return null; };
const ContentData = ({ eventId }: Of) => { useEventContent(eventId); return null; };
