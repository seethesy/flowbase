import { useState } from "react";
import { Dropdown } from "../../components/ui/Dropdown";
import { ErrorText } from "../../components/shared";
import { T } from "../../app/copy";
import { eventCards, type EventCardState } from "../../../shared/event-cards";
import { eventsApi } from "../../services/core";

const ALL = "__all__";

// The "Cards" dropdown (opened from the page's More menu). Lists the cards this
// viewer could see on the page (Event details is always shown and isn't
// listed), by section; ticking or unticking one saves at once on the event, for
// everyone who opens it. Only shown to users with events.write (the API refuses
// others).
// The menu sits in the page's More menu; its "Cards · 4 of 4" item
// opens it (onClose: it closes again with its list).
export function cardCounts(state: EventCardState, visibleIds: readonly string[]) {
  const cards = eventCards.filter((card) => visibleIds.includes(card.id));
  const hidden = new Set(state.hidden);
  return { cards, hidden, shown: cards.filter((card) => !hidden.has(card.id)).map((card) => card.id) };
}

export function EventCardsMenu({
  eventId,
  state,
  visibleIds,
  onChange,
  onClose,
}: {
  eventId: string;
  state: EventCardState;
  visibleIds: readonly string[];
  onChange: (state: EventCardState) => void;
  // Given: the list opens at once and onClose runs when it closes.
  onClose?: () => void;
}) {
  const [error, setError] = useState("");
  const { cards, hidden, shown } = cardCounts(state, visibleIds);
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
  const allShown = shown.length === cards.length;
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
        summary={<T id="events.event-cards-menu.summary" values={{ shown: shown.length, total: cards.length }}>{"Cards · {shown} of {total}"}</T>}
        options={[
          { value: ALL, label: allShown ? <T id="events.event-cards-menu.deselect-all">Deselect all</T> : <T id="events.event-cards-menu.select-all">Select all</T>, text: allShown ? "Deselect all" : "Select all" },
          ...cards.map((card) => ({ value: card.id, label: card.name, text: card.name, group: card.group })),
        ]}
        onValueChange={(values) => {
          if (values.includes(ALL))
            return void save(Object.fromEntries(cards.map((card) => [card.id, !allShown])));
          const next = new Set(values);
          void save(Object.fromEntries(
            cards.filter((card) => next.has(card.id) !== !hidden.has(card.id)).map((card) => [card.id, next.has(card.id)]),
          ));
        }}
      />
      <ErrorText message={error} />
    </span>
  );
}
