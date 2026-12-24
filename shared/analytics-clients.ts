import { z } from "zod";
import {
  answerSchema,
  type Answer,
  type EventFact,
  type Facts,
  type FigureKey,
  figuresOf,
  figuresSchema,
  groupedBy,
  leaves,
  noFacts,
  rowsAnswer,
  share,
} from "./analytics";
import { inRange, periodBefore, type DateRange } from "./report-periods";
import { id as recordId, localDate } from "./schema-primitives";

// What each client has been worth, and how many of them come back. The money is
// always the shared figures (shared/analytics.ts) of the client's own events.

export type Named = { id: string; name: string };
// A booked event (Confirmed or Finished, never internal) with what reports group
// it by. `date` is null until it has one. `source` is its lead's, "" with none.
// `bookedOn` is the day it was booked: the day its lead first moved to Closed,
// else the day its contract was signed; null when neither is known.
export type BookedEvent = Omit<EventFact, "date"> & {
  id: string;
  title: string;
  date: string | null;
  client: Named | null;
  venue: Named | null;
  source: string;
  bookedOn: string | null;
};

const isDated = <T extends { date: string | null }>(event: T): event is T & { date: string } => event.date !== null;
// Events as the figures read them: one with no date yet falls in no period.
export function datedFacts(events: readonly BookedEvent[]): Pick<Facts, "events" | "undated"> {
  return { events: events.filter(isDated), undated: events.filter((event) => event.date === null) };
}

// ---- Client Lifetime Value --------------------------------------------------

export const clientFigures: readonly FigureKey[] = ["revenue", "booked_revenue", "profit"];
const clientRowSchema = z.object({
  // The client's id.
  key: recordId,
  name: z.string(),
  // Booked events, each once however many proposals its lead had.
  events: z.number().int().positive(),
  lastBooking: localDate.nullable(),
  figures: figuresSchema,
});
export type ClientRow = z.infer<typeof clientRowSchema>;
const clientValuesSchema = z.object({
  // How many clients there are, over the events counted.
  answer: answerSchema,
  // Every row together.
  figures: figuresSchema,
  rows: clientRowSchema.array(),
});
export type ClientValues = z.infer<typeof clientValuesSchema>;

// A row to a client with a booked event, by name. All time (no range) counts an
// event that has no date yet; a period can't, and says so.
export function clientValues(booked: readonly BookedEvent[], keys: readonly FigureKey[], range: DateRange | null = null): ClientValues {
  const counted = range ? booked.filter((event) => event.date !== null && inRange(event.date, range)) : booked;
  const known = counted.filter((event): event is BookedEvent & { client: Named } => event.client !== null);
  const figures = (events: readonly BookedEvent[]) => figuresOf({ ...noFacts, events: events.map((event) => ({ ...event, date: event.date ?? "" })) }, keys);
  const byClient = groupedBy(known, (event) => event.client.id);
  const all = figures(known);
  // The report counts what Booked counts. Profit says beside itself how many
  // events it is still without.
  const totaled = known.filter((event) => event.revenueCents !== null).length;
  return {
    answer: rowsAnswer(byClient.size, totaled, [
      ...leaves("no_total", known.length - totaled),
      ...leaves("no_date", range ? booked.filter((event) => event.date === null).length : 0),
      ...leaves("no_client", counted.length - known.length),
    ]),
    figures: all,
    rows: [...byClient].map(([key, events]) => ({
      key, name: events[0].client.name, events: events.length,
      lastBooking: events.reduce<string | null>((last, { bookedOn }) => (bookedOn && (!last || bookedOn > last) ? bookedOn : last), null),
      figures: figures(events),
    })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// ---- Repeat Clients ---------------------------------------------------------

const repeatClientsSchema = z.object({
  // The period before, which the clients are taken from.
  before: z.object({ from: localDate, to: localDate }),
  // The share of its clients who booked again.
  answer: answerSchema,
  again: z.number().int().nonnegative(),
  of: z.number().int().nonnegative(),
});
export type RepeatClients = z.infer<typeof repeatClientsSchema>;

// Of the clients who booked in the period before, how many booked again in this
// one, by the days they booked. A client new in this period is in neither count.
export function repeatClients(booked: readonly BookedEvent[], range: DateRange): RepeatClients {
  const before = periodBefore(range);
  const clientsIn = (period: DateRange) => new Set(booked.flatMap(({ client, bookedOn }) => (client && bookedOn && inRange(bookedOn, period) ? [client.id] : [])));
  const [earlier, now] = [clientsIn(before), clientsIn(range)];
  const again = [...earlier].filter((id) => now.has(id)).length;
  const leftOut = leaves("no_booking_date", booked.filter((event) => event.client && !event.bookedOn).length);
  const answer: Answer = earlier.size
    ? share(again, earlier.size, earlier.size, leftOut)
    : { state: "not_enough_data", reason: "no_base", records: 0, leftOut };
  return { before, answer, again, of: earlier.size };
}

// ---- The API ----------------------------------------------------------------

export const clientsReportSchema = z.object({
  // The day the all-time numbers run to.
  asOf: localDate,
  // Whether this person may see costs: without it no row has a profit.
  costs: z.boolean(),
  lifetime: clientValuesSchema,
  period: clientValuesSchema,
  repeat: repeatClientsSchema,
});
export type ClientsReport = z.infer<typeof clientsReportSchema>;
