import { z } from "zod";
import {
  answerSchema,
  answerValue,
  type Answer,
  type BookingFact,
  type Facts,
  type FigureKey,
  figuresOf,
  figuresSchema,
  groupedBy,
  leftOutOf,
  share,
  total,
} from "./analytics";
import { datedFacts, type BookedEvent, type Named } from "./analytics-clients";
import { localDate } from "./schema-primitives";

// The same events and bookings by where they took place, and by the lead source
// they came from. Each is once in either view, so both add up to the figures of
// the whole business (shared/analytics.ts).

// A lead that became booked, with what reports group it by: its event's venue,
// and its own source. `date` is the day it was first booked, null when unknown.
export type BookedLead = Omit<BookingFact, "date"> & { id: string; name: string; date: string | null; event: { id: string; title: string } | null; venue: Named | null; source: string };
// A lead by the day it came in and where it stands: booked and lost are decided.
// One whose event was canceled after it was booked is neither, and not open.
export const leadOutcomes = ["booked", "lost", "open", "canceled"] as const;
export type LeadOutcome = (typeof leadOutcomes)[number];
export type ReceivedLead = { id: string; name: string; date: string; eventType: string; source: string; outcome: LeadOutcome };

export const partnerFigures: readonly FigureKey[] = ["bookings", "revenue", "profit", "margin"];

// What a row opens: the events and leads behind its numbers.
const recordSchema = z.object({ kind: z.enum(["event", "lead"]), id: z.string(), name: z.string(), date: localDate });
export type PartnerRecord = z.infer<typeof recordSchema>;
const venueRowSchema = z.object({
  // The venue's id, or the source whatever its capitals; "" is Unattributed.
  key: z.string(),
  name: z.string(),
  // Finished events.
  events: z.number().int().nonnegative(),
  figures: figuresSchema,
  finishedEvents: recordSchema.array(),
  bookings: recordSchema.array(),
});
export type VenueRow = z.infer<typeof venueRowSchema>;
const conversionSchema = z.object({
  leads: z.number().int().nonnegative(),
  open: z.number().int().nonnegative(),
  // The booked share of the decided leads.
  conversion: answerSchema,
  booked: z.number().int().nonnegative(),
  decided: z.number().int().nonnegative(),
});
export type Conversion = z.infer<typeof conversionSchema>;
const sourceRowSchema = venueRowSchema.extend({ ...conversionSchema.shape, receivedLeads: recordSchema.extend({ outcome: z.enum(leadOutcomes) }).array() });
export type SourceRow = z.infer<typeof sourceRowSchema>;

const viewOf = <Row extends z.ZodType, Total extends z.ZodType>(row: Row, whole: Total) => z.object({
  // How many rows there are, over the finished events (or leads) counted.
  answer: answerSchema,
  // Every row together.
  total: whole,
  rows: row.array(),
});
const wholeSchema = venueRowSchema.pick({ events: true, figures: true });
export const partnersReportSchema = z.object({
  // Whether this person may see costs: without it no row has a profit or margin.
  costs: z.boolean(),
  venues: viewOf(venueRowSchema, wholeSchema),
  referrals: viewOf(sourceRowSchema, wholeSchema.extend(conversionSchema.shape)),
});
export type PartnersReport = z.infer<typeof partnersReportSchema>;

// ---- Working them out -------------------------------------------------------

export type PartnerFacts = { events: readonly BookedEvent[]; bookings: readonly BookedLead[]; leads: readonly ReceivedLead[] };

const isDated = <T extends { date: string | null }>(row: T): row is T & { date: string } => row.date !== null;
const newestFirst = <T extends { date: string }>(rows: T[]) => rows.sort((a, b) => b.date.localeCompare(a.date));

// Bookings as the figures read them.
export const datedBookings = (bookings: readonly BookedLead[]): Pick<Facts, "bookings" | "undatedBookings"> =>
  ({ bookings: bookings.filter(isDated), undatedBookings: bookings.filter((booking) => booking.date === null) });

function whole({ events, bookings }: Omit<PartnerFacts, "leads">, keys: readonly FigureKey[]) {
  return {
    events: events.filter((event) => event.finished && event.date !== null).length,
    figures: figuresOf({ ...datedFacts(events), ...datedBookings(bookings) }, keys),
  };
}
const records = ({ events, bookings }: Omit<PartnerFacts, "leads">): Pick<VenueRow, "finishedEvents" | "bookings"> => ({
  finishedEvents: newestFirst(events.filter(isDated).filter((event) => event.finished).map(({ id, title, date }) => ({ kind: "event" as const, id, name: title, date }))),
  bookings: newestFirst(bookings.filter(isDated).map(({ id, name, date, event }) =>
    (event ? { kind: "event" as const, id: event.id, name: event.title, date } : { kind: "lead" as const, id, name, date }))),
});

export function conversionOf(leads: readonly ReceivedLead[]): Conversion {
  const count = (outcome: LeadOutcome) => leads.filter((lead) => lead.outcome === outcome).length;
  const booked = count("booked");
  const decided = booked + count("lost");
  return { leads: leads.length, open: count("open"), booked, decided, conversion: leads.length ? share(booked, decided, decided, []) : total(0, 0) };
}

// Rows by name, Unattributed last. A row has something in the period: records
// with no date alone don't make one.
type Keyed = { key: string; name: string };
function rowsOf<Row extends Keyed>(facts: PartnerFacts, of: (record: BookedEvent | BookedLead | ReceivedLead) => Keyed, make: (group: Keyed, facts: PartnerFacts) => Row): Row[] {
  const keyOf = (record: BookedEvent | BookedLead | ReceivedLead) => of(record).key;
  const [events, bookings, leads] = [groupedBy(facts.events, keyOf), groupedBy(facts.bookings, keyOf), groupedBy(facts.leads, keyOf)];
  const dated = [...facts.events.filter((event) => event.finished), ...facts.bookings, ...facts.leads].filter((record) => record.date !== null);
  // One source written two ways takes the name its records use most.
  const named = [...groupedBy<BookedEvent | BookedLead | ReceivedLead>(dated, keyOf)].map(([key, own]) => {
    const [[name]] = [...groupedBy(own, (record) => of(record).name)].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b));
    return { key, name };
  });
  return named
    .sort((a, b) => Number(a.key === "") - Number(b.key === "") || a.name.localeCompare(b.name))
    .map((group) => make(group, { events: events.get(group.key) ?? [], bookings: bookings.get(group.key) ?? [], leads: leads.get(group.key) ?? [] }));
}
// A row can have bookings alone, so there may be rows and none of the records counted.
const answerFor = (rows: number, records: number, figures: VenueRow["figures"]): Answer => {
  const leftOut = leftOutOf(Object.values(figures));
  return rows ? { state: "value", value: rows, records, leftOut } : { state: "no_records", records: 0, leftOut };
};

export function byVenue(facts: Omit<PartnerFacts, "leads">, keys: readonly FigureKey[]): PartnersReport["venues"] {
  const all = whole(facts, keys);
  const venueOf = (record: object): Keyed => {
    const venue = "venue" in record ? (record.venue as Named | null) : null;
    return { key: venue?.id ?? "", name: venue?.name ?? "" };
  };
  const rows = rowsOf({ ...facts, leads: [] }, venueOf, (group, own) => ({ ...group, ...whole(own, keys), ...records(own) }));
  return { answer: answerFor(rows.length, all.events, all.figures), total: all, rows };
}

export function bySource(facts: PartnerFacts, keys: readonly FigureKey[]): PartnersReport["referrals"] {
  const all = { ...whole(facts, keys), ...conversionOf(facts.leads) };
  const rows = rowsOf(facts, ({ source }) => ({ key: source.trim().toLowerCase(), name: source.trim() }), (group, own) => ({
    ...group, ...whole(own, keys), ...conversionOf(own.leads), ...records(own),
    receivedLeads: newestFirst(own.leads.map(({ id, name, date, outcome }) => ({ kind: "lead" as const, id, name, date, outcome }))),
  }));
  return { answer: answerFor(rows.length, all.leads, all.figures), total: all, rows };
}

export const conversionValue = (row: Conversion) => answerValue(row.conversion);
