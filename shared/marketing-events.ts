import { z } from "zod";
import { eventStatusLabels, eventStatusSchema } from "./core-records";
import { id, localDate, timestamp } from "./schema-primitives";
import { counted } from "./plural";

// Marketing › Events: one tab for the events
// Marketing runs (movie nights, pop-ups, open houses). An event is listed when
// its "Show on Marketing › Events" flag (events.marketing) is on; a movie
// night is just an event. The menu is the event's kitchen menu and the timed
// schedule its timeline: nothing new is kept here.

// GET /api/marketing/events (today onward, soonest first, every one) and
// GET /api/marketing/events/past (a page of the past ones, the most recent
// first), both with ?status=&from=&to=&internal=
export const marketingEventsFilterSchema = z.object({
  statuses: z.array(eventStatusSchema).optional(),
  from: localDate.optional(),
  to: localDate.optional(),
  // Internal events shown with the rest, hidden, or only them.
  internal: z.enum(["shown", "hidden", "only"]).default("shown"),
});

export const marketingEventRowSchema = z.object({
  id,
  title: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string().nullable(),
  status: eventStatusSchema,
  internal: z.boolean(),
  venue: z.object({ id, name: z.string() }).nullable(),
  address: z.string(),
  guestCount: z.number().int().nullable(),
  // The current poster; null when none was uploaded. A photo has a short-lived
  // signed link to its thumbnail (null when file storage isn't set up). A PDF
  // shows as a file icon, so it has none.
  poster: z.object({
    attachmentId: id,
    kind: z.enum(["photo", "document"]),
    url: z.string().nullable(),
    urlsExpireAt: timestamp.nullable(),
    fileName: z.string(),
  }).nullable(),
  // The event's kitchen menu: how many dishes it lists; null when there is none.
  menuDishes: z.number().int().nullable(),
  // Entries on the event's timeline.
  scheduleCount: z.number().int(),
  // Canva designs tagged with the event.
  designCount: z.number().int(),
  updatedAt: timestamp,
});
export type MarketingEventRow = z.infer<typeof marketingEventRowSchema>;
export const marketingEventListSchema = z.object({ rows: z.array(marketingEventRowSchema) });
export type MarketingEventList = z.infer<typeof marketingEventListSchema>;

// PUT /api/events/<id>/poster: the attachment (one of the event's files) that
// is the current poster, or null to clear it.
export const posterInputSchema = z.object({ attachmentId: id.nullable() }).strict();
export type PosterInput = z.infer<typeof posterInputSchema>;

// PUT /api/events/<id>/marketing: whether Marketing › Events lists the event.
export const eventMarketingInputSchema = z.object({ marketing: z.boolean() }).strict();

// The Events tab's table: upcoming events (today onward) soonest first,
// then past events, the most recent first, as each route sends them. The two are
// read apart, so an event moved in between can be in both: it shows as upcoming.
export function marketingEventsInOrder(upcoming: MarketingEventRow[], past: MarketingEventRow[]) {
  const ids = new Set(upcoming.map((row) => row.id));
  return [...upcoming, ...past.filter((row) => !ids.has(row.id))];
}

// When the first signed poster link among the rows ends; undefined without one.
export const posterLinksEnd = (rows: MarketingEventRow[]) => rows.find((row) => row.poster?.urlsExpireAt)?.poster?.urlsExpireAt;

// Whether a row matches the tab's search box: the event's name, venue (or
// address), menu ("12 dishes") and status as shown, ignoring case.
export function marketingEventMatches(row: MarketingEventRow, search: string): boolean {
  const term = search.trim().toLowerCase();
  if (!term) return true;
  const text = [
    row.title,
    row.venue?.name ?? row.address,
    row.menuDishes === null ? "" : counted(row.menuDishes, "dish", "dishes"),
    eventStatusLabels[row.status],
  ].join(" ").toLowerCase();
  return text.includes(term);
}
