import type { ReactNode } from "react";
import type { EventHoursLine } from "../../../../shared/event-hours";
import { endsNextDay, hoursText, typedHours, type HoursEvent, type HoursPosition, type ShownRate } from "../../../../shared/work-hours";
import { useCopy } from "../../../app/copy";
import { TimeInput } from "../../../components/shared/time-input";
import { Dropdown, type DropdownOption } from "../../../components/ui/Dropdown";
import { dayText, NextDay, positionChoices, RowRate } from "./parts";

// One line of worked time as it is typed: the day, the position, In and Out, with
// its hours and rate worked out beside them.
export type TimeDraft = { date: string; start: string; end: string; positionId: string | null; eventId: string | null };
type Lengths = { from: string | null; to: string | null };

const NO_EVENT = "none";
// The person's own events of the period come first, then the rest.
function useEventOptions(events: readonly HoursEvent[] | undefined, eventId: string | null, eventTitle: string | null | undefined): DropdownOption[] {
  const none = useCopy("compensation.no-event", "No Event");
  const own = useCopy("compensation.your-events", "Your Events");
  const others = useCopy("compensation.other-events", "Other Events");
  if (!events) return [];
  const both = events.some((event) => event.staffed) && events.some((event) => !event.staffed);
  const listed = [...events].sort((a, b) => Number(b.staffed) - Number(a.staffed)).map((event) => ({
    value: event.id, label: `${event.title} · ${dayText(event.date)}`, text: event.title, ...(both && { group: event.staffed ? own : others }),
  }));
  const kept = eventId && !events.some((event) => event.id === eventId) ? [{ value: eventId, label: eventTitle ?? "", text: eventTitle ?? "" }] : [];
  return [{ value: NO_EVENT, label: none, text: none }, ...kept, ...listed];
}

export function PayField({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return <div className={["pay-field", className].filter(Boolean).join(" ")}><span className="pay-field__label" aria-hidden="true">{label}</span>{children}</div>;
}

export function TimeFields({ name, value, onChange, positions, position, dates, events, eventTitle, rate, disabled, children }: {
  // What the line is, for a screen reader.
  name: string;
  value: TimeDraft;
  onChange: (change: Partial<TimeDraft>) => void;
  positions: readonly HoursPosition[];
  // The name of a position that isn't in the list any more.
  position?: string;
  // The days it can be for; without them its day is fixed.
  dates?: Lengths;
  events?: readonly HoursEvent[];
  eventTitle?: string | null;
  // undefined where nothing about pay shows.
  rate?: ShownRate | null;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const label = {
    date: useCopy("compensation.time.date", "Date"),
    position: useCopy("compensation.time.position", "Position"),
    choose: useCopy("compensation.time.choose-position", "Choose a Position"),
    start: useCopy("compensation.time.in", "In"),
    end: useCopy("compensation.time.out", "Out"),
    hours: useCopy("compensation.time.hours", "# of Hrs"),
    rate: useCopy("compensation.time.rate", "Pay Rate"),
    event: useCopy("compensation.time.event", "Event"),
  };
  const eventOptions = useEventOptions(events, value.eventId, eventTitle);
  const options = positionChoices(positions);
  if (value.positionId && !positions.some((each) => each.id === value.positionId) && position) options.push({ value: value.positionId, label: position, text: position });
  const hours = typedHours(value.date, value.start, value.end);
  return <div className="pay-line" role="group" aria-label={name}>
    {dates && <PayField label={label.date}>
      <input type="date" aria-label={label.date} value={value.date} min={dates.from ?? undefined} max={dates.to ?? undefined} disabled={disabled}
        onChange={(event) => onChange({ date: event.target.value })} />
    </PayField>}
    <PayField label={label.position} className="pay-field--choice">
      <Dropdown aria-label={label.position} value={value.positionId ?? ""} placeholder={position && !value.positionId ? position : label.choose} disabled={disabled}
        searchable={options.length > 10} options={options} onValueChange={(positionId) => onChange({ positionId })} />
    </PayField>
    <PayField label={label.start}><TimeInput compact aria-label={label.start} value={value.start} disabled={disabled} onChange={(event) => onChange({ start: event.target.value })} /></PayField>
    <PayField label={label.end}><TimeInput compact aria-label={label.end} value={value.end} disabled={disabled} onChange={(event) => onChange({ end: event.target.value })} /></PayField>
    {events && <PayField label={label.event} className="pay-field--choice">
      <Dropdown aria-label={label.event} value={value.eventId ?? NO_EVENT} disabled={disabled} searchable={eventOptions.length > 10} options={eventOptions}
        onValueChange={(eventId) => onChange({ eventId: eventId === NO_EVENT ? null : eventId })} />
    </PayField>}
    <PayField label={label.hours} className="pay-field--figure">
      <strong data-testid="typed-hours">{hours === null ? "–" : hoursText(hours)}</strong>{endsNextDay(value.start, value.end) && <NextDay />}
    </PayField>
    {rate !== undefined && <PayField label={label.rate} className="pay-field--figure"><RowRate rate={rate} /></PayField>}
    {children}
  </div>;
}

export const toLine = (draft: TimeDraft): EventHoursLine =>
  ({ date: draft.date, start: draft.start, end: draft.end, positionId: draft.positionId, position: "" });
// An event card's lines with one of them changed.
export const changeLine = (lines: readonly EventHoursLine[], index: number, { start, end, positionId }: Partial<TimeDraft>, positions: readonly HoursPosition[]) =>
  lines.map((line, at): EventHoursLine => (at !== index ? line : {
    ...line, start: start ?? line.start, end: end ?? line.end,
    ...(positionId && { positionId, position: positions.find((position) => position.id === positionId)?.name ?? "" }),
  }));
