import { useId, useState } from "react";
import { Plus } from "lucide-react";
import { eventTabLabels, menuTabs, type EventTab, type EventTabState } from "../../../shared/event-tabs";
import { T, useCopy } from "../../app/copy";
import { refetchOwnSave } from "../../app/own-saves";
import { queryClient } from "../../app/queryClient";
import { showSaved } from "../../app/saved-value";
import { useResource } from "../../app/useResource";
import { ErrorText } from "../../components/shared";
import { showToast } from "../../components/shared/toast";
import { eventsApi } from "../../services/core";
import { confirmRemoveTab, EventTabName, reloadTabRows } from "../events/event-tab-change";
import { keepFocus } from "./action-bar-button";

// "On This Event" in the pin menu: Food and Drinks, each with Remove while the
// event has it and Add while it doesn't. The same change as on the event's Menu
// card, shown at once on whatever page of the event is open, then a toast with
// Undo. The menu stays open.

const cardsKey = (eventId: string) => ["event-cards", eventId] as const;

async function changeTab(eventId: string, tab: EventTab, on: boolean) {
  const tabs = await eventsApi.setTab(eventId, tab, on);
  showSaved(cardsKey(eventId), (current: object | undefined) => current && { ...current, tabs });
  // The page catches up by itself: the next press doesn't wait for it.
  void reloadTabRows(eventId);
  refetchOwnSave(queryClient, null);
}

export function PinEventTabs({ eventId, name, onAsking }: {
  eventId: string;
  name: string;
  // A question is over the menu: its presses and Esc aren't the menu's.
  onAsking: (asking: boolean) => void;
}) {
  const heading = useId();
  const cards = useResource(cardsKey(eventId), () => eventsApi.cards(eventId));
  const [busy, setBusy] = useState(false);
  const failed = useCopy("home.action-bar.tab-failed", "Couldn't change the event");
  const fail = (error: unknown) => showToast({ lead: failed, text: error instanceof Error ? error.message : undefined });
  const change = async ({ tab, on }: EventTabState) => {
    if (busy) return;
    setBusy(true);
    try {
      if (on) {
        onAsking(true);
        // The Esc that answers the question is still on its way to the menu.
        const remove = await confirmRemoveTab(eventId, tab).finally(() => window.setTimeout(() => onAsking(false)));
        if (!remove) return;
      }
      await changeTab(eventId, tab, !on);
      const label = <EventTabName tab={tab} />;
      showToast({
        check: !on,
        lead: on ? <T id="home.action-bar.tab-removed" values={{ tab: label }}>{"{tab} removed"}</T>
          : <T id="home.action-bar.tab-added" values={{ tab: label }}>{"{tab} added"}</T>,
        text: name,
        undo: () => void changeTab(eventId, tab, on).catch(fail),
      });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="pin-menu__section" role="group" aria-labelledby={heading} aria-busy={busy || cards.loading || undefined}>
      <p className="pin-menu__heading" id={heading}><T id="home.action-bar.on-this-event">On This Event</T></p>
      {menuTabs.map((tab) => {
        const state = cards.data?.tabs.find((each) => each.tab === tab);
        return (
          <div key={tab} className="pin-menu__row pin-menu__tab" data-tab={tab}>
            <span className="pin-menu__name"><EventTabName tab={tab} /></span>
            {state?.canEdit && <TabToggle state={state} onPress={() => void change(state)} />}
          </div>
        );
      })}
      <ErrorText message={cards.error} />
    </div>
  );
}

// One button for both, so the keyboard stays on it when its word changes.
function TabToggle({ state, onPress }: { state: EventTabState; onPress: () => void }) {
  const values = { tab: eventTabLabels[state.tab] };
  const remove = useCopy("home.action-bar.remove-tab", "Remove {tab}", values);
  const add = useCopy("home.action-bar.add-tab", "Add {tab}", values);
  return (
    <button type="button" role="menuitem" tabIndex={-1} aria-label={state.on ? remove : add}
      className={`pin-menu__toggle${state.on ? "" : " pin-menu__toggle--add"}`} onMouseDown={keepFocus} onClick={onPress}>
      {state.on ? <T id="event-tabs.remove">Remove</T> : <><Plus size={12} aria-hidden="true" /><T id="event-tabs.add">Add</T></>}
    </button>
  );
}
