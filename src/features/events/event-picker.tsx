import type { ReactNode } from "react";
import type { FlowEvent } from "../../../shared/core-records";
import { AddField, FormField, ErrorText, PickedBubble, useInAddForm } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import { T } from "../../app/copy";
import { useEventSearch, type HeldEvent } from "./event-search";
import "./event-picker.css";

const cannotOpen = <T id="events.event-picker.cannot-open">An event you can't open</T>;

// Picks an event, for the New proposal and New BEO drawers, an order and the
// like. An event can be listed but not pickable, with the reason after its name
// (e.g. it already has a BEO). One searchable Event list, the coming events first;
// its search box asks the server, so any event can be found (useEventSearch).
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
  const events = useEventSearch();
  const named = (event: HeldEvent) => [event.title ?? "An event you can't open", events.day(event)].filter(Boolean).join(" · ");
  const option = (event: FlowEvent) => {
    const reason = unavailable(event);
    const text = `${named(event)}${reason ? ` (${reason})` : ""}`;
    return { value: event.id, label: text, text, disabled: Boolean(reason) };
  };
  const held = value && !events.first.some((event) => event.id === value.id) ? value : null;
  const errorId = id ? `${id}-error` : undefined;
  const list = (
    <Dropdown
      id={id}
      className="event-picker__list"
      aria-label="Event"
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      searchable
      {...events.asks(option)}
      value={value?.id ?? ""}
      options={[
        optional
          ? { value: "", label: <T id="events.event-picker.no-event">No event</T>, text: "No event" }
          : { value: "", label: <T id="events.event-picker.choose-an-event">Choose an event</T>, text: "Choose an event" },
        ...(held ? [{ value: held.id, label: held.title === null ? cannotOpen : named(held), text: named(held) }] : []),
        ...events.first.map(option),
      ]}
      onValueChange={(picked) => onChange(events.find(picked) ?? null)}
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
