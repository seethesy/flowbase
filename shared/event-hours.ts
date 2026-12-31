import { z } from "zod";
import { positionNamed, type NamedPosition } from "./pay-rates";
import { id, localDate } from "./schema-primitives";
import { clockSpan } from "./schedule";
import { utcToBusinessTime } from "./time";
import { hoursText, overlapMessage, shownRateSchema, spanOf, spansOverlap, typedHours } from "./work-hours";

// Confirm Your Event Hours: after an event, everyone who was assigned on it has a
// card with a line per position, filled in from the schedule. A card nobody has
// touched follows the schedule; one somebody edited keeps what they typed. Its
// lines become hours once the person confirms them.

export const eventHoursStatuses = ["open", "confirmed", "not_worked"] as const;
export const eventHoursStatusSchema = z.enum(eventHoursStatuses);
export type EventHoursStatus = z.infer<typeof eventHoursStatusSchema>;
export const eventHoursStatusLabels: Record<EventHoursStatus, string> = {
  open: "To Confirm",
  confirmed: "Confirmed",
  not_worked: "Didn't Work",
};

const time = z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d)?$/, "Enter a time.");
// One line of a card. An empty start or end is one nobody has given yet.
export const eventHoursLineSchema = z.object({
  date: localDate,
  start: time,
  end: time,
  positionId: id.nullable(),
  position: z.string().max(200),
});
export type EventHoursLine = z.infer<typeof eventHoursLineSchema>;
export const MAX_CARD_LINES = 12;
export const eventHoursInputSchema = z.object({ lines: z.array(eventHoursLineSchema).min(1, "Add a position.").max(MAX_CARD_LINES) }).strict();
export type EventHoursInput = z.infer<typeof eventHoursInputSchema>;

// A role someone was assigned, with its shift's times.
export type AssignedSlot = { position: string; timeText: string; startsAt: Date; endsAt: Date };

// What the schedule says a role's hours were: the time typed on the role wins
// over its shift's, and one that can't be read leaves both empty.
export function slotLine(slot: AssignedSlot, positions: readonly NamedPosition[]): EventHoursLine {
  const shift = { start: utcToBusinessTime(slot.startsAt), end: utcToBusinessTime(slot.endsAt) };
  const times = slot.timeText.trim() ? clockSpan(slot.timeText) : { start: shift.start.time, end: shift.end.time };
  const position = positionNamed(positions, slot.position);
  return { date: shift.start.date, ...times, positionId: position?.id ?? null, position: position?.name ?? slot.position };
}
const lineOrder = (line: EventHoursLine) => `${line.date} ${line.start || "99"}`;
export const slotLines = (slots: readonly AssignedSlot[], positions: readonly NamedPosition[]) =>
  slots.map((slot) => slotLine(slot, positions)).sort((a, b) => (lineOrder(a) < lineOrder(b) ? -1 : 1));

// What keeps a card's lines from being confirmed, line by line (null: ready).
export type LineProblem = { line: number; field: "position" | "start" | "end"; message: string };
export function lineProblems(lines: readonly EventHoursLine[]): LineProblem[] {
  const problems: LineProblem[] = [];
  const spans = lines.map((line, index) => {
    if (!line.positionId) problems.push({ line: index, field: "position", message: "Choose a position." });
    if (!line.start || !line.end) {
      problems.push({ line: index, field: line.start ? "end" : "start", message: line.start ? "Add when you finished." : "Add when you started." });
      return null;
    }
    const span = spanOf(line.date, line.start, line.end);
    if ("error" in span) {
      problems.push({ line: index, field: span.field, message: span.error });
      return null;
    }
    return span;
  });
  spans.forEach((span, index) => {
    const other = span ? spans.findIndex((each, at) => at < index && each !== null && spansOverlap(span, each)) : -1;
    if (other >= 0) problems.push({ line: index, field: "start", message: overlapMessage(lines[other]) });
  });
  return problems;
}
export const lineHours = (line: Pick<EventHoursLine, "date" | "start" | "end">) => typedHours(line.date, line.start, line.end);
export const lineHoursText = (line: Pick<EventHoursLine, "date" | "start" | "end">) => {
  const hours = lineHours(line);
  return hours === null ? "—" : hoursText(hours);
};
// Whether a line's time is no longer what was scheduled for its position.
export const differsFrom = (line: Pick<EventHoursLine, "start" | "end">, scheduled: Pick<EventHoursLine, "start" | "end"> | null) =>
  Boolean(scheduled) && (line.start !== scheduled!.start || line.end !== scheduled!.end);

// The card as its own person sees it: the only answer with their rates.
export const eventHoursCardSchema = z.object({
  id,
  eventId: id,
  eventTitle: z.string(),
  // The day of the event.
  date: localDate,
  // What the schedule says, for "Scheduled 2:00 PM to 11:00 PM".
  scheduled: z.array(eventHoursLineSchema),
  lines: z.array(eventHoursLineSchema.extend({ rate: shownRateSchema.nullable() })),
});
export type EventHoursCard = z.infer<typeof eventHoursCardSchema>;
