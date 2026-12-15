import { z } from "zod";
import { roles, type Role } from "./access";
import { eventStatusSchema, type EventStatus } from "./core-records";
import { shiftKindSchema } from "./event-staff";
import { id, localDate } from "./schema-primitives";
import { taskPrioritySchema, taskStatusSchema } from "./tasks";

// Basic calendar (ADR-19): events and task due dates in a date range,
// limited to what the viewer may see. Every time is a New York wall-clock time
// ("YYYY-MM-DDTHH:mm"); the page shows it as is, whatever the browser's zone.

// The longest range one request may ask for: a month view shows six weeks.
export const CALENDAR_MAX_DAYS = 62;

const dayCount = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;

// GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD, both New York dates, inclusive.
export const calendarRangeSchema = z
  .object({ from: localDate, to: localDate })
  .refine(
    ({ from, to }) => dayCount(from, to) >= 1,
    "The range must end on or after its start.",
  )
  .refine(
    ({ from, to }) => dayCount(from, to) <= CALENDAR_MAX_DAYS,
    `Ask for at most ${CALENDAR_MAX_DAYS} days at a time.`,
  );
export type CalendarRange = z.infer<typeof calendarRangeSchema>;

const wallClock = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

// The calendar shows events at Negotiation or later. Lost events
// and earlier pipeline stages stay on the Sales screens.
export const calendarEventStatuses = ["negotiation", "closing", "closed", "finished"] as const satisfies readonly EventStatus[];
export type CalendarEventStatus = (typeof calendarEventStatuses)[number];

// The calendar groups those statuses into four plain ones, in this
// order. The events keep their real status; only the calendar's legend, chips
// and status filter use these. The events table keeps the pipeline status.
// Pending, Confirmed, Done and Lost (Prep went with the
// Preparation status; a filter saved with it reads as Closed). Pending is
// Negotiation and Closing only; Inquiry to Proposal Sent never show anywhere in
// the Events tab (they stay on Leads, Sales and Event Details). The upcoming-
// events table also lists Lost events (calendarListStatuses); the calendar grid
// keeps its statuses.
export const calendarStatusGroups = ["pending", "confirmed", "done", "lost"] as const;
export type CalendarStatusGroup = (typeof calendarStatusGroups)[number];
export const calendarStatusGroupLabels: Record<CalendarStatusGroup, string> = {
  pending: "Pending",
  // Booked events use the pipeline's word, as Leads, Sales and the
  // event page do. The key stays `confirmed` so saved filters keep working.
  confirmed: "Closed",
  done: "Done",
  lost: "Lost",
};
export const calendarGroupStatuses: Record<CalendarStatusGroup, readonly EventStatus[]> = {
  pending: ["negotiation", "closing"],
  confirmed: ["closed"],
  done: ["finished"],
  lost: ["lost"],
};
export const calendarListStatuses = [...calendarEventStatuses, "lost"] as const satisfies readonly EventStatus[];
// The calendar status an event shows as; null for statuses the calendar leaves out.
export function calendarStatusGroup(status: string): CalendarStatusGroup | null {
  return calendarStatusGroups.find((group) => (calendarGroupStatuses[group] as readonly string[]).includes(status)) ?? null;
}

export const calendarEventSchema = z.object({
  id,
  title: z.string(),
  status: eventStatusSchema,
  // An internal event shows an Internal tag.
  internal: z.boolean().optional(),
  start: wallClock,
  // Null when the event has no end time.
  end: wallClock.nullable(),
  clientName: z.string(),
  venueName: z.string().nullable(),
  // Overview mode. None of these is in a restricted field group
  // (shared/visibility.ts), so everyone who may open the event sees them.
  guestCount: z.number().int().nullable(),
  // Null when the event has no salesperson.
  salespersonName: z.string().nullable(),
  // Every salesperson, in order (the first is salespersonId).
  salespeople: z.array(z.object({ id, name: z.string() })).optional(),
  // People assigned to the event's staffing slots, each counted once.
  staffCount: z.number().int(),
  // The side panel: the owner for the Owner filter, the lead and the
  // newest proposal it opens, and the BEO "Open BEO" opens (null before one is
  // generated).
  salespersonId: id.nullable(),
  leadId: id.nullable(),
  proposal: z.object({ id, title: z.string() }).nullable(),
  beoId: id.nullable(),
  // The filters: the event type, the venue and the people working it.
  eventType: z.string(),
  venueId: id.nullable(),
  staffIds: z.array(id),
});
export type CalendarEvent = z.infer<typeof calendarEventSchema>;

export const calendarTaskSchema = z.object({
  id,
  title: z.string(),
  status: taskStatusSchema,
  priority: taskPrioritySchema,
  due: wallClock,
  // False: due at the end of that day, with no time (shown all day).
  dueHasTime: z.boolean().default(true),
  eventId: id.nullable(),
});
export type CalendarTask = z.infer<typeof calendarTaskSchema>;

// Calendar layers: event-related schedules the page can
// show or hide. The API always sends every layer the viewer may see, so toggling
// one needs no new request. Tentative holds left the calendar; they
// stay in inventory availability.
export const calendarLayers = ["production", "shifts", "kitchen", "tasks"] as const;
export const calendarLayerSchema = z.enum(calendarLayers);
export type CalendarLayer = z.infer<typeof calendarLayerSchema>;
export const calendarLayerLabels: Record<CalendarLayer, string> = {
  production: "Production tasks",
  shifts: "Staff shifts",
  kitchen: "Kitchen",
  tasks: "Tasks",
};

// An event's kitchen menu at the time food leaves the kitchen (the
// event's start when that isn't set yet).
export const calendarKitchenMenuSchema = z.object({
  id,
  eventId: id,
  eventTitle: z.string(),
  ready: wallClock,
  // Menu items on it.
  items: z.number().int(),
});
export type CalendarKitchenMenu = z.infer<typeof calendarKitchenMenuSchema>;

// A shift on an event's roster, including setup days before it.
export const calendarShiftSchema = z.object({
  id,
  eventId: id,
  eventTitle: z.string(),
  kind: shiftKindSchema,
  start: wallClock,
  end: wallClock,
  slots: z.number().int(),
  // Slots with someone assigned.
  staffed: z.number().int(),
});
export type CalendarShift = z.infer<typeof calendarShiftSchema>;

export const calendarSchema = z.object({
  events: z.array(calendarEventSchema),
  // The people working the events above, for the Staff filter.
  staff: z.array(z.object({ id, name: z.string() })),
  layers: z.object({
    // Open production tasks the viewer may see (FT+ all, others their own).
    production: z.array(calendarTaskSchema),
    // Shifts on the events the viewer may open.
    shifts: z.array(calendarShiftSchema),
    // Kitchen menus of those events, for whoever may open Kitchen › Overview.
    kitchen: z.array(calendarKitchenMenuSchema),
    // Open tasks the viewer is assigned to, manages or created, or
    // that belong to an event they are the salesperson of.
    tasks: z.array(calendarTaskSchema),
  }),
});
export type Calendar = z.infer<typeof calendarSchema>;

// Filters. Each is a list: values combine OR within a filter and AND
// across filters; an empty list means all. "me" in Owner or Staff is the viewer,
// so a role default can say "my events".
export const CALENDAR_ME = "me";
export const calendarFilterKeys = ["status", "type", "owner", "staff", "venue", "layers", "internal"] as const;
export type CalendarFilterKey = (typeof calendarFilterKeys)[number];
const filterList = z.array(z.string().max(200)).max(100).default([]);
export const calendarInternalChoices = ["shown", "hidden"] as const;
export type CalendarInternalChoice = (typeof calendarInternalChoices)[number];
export const calendarInternalLabels: Record<CalendarInternalChoice, string> = {
  shown: "Internal events shown",
  hidden: "Internal events hidden",
};
export const calendarFilterSchema = z.object({
  // A filter saved with the old Prep group reads as Confirmed.
  status: z.preprocess(
    (value) => (Array.isArray(value) ? [...new Set(value.map((group) => (group === "preparation" ? "confirmed" : group)))] : value),
    z.array(z.enum(calendarStatusGroups)).max(20),
  ).default([]),
  type: filterList,
  owner: filterList,
  staff: filterList,
  venue: filterList,
  layers: z.array(z.enum(calendarLayers)).max(20).default([]),
  // Internal events show unless this says to hide them.
  internal: z.enum(calendarInternalChoices).optional(),
});
export type CalendarFilter = z.infer<typeof calendarFilterSchema>;
export const emptyCalendarFilter = (): CalendarFilter => ({ status: [], type: [], owner: [], staff: [], venue: [], layers: [], internal: "shown" });

// "me" becomes the viewer's id.
const resolveMe = (values: readonly string[], userId: string) =>
  values.map((value) => (value === CALENDAR_ME ? userId : value));
const anyOf = (chosen: readonly string[], value: string | null) => chosen.length === 0 || (value !== null && chosen.includes(value));

// Whether an event passes the filters (layers aside).
export function matchesCalendarFilter(
  event: { status: string; eventType: string; salespersonId: string | null; salespersonIds?: readonly string[]; venueId: string | null; staffIds?: readonly string[]; internal?: boolean },
  filter: Omit<CalendarFilter, "layers">,
  userId: string,
) {
  const owners = resolveMe(filter.owner, userId);
  const staff = resolveMe(filter.staff, userId);
  return (
    !(filter.internal === "hidden" && event.internal) &&
    anyOf(filter.status, calendarStatusGroup(event.status)) &&
    anyOf(filter.type, event.eventType) &&
    // An event matches an owner when any of its salespeople is picked.
    (owners.length === 0 || [event.salespersonId, ...(event.salespersonIds ?? [])].some((person) => person !== null && owners.includes(person))) &&
    anyOf(filter.venue, event.venueId) &&
    (staff.length === 0 || (event.staffIds ?? []).some((person) => staff.includes(person)))
  );
}

// The filters as address parameters (comma-separated) and back. An older link's
// single pipeline status filters by its calendar status, and the old
// Prep group by Confirmed. Layers are
// "none" when the viewer turned every one off, so the default doesn't come back.
export function calendarFilterToParams(filter: CalendarFilter): Record<CalendarFilterKey, string> {
  return {
    status: filter.status.join(","),
    type: filter.type.join(","),
    owner: filter.owner.join(","),
    staff: filter.staff.join(","),
    venue: filter.venue.join(","),
    layers: filter.layers.length ? filter.layers.join(",") : "none",
    internal: filter.internal === "hidden" ? "hidden" : "",
  };
}
export function calendarFilterFromParams(params: { get(key: string): string | null }): CalendarFilter {
  const list = (key: CalendarFilterKey) => [...new Set((params.get(key) ?? "").split(",").filter(Boolean))];
  const status = [...new Set(list("status").map((value) =>
    calendarStatusGroups.includes(value as CalendarStatusGroup) ? (value as CalendarStatusGroup)
      : value === "preparation" ? "confirmed" : calendarStatusGroup(value),
  ).filter((value): value is CalendarStatusGroup => value !== null))];
  return {
    status,
    type: list("type"),
    owner: list("owner"),
    staff: list("staff"),
    venue: list("venue"),
    layers: list("layers").filter((layer): layer is CalendarLayer => calendarLayers.includes(layer as CalendarLayer)),
    internal: params.get("internal") === "hidden" ? "hidden" : "shown",
  };
}
// Whether the address names any filter; when it doesn't, the saved view applies.
export const hasCalendarFilterParams = (params: { has(key: string): boolean }) =>
  calendarFilterKeys.some((key) => params.has(key));

// Default views: the Admin sets one per role (there are no personal
// saved views). Without one, a role starts from its built-in default:
// the kitchen sees its menus, everyone their tasks.
export function builtInCalendarView(role: Role): CalendarFilter {
  const filter = emptyCalendarFilter();
  filter.layers = role === "kitchen_lead" || role === "kitchen_staff" ? ["kitchen", "tasks"] : ["tasks"];
  return filter;
}
export const calendarViewSourceSchema = z.enum(["role", "built_in"]);
export const calendarViewsSchema = z.object({
  // The view the calendar opens with, and where it came from.
  view: calendarFilterSchema,
  source: calendarViewSourceSchema,
  // Every role's default, for those who may set them (null: the built-in one).
  roles: z.record(z.enum(roles), calendarFilterSchema.nullable()).nullable(),
});
export type CalendarViews = z.infer<typeof calendarViewsSchema>;
