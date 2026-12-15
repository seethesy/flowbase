import { useState } from "react";
import { Dropdown } from "../../components/ui/Dropdown";
import { ErrorText } from "../../components/shared";
import { T, useCopy } from "../../app/copy";
import { eventCards, type EventCardState } from "../../../shared/event-cards";
import { eventsApi } from "../../services/core";

const ALL = "__all__";

// FLOW-483: the "Cards" dropdown (FLOW-694: opened from the page's More menu). Lists the cards this
// viewer could see on the page (Event details is always shown and isn't
// listed), by section; ticking or unticking one saves at once on the event, for
// everyone who opens it. Only shown to users with events.write (the API refuses
// others).
// FLOW-694: the menu sits in the page's More menu; its "Cards · 4 of 4" item
// opens it (onClose: it closes again with its list).
// FLOW-848: `unavailable` cards are listed greyed with why: they can't show on
// this event now (Canva designs with no design tagged), so they can't be
// ticked and don't count.
export function cardCounts(state: EventCardState, visibleIds: readonly string[], unavailable: readonly string[] = []) {
  const cards = eventCards.filter((card) => visibleIds.includes(card.id) || unavailable.includes(card.id));
  const available = cards.filter((card) => !unavailable.includes(card.id));
  const hidden = new Set(state.hidden);
  return { cards, available, hidden, shown: available.filter((card) => !hidden.has(card.id)).map((card) => card.id) };
}

export function EventCardsMenu({
  eventId,
  state,
  visibleIds,
  unavailable = [],
  onChange,
  onClose,
}: {
  eventId: string;
  state: EventCardState;
  visibleIds: readonly string[];
  unavailable?: readonly string[];
  onChange: (state: EventCardState) => void;
  // Given: the list opens at once and onClose runs when it closes.
  onClose?: () => void;
}) {
  const [error, setError] = useState("");
  // Why a greyed card can't be ticked (FLOW-848).
  const hints: Record<string, string> = {
    "canva-designs": useCopy("events.event-cards-menu.canva-designs-hint", "Shows when a design is tagged with this event"),
  };
  const { cards, available, hidden, shown } = cardCounts(state, visibleIds, unavailable);
  if (!state.canEdit || !cards.length) return null;
  const save = async (changes: Record<string, boolean>) => {
    if (!Object.keys(changes).length) return;
    setError("");
    try {
      onChange(await eventsApi.setCards(eventId, changes));
    } catch (cause) {
      setError((cause as Error).message);
    }
  };
  const allShown = shown.length === available.length;
  return (
    <span className="event-cards-menu">
      <Dropdown
        multiple
        checkboxes
        searchable
        variant="filter"
        aria-label="Cards"
        value={shown}
        openOnMount={onClose !== undefined}
        onOpenChange={onClose && ((open) => { if (!open) onClose(); })}
        summary={<T id="events.event-cards-menu.summary" values={{ shown: shown.length, total: available.length }}>{"Cards · {shown} of {total}"}</T>}
        options={[
          { value: ALL, label: allShown ? <T id="events.event-cards-menu.deselect-all">Deselect all</T> : <T id="events.event-cards-menu.select-all">Select all</T>, text: allShown ? "Deselect all" : "Select all" },
          ...cards.map((card) => unavailable.includes(card.id)
            ? { value: card.id, text: card.name, group: card.group, disabled: true, hint: hints[card.id],
                label: <span className="event-cards-menu__unavailable">{card.name}{hints[card.id] && <small>{hints[card.id]}</small>}</span> }
            : { value: card.id, label: card.name, text: card.name, group: card.group }),
        ]}
        onValueChange={(values) => {
          if (values.includes(ALL))
            return void save(Object.fromEntries(available.map((card) => [card.id, !allShown])));
          const next = new Set(values);
          void save(Object.fromEntries(
            available.filter((card) => next.has(card.id) !== !hidden.has(card.id)).map((card) => [card.id, next.has(card.id)]),
          ));
        }}
      />
      <ErrorText message={error} />
    </span>
  );
}
