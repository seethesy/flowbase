import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton } from "../../components/shared";
import { eventsApi } from "../../services/core";
import { GeneratePullLists, PullListPanel, usePullListTabs } from "../events/event-pull-list";
import { EventTabsRow, useCardActions } from "../events/event-tabs";
import { ActionPopup } from "./action-popup";

// The pinned event's pull lists over the page: what its Pull List card holds
// (tabs, lines, the add row, Print), with the same rules for who may do what.
export function PullListsPopup({ eventId, title, onClose }: { eventId: string; title: string; onClose: () => void }) {
  const hub = useResource(["event-hub", eventId], () => eventsApi.hub(eventId));
  const cards = useResource(["event-cards", eventId], () => eventsApi.cards(eventId));
  const { list, card } = usePullListTabs(eventId, cards.data?.tabs ?? [], (tabs) => cards.update((current) => ({ ...current, tabs })));
  const actions = useCardActions();
  const error = hub.error || cards.error;
  return (
    <ActionPopup name={<T id="home.pull-lists-popup.name">Pull Lists</T>} event={title} className="pull-lists-popup" onClose={onClose}
      aside={actions.slot}
      generate={list.data && <GeneratePullLists eventId={eventId} data={list.data} onGenerated={(next) => list.replace(next)}
        label={<T id="home.pull-lists-popup.generate">Generate Pull Lists</T>} />}>
      {error ? <ErrorText message={error} /> : !hub.data || !cards.data || !list.data ? <LoadingSkeleton /> : <>
        <EventTabsRow card={card} label="Pull List" />
        <PullListPanel event={hub.data.event} list={list} card={card} actions={actions.element} />
      </>}
    </ActionPopup>
  );
}
