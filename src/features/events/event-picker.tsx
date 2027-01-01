import { useState, type ReactNode } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { eventsApi } from "../../services/core";
import { useResource } from "../../app/useResource";
import { useDebounced } from "../../app/paging";
import { AddField, FormField, ErrorText, PickedBubble, useInAddForm } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { T } from "../../app/copy";
import { date as eventDay } from "./event-format";
import "./event-picker.css";

// An event a form holds: one picked from the list, or one known by its id, with its
// name where the person may read it (null when they can't open the event).
export type HeldEvent = { id: string; title: string | null; date?: string };

const nameAndDay = (title: string, date: string | undefined) => (date ? `${title} · ${eventDay(date)}` : title);
const cannotOpen = <T id="events.event-picker.cannot-open">An event you can't open</T>;

// Picks an event by searching the server as you type, for the New
// proposal and New BEO drawers. An event can be listed but not pickable, with the
// reason after its name (e.g. it already has a BEO). One searchable
// Event list; its search box asks the server, so any event can be found.
// Inside an add form it is an add-form field: "Event" with the Required tag
// (unless optional), `hint` behind its ⓘ, `error` under it, and the chosen
// event as a bubble whose × clears it. An event the person can't open reads
// "An event you can't open"; they can pick another one or none.
export function EventPicker({
  value,
  onChange,
  unavailable = () => null,
  optional = false,
  id,
  hint,
  error,
}: {
  value: HeldEvent | null;
  onChange: (event: FlowEvent | null) => void;
  unavailable?: (event: FlowEvent) => string | null;
  // The event may be left empty ("No event"), e.g. a Canva design's.
  optional?: boolean;
  // The list's id, so an add form can focus it when it is missing.
  id?: string;
  hint?: ReactNode;
  error?: ReactNode;
}) {
  const inAddForm = useInAddForm();
  const [search, setSearch] = useState("");
  const term = useDebounced(search.trim());
  const events = useResource(
    ["events", "picker", term],
    async () => (await eventsApi.list({ search: term || undefined })).rows,
    { reference: true, keepPrevious: true },
  );
  const rows = events.data ?? [];
  const held = value && !rows.some((event) => event.id === value.id) ? value : null;
  const errorId = id ? `${id}-error` : undefined;
  const list = (
    <Dropdown
      id={id}
      className="event-picker__list"
      aria-label="Event"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      searchable
      onQueryChange={setSearch}
      value={value?.id ?? ""}
      options={[
        optional
          ? { value: "", label: <T id="events.event-picker.no-event">No event</T>, text: "No event" }
          : { value: "", label: <T id="events.event-picker.choose-an-event">Choose an event</T>, text: "Choose an event" },
        ...(held
          ? [{
            value: held.id,
            label: held.title === null ? cannotOpen : nameAndDay(held.title, held.date),
            text: held.title === null ? "An event you can't open" : nameAndDay(held.title, held.date),
          }]
          : []),
        ...rows.map((event) => {
          const reason = unavailable(event);
          const text = `${nameAndDay(event.title, event.date)}${reason ? ` (${reason})` : ""}`;
          return { value: event.id, label: text, text, disabled: Boolean(reason) };
        }),
      ]}
      onValueChange={(picked) => onChange(rows.find((event) => event.id === picked) ?? null)}
    />
  );
  if (inAddForm)
    return (
      <>
        <ErrorText message={events.error ?? ""} />
        <AddField label={<T id="events.event-picker.event-optional">Event</T>} required={!optional} hint={hint} error={error} errorId={errorId}>
          {value
            ? <span className="event-picker__picked"><PickedBubble kind="event" id={value.id} onRemove={() => onChange(null)}>{value.title ?? cannotOpen}</PickedBubble></span>
            : list}
        </AddField>
      </>
    );
  return (
    <>
      <ErrorText message={events.error ?? ""} />
      <FormField label={optional ? <T id="events.event-picker.event-optional">Event</T> : <T id="events.event-picker.event">Event *</T>}>
        {list}
      </FormField>
    </>
  );
}
