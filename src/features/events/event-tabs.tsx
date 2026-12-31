import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Ellipsis, Plus } from "lucide-react";
import { eventTabLabels, type EventTab, type EventTabState } from "../../../shared/event-tabs";
import { T, useCopy } from "../../app/copy";
import { ErrorText } from "../../components/shared";
import { useTabStrip } from "../../components/shared/tab-strip";
import { Dropdown } from "../../components/ui/Dropdown";
import { eventsApi } from "../../services/core";
import { confirmRemoveTab, EventTabName, reloadTabRows } from "./event-tab-change";
import "./event-tabs.css";

// A card whose tabs an event can have or not: the Menu card's Food and Drinks,
// the Pull List card's Rentals, Bar and Misc. The card draws one Section with
// the row of tabs (EventTabsRow) above the open tab's content (EventTabPanel);
// that content puts its own buttons in the card's heading with <CardActions>.

export type CardTabs = {
  // Names the tabs and their panel, so the same tabs can be on screen twice (the
  // card, and the action bar's popup over it).
  id: string;
  eventId: string;
  // The card's tabs in order, with whether the event has each.
  states: EventTabState[];
  // The open one; null when the event has none of them.
  active: EventTab | null;
  open: (tab: EventTab) => void;
  onChange: (states: EventTabState[]) => void;
};

// The tab that is open: the one picked, else the first the event has.
export function useCardTabs({ eventId, tabs, states, onChange, first }: {
  eventId: string;
  tabs: readonly EventTab[];
  states: readonly EventTabState[];
  onChange: (states: EventTabState[]) => void;
  // The tab an address names.
  first?: EventTab;
}): CardTabs {
  const id = useId();
  const [picked, open] = useState<EventTab | undefined>(first);
  const own = tabs.flatMap((tab) => states.find((state) => state.tab === tab) ?? []);
  const on = own.filter((state) => state.on).map((state) => state.tab);
  return { id, eventId, states: own, active: on.find((tab) => tab === picked) ?? on[0] ?? null, open, onChange };
}

const tabId = (card: CardTabs, tab: EventTab) => `${card.id}-${tab}`;

// The tabs, the open one's menu (Remove) and Add, for the people who may change
// them; everyone else sees only the tabs.
export function EventTabsRow({ card, label }: { card: CardTabs; label: string }) {
  const { eventId, states, active, open, onChange } = card;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  useTabStrip(row, active ?? "");
  // How many changes saved, and how many of them the keyboard has followed.
  const [changes, setChanges] = useState(0);
  const settled = useRef(0);
  const on = states.filter((state) => state.on);
  const missing = states.filter((state) => !state.on && state.canEdit);
  const activeState = on.find((state) => state.tab === active);
  const menuLabel = useCopy("event-tabs.options.label", "{tab} Tab Options", { tab: active ? eventTabLabels[active] : "" });
  const set = async (tab: EventTab, next: boolean) => {
    setBusy(true);
    setError("");
    try {
      onChange(await eventsApi.setTab(eventId, tab, next));
      await reloadTabRows(eventId);
      if (next) open(tab);
      setChanges((count) => count + 1);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // The menu that was used goes with its tab or its choice, so the keyboard moves
  // to the open tab, or to Add when none is left.
  useEffect(() => {
    if (busy || changes === settled.current) return;
    settled.current = changes;
    const now = document.activeElement;
    if (now && now !== document.body && !row.current?.contains(now) && !now.closest("[role='alertdialog'], .fb-select-list")) return;
    row.current?.querySelector<HTMLElement>("[role='tab'][aria-selected='true'], .event-tabs__add button")?.focus({ preventScroll: true });
  }, [busy, changes]);
  const remove = async (tab: EventTab) => {
    setError("");
    try {
      if (!(await confirmRemoveTab(eventId, tab))) return;
    } catch (cause) {
      setError((cause as Error).message);
      return;
    }
    await set(tab, false);
  };
  const move = (event: KeyboardEvent, tab: EventTab) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? on.length - 1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = on[(on.findIndex((state) => state.tab === tab) + step) % on.length].tab;
    open(next);
    document.getElementById(tabId(card, next))?.focus();
  };
  // The open tab's menu sits right after it.
  const order = (place: number): CSSProperties => ({ order: place });
  return (
    <>
      <div className="event-tabs" ref={row}>
        {on.length > 0 && (
          <div role="tablist" aria-label={label} className="event-tabs__list">
            {on.map(({ tab }, index) => (
              <button key={tab} type="button" role="tab" id={tabId(card, tab)} style={order(index * 2)}
                aria-selected={tab === active} aria-controls={tab === active ? `${tabId(card, tab)}-panel` : undefined}
                tabIndex={tab === active ? 0 : -1} onClick={() => open(tab)} onKeyDown={(event) => move(event, tab)}>
                <EventTabName tab={tab} />
              </button>
            ))}
          </div>
        )}
        {activeState?.canEdit && (
          <span className="event-tabs__menu" style={order(on.indexOf(activeState) * 2 + 1)}>
            <Dropdown variant="button" aria-label={menuLabel} value="" disabled={busy} summary={<Ellipsis size={14} aria-hidden />}
              options={[{ value: "remove", label: <T id="event-tabs.remove">Remove</T>, text: "Remove", danger: true }]}
              onValueChange={() => void remove(activeState.tab)} />
          </span>
        )}
        {missing.length > 0 && (
          <span className="event-tabs__add" style={order(on.length * 2)}>
            <Dropdown variant="add" aria-label={`Add a Tab to ${label}`} value="" disabled={busy}
              summary={<><Plus size={14} aria-hidden /><T id="event-tabs.add">Add</T></>}
              options={missing.map(({ tab }) => ({ value: tab, label: <EventTabName tab={tab} />, text: eventTabLabels[tab] }))}
              onValueChange={(tab) => void set(tab as EventTab, true)} />
          </span>
        )}
      </div>
      <ErrorText message={error} />
    </>
  );
}

const ActionsSlot = createContext<HTMLElement | null>(null);

// Where the open tab's heading buttons go, and the provider its content needs.
export function useCardActions() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return { slot: <span className="event-tab-actions" ref={setSlot} />, element: slot };
}

// The open tab's buttons, drawn in the card's heading.
export function CardActions({ children }: { children: ReactNode }) {
  const slot = useContext(ActionsSlot);
  return slot && createPortal(children, slot);
}

// The open tab's content.
export function EventTabPanel({ card, actions, children }: { card: CardTabs; actions: HTMLElement | null; children: ReactNode }) {
  const tab = card.active;
  return tab && (
    <ActionsSlot.Provider value={actions}>
      <div role="tabpanel" id={`${tabId(card, tab)}-panel`} aria-labelledby={tabId(card, tab)} className="event-tab-panel" data-tab={tab}>{children}</div>
    </ActionsSlot.Provider>
  );
}
