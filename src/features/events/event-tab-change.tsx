import { eventTabLabels, type EventTab } from "../../../shared/event-tabs";
import { LabelT, Plural, T } from "../../app/copy";
import { queryClient } from "../../app/queryClient";
import { confirmDialog } from "../../components/shared/dialog";
import { eventsApi } from "../../services/core";

// Adding a tab of the Menu or Pull List card to an event and removing it, for
// every place that offers it: the cards (event-tabs.tsx) and the action bar's
// pin menu. Kept apart from the cards, so the bar on every page stays light.

export const EventTabName = ({ tab }: { tab: EventTab }) => (
  <LabelT id="labels.event-tab" value={tab}>{eventTabLabels[tab]}</LabelT>
);

// Asks once when the tab has rows, counted now. False: the person kept it.
export async function confirmRemoveTab(eventId: string, tab: EventTab): Promise<boolean> {
  const rows = (await eventsApi.cards(eventId)).tabs.find((state) => state.tab === tab)?.rows ?? 0;
  if (!rows) return true;
  const name = <EventTabName tab={tab} />;
  return confirmDialog({
    title: <T id="event-tabs.remove.title" values={{ tab: name }}>{"Remove {tab} from this event?"}</T>,
    body: <Plural id="event-tabs.remove.body" count={rows} values={{ tab: name }}
      one="Its {count} row is hidden and kept: add {tab} back to see it again. Once the event is Finished, a removed tab's rows are deleted for good."
      other="Its {count} rows are hidden and kept: add {tab} back to see them again. Once the event is Finished, a removed tab's rows are deleted for good." />,
    confirmLabel: <T id="event-tabs.remove.confirm">Remove</T>,
    tone: "danger",
  });
}

// Everything read from the tabs' rows, some of it on the page: loads again once
// a tab was added or removed.
export const reloadTabRows = (eventId: string) =>
  Promise.all(["event-kitchen-menu", "event-drinks", "event-pull-list"].map((key) =>
    queryClient.invalidateQueries({ queryKey: [key, eventId] })));
