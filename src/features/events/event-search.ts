import { useState } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { useCopy } from "../../app/copy";
import { usePickerRows, usePickerText } from "../../app/picker-search";
import { useResource } from "../../app/useResource";
import type { DropdownOption } from "../../components/ui/Dropdown";
import { eventsApi } from "../../services/core";
import { date as eventDay } from "./event-format";

// An event a form or a filter holds: one picked from the list, or one known by its
// id, with its name where the person may read it (null when they can't open it).
export type HeldEvent = { id: string; title: string | null; date?: string | null; dateTbd?: boolean };
export type EventSearch = ReturnType<typeof useEventSearch>;

// The events every list to pick one from offers: the coming ones first, then the
// past ones, the latest first. Typing finds any event the person may open, as the
// Events table's search does.
export function useEventSearch(enabled = true) {
  const { text, onQueryChange } = usePickerText();
  const rows = usePickerRows("events", text, (search) => eventsApi.list({ search, order: "coming" }), enabled);
  const noDate = useCopy("events.event-picker.no-date", "No date yet");
  return {
    ...rows,
    text,
    onQueryChange,
    // The listed event with this id.
    find: (id: string) => [...(rows.found ?? []), ...rows.first].find((event) => event.id === id),
    // The day a list shows beside an event's name, where it is known.
    day: (event: HeldEvent, format = eventDay) => (event.dateTbd ? noDate : event.date ? format(event.date) : null),
    // What makes a Dropdown or a MultiFilter ask here as one types.
    asks: (option: (event: FlowEvent) => DropdownOption) =>
      ({ onQueryChange, found: rows.found ? { text, options: rows.found.map(option) } : null }),
  };
}

// The chosen events of a filter, known by their ids alone, that its list doesn't
// offer by itself: each with its name, null when the person can't open it and
// undefined until that is known. `keep` remembers the ones just picked.
export function useChosenEvents(ids: readonly string[], events: EventSearch) {
  const [picked, setPicked] = useState<FlowEvent[]>([]);
  const held = ids.filter((id) => !events.first.some((event) => event.id === id));
  const unnamed = held.filter((id) => !picked.some((event) => event.id === id)).sort();
  const asked = useResource(["events", "chosen", ...unnamed], async () => (await eventsApi.list({ ids: unnamed })).rows,
    { reference: true, keepPrevious: true, enabled: events.settled && unnamed.length > 0 });
  const known = asked.errorStatus === 403 || Boolean(asked.data && !asked.refreshing);
  return {
    held: held.map((id) => ({ id, event: [...picked, ...(asked.data ?? [])].find((event) => event.id === id) ?? (known ? null : undefined) })),
    keep: (chosen: readonly string[]) => setPicked((now) => [
      ...now, ...(events.found ?? []).filter((event) => chosen.includes(event.id) && !now.some((each) => each.id === event.id)),
    ]),
  };
}
