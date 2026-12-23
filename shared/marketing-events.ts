import { z } from "zod";
import { eventStatusLabels, eventStatusSchema } from "./core-records";
import { id, localDate, timestamp } from "./schema-primitives";

// Marketing › Events: one tab for the events
// Marketing runs (movie nights, pop-ups, open houses). An event is listed when
// its "Show on Marketing › Events" flag (events.marketing) is on; a movie
// night is just an event. The menu is the event's kitchen menu and the timed
// schedule its timeline: nothing new is kept here.

// GET /api/marketing/events?past=&status=&from=&to=&internal=
export const marketingEventsFilterSchema = z.object({
  // Upcoming (today onward, soonest first) or past (newest first).
  past: z.boolean().default(false),
  statuses: z.array(eventStatusSchema).optional(),
  from: localDate.optional(),
  to: localDate.optional(),
  // Internal events shown with the rest, hidden, or only them.
  internal: z.enum(["shown", "hidden", "only"]).default("shown"),
});
export type MarketingEventsFilter = z.input<typeof marketingEventsFilterSchema>;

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
  // The current poster's thumbnail (a photo) or file (a PDF), as a short-lived
  // signed link (null when file storage isn't set up); null when none was uploaded.
  poster: z.object({ attachmentId: id, kind: z.enum(["photo", "document"]), url: z.string().nullable(), fileName: z.string() }).nullable(),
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
// then past events, the most recent first, as the list route sends each.
export const marketingEventsInOrder = (upcoming: MarketingEventRow[], past: MarketingEventRow[]) => [...upcoming, ...past];

// Whether a row matches the tab's search box: the event's name, venue (or
// address), menu ("12 dishes") and status as shown, ignoring case.
export function marketingEventMatches(row: MarketingEventRow, search: string): boolean {
  const term = search.trim().toLowerCase();
  if (!term) return true;
  const text = [
    row.title,
    row.venue?.name ?? row.address,
    row.menuDishes === null ? "" : `${row.menuDishes} dishes`,
    eventStatusLabels[row.status],
  ].join(" ").toLowerCase();
  return text.includes(term);
}
