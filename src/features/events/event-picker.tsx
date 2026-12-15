import { useState } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { eventsApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { useDebounced } from "../../app/paging";
import { FormField, ErrorText } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { T } from "../../app/copy";
import { date as eventDay } from "./event-format";

// Picks an event by searching the server as you type, for the New
// proposal and New BEO drawers. An event can be listed but not pickable, with the
// reason after its name (e.g. it already has a BEO). One searchable
// Event list; its search box asks the server, so any event can be found.
export function EventPicker({
  value,
  onChange,
  unavailable = () => null,
  optional = false,
}: {
  value: FlowEvent | null;
  onChange: (event: FlowEvent | null) => void;
  unavailable?: (event: FlowEvent) => string | null;
  // The event may be left empty ("No event"), e.g. a Canva design's.
  optional?: boolean;
}) {
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const events = useResource(
    ["events", "picker", term],
    async () => (await eventsApi.list({ search: term || undefined })).rows,
    { reference: true, keepPrevious: true },
  );
  const rows = events.data ?? [];
  const listed = value && !rows.some((event) => event.id === value.id) ? [value, ...rows] : rows;
  return (
    <>
      <ErrorText message={events.error ?? ""} />
      <FormField label={optional ? <T id="events.event-picker.event-optional">Event</T> : <T id="events.event-picker.event">Event *</T>}>
        <Dropdown
          aria-label="Event"
          searchable
          onQueryChange={setSearch}
          value={value?.id ?? ""}
          options={[
            optional
              ? { value: "", label: <T id="events.event-picker.no-event">No event</T>, text: "No event" }
              : { value: "", label: <T id="events.event-picker.choose-an-event">Choose an event</T>, text: "Choose an event" },
            ...listed.map((event) => {
              const reason = unavailable(event);
              const text = `${event.title} · ${eventDay(event.date)}${reason ? ` (${reason})` : ""}`;
              return { value: event.id, label: text, text, disabled: Boolean(reason) };
            }),
          ]}
          onValueChange={(id) => onChange(listed.find((event) => event.id === id) ?? null)}
        />
      </FormField>
    </>
  );
}
