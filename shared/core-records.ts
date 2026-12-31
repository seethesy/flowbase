import { linkedInventoryLineSchema } from "./linked-inventory.ts";
import { z } from "zod";
import { statusRecords } from "./contracts.ts";
import { paymentMethodSchema } from "./payments.ts";
import { email, id, localDate, text, timestamp } from "./schema-primitives.ts";
import { guestRestrictionsSchema } from "./guest-restrictions.ts";
import { sopContentSchema } from "./sops.ts";
import { pipelineStatusSchema } from "./pipeline.ts";
import { counted } from "./plural.ts";

// Core records (clients, venues, events), shared by the API
// and the app. Contact email and phone come back as null when the caller isn't FT+;
// In an update, an omitted email or phone keeps the stored value.
const name = z.string().trim().min(1, "Name is required.").max(200);
const phone = text(40);

export const contactRoleSchema = z.enum([
  "primary_poc",
  "billing",
  "venue_manager",
  "event_coordinator",
]);
export type ContactRole = z.infer<typeof contactRoleSchema>;
export const contactRoleLabels: Record<ContactRole, string> = {
  primary_poc: "Primary POC",
  billing: "Billing",
  venue_manager: "Venue Manager",
  event_coordinator: "Event Coordinator",
};
export const contactInputSchema = z.object({
  id: id.optional(),
  name,
  role: contactRoleSchema,
  email: email.optional(),
  phone: phone.optional(),
  notes: text(2000).default(""),
});
export const contactSchema = z.object({
  id,
  name: z.string(),
  role: contactRoleSchema,
  email: z.string().nullable(),
  phone: z.string().nullable(),
  notes: z.string(),
});
export type Contact = z.infer<typeof contactSchema>;
export type ContactInput = z.input<typeof contactInputSchema>;

// One of an event's (or a client's) salespeople, as the API names them.
export const salespersonRefSchema = z.object({ id, name: z.string() });
export type SalespersonRef = z.infer<typeof salespersonRefSchema>;

export const clientKindSchema = z.enum(["person", "organization"]);
export const clientInputSchema = z.object({
  name,
  kind: clientKindSchema,
  // The salespeople, in order (the first is the lead salesperson);
  // empty allowed. Omitted keeps the saved list. `assignedSalespersonId` alone
  // still sets a list of one for older callers.
  salespeopleIds: z.array(id).max(20).optional(),
  assignedSalespersonId: id.nullable().optional(),
  // Text a new client is made with (an import's Notes column) becomes its
  // first Company note. Ignored on update: notes are written on the client's
  // Notes card, through /api/notes.
  notes: text(5000).default(""),
  tags: z.array(text(40).min(1)).max(20).default([]),
  contacts: z.array(contactInputSchema).max(20).default([]),
});
// A Person client and its point of contact are one person, so its name
// is always its first Primary POC contact's name. An Organization keeps its own
// name, and so does a Person with no Primary POC yet.
export const personPoc = <C extends { name: string; role: ContactRole }>(contacts: readonly C[]) =>
  contacts.find((contact) => contact.role === "primary_poc" && contact.name.trim() !== "");
export const clientNameFor = (
  client: { name: string; kind: z.infer<typeof clientKindSchema>; contacts: readonly { name: string; role: ContactRole }[] },
) => (client.kind === "person" ? personPoc(client.contacts)?.name.trim() ?? client.name : client.name);
export const clientCreateSchema = clientInputSchema.extend({
  // Set after the user has seen the duplicate warning and chosen to continue.
  allowDuplicate: z.boolean().default(false),
});
export type ClientInput = z.input<typeof clientCreateSchema>;
export const clientSchema = z.object({
  id,
  name: z.string(),
  kind: clientKindSchema,
  // The lead salesperson (the first of `salespeople`), kept for one release.
  assignedSalespersonId: id.nullable(),
  // The client's salespeople, in order; the first is the lead one.
  salespeople: salespersonRefSchema.array().optional(),
  // The client's Company notes as one text, read-only.
  notes: z.string(),
  tags: z.array(z.string()),
  contacts: z.array(contactSchema),
  // Admin and Sales Manager only: a possible duplicate a salesperson created.
  possibleDuplicateOf: z.object({ id, name: z.string() }).nullable(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Client = z.infer<typeof clientSchema>;
export const duplicateErrorSchema = z.object({
  error: z.object({ code: z.literal("POSSIBLE_DUPLICATE") }),
  duplicates: z.array(z.object({ id, name: z.string() })),
});

export const jurisdictionSchema = z.enum(["DC", "MD", "VA"]);
export const venueContactRoleSchema = z.enum(["manager", "coordinator"]);
export const venueAreaInputSchema = z.object({
  id: id.optional(),
  name: text(100).min(1, "Area name is required."),
});
export const venueContactInputSchema = z.object({
  id: id.optional(),
  name,
  role: venueContactRoleSchema,
  email: email.default(""),
  phone: phone.default(""),
});
export const venueInputSchema = z.object({
  name,
  address: text(500).default(""),
  jurisdiction: jurisdictionSchema.nullable().default(null),
  loadInNotes: text(5000).default(""),
  parkingNotes: text(5000).default(""),
  areas: z.array(venueAreaInputSchema).max(50).default([]),
  // FT+ only; omitted keeps the stored contacts.
  contacts: z.array(venueContactInputSchema).max(20).optional(),
});
export type VenueInput = z.input<typeof venueInputSchema>;
export const venueAreaSchema = z.object({ id, name: z.string() });
export const venueSchema = z.object({
  id,
  name: z.string(),
  address: z.string(),
  jurisdiction: jurisdictionSchema.nullable(),
  loadInNotes: z.string(),
  parkingNotes: z.string(),
  areas: z.array(venueAreaSchema),
  // null when the caller isn't FT+.
  contacts: z
    .array(
      z.object({
        id,
        name: z.string(),
        role: venueContactRoleSchema,
        email: z.string(),
        phone: z.string(),
      }),
    )
    .nullable(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Venue = z.infer<typeof venueSchema>;

// An event's statuses, in order, the same for every event, internal ones
// included; moves are defined in shared/event-lifecycle.ts. An event made from
// a lead is Pending while its lead is at Closing and Confirmed once it is
// Closed; an event made without a lead starts Confirmed (stored as
// `preparation`). Finished follows the event's date. Canceled is an event
// someone canceled, or whose lead moved back before Closing or was lost; the
// Events lists leave it out unless it is asked for.
export const eventStatuses = ["pending", "preparation", "finished", "canceled"] as const;
export const eventStatusSchema = z.enum(eventStatuses);
export type EventStatus = z.infer<typeof eventStatusSchema>;
export const eventStatusLabels: Record<EventStatus, string> = {
  pending: "Pending",
  // Booked: the lead is Closed (paid and signed), or the event has no lead.
  preparation: "Confirmed",
  finished: "Finished",
  canceled: "Canceled",
};
export const eventStatusDetailLabels = eventStatusLabels;
// The statuses the Events lists show unless Canceled is asked for.
export const listedEventStatuses = ["pending", "preparation", "finished"] as const satisfies readonly EventStatus[];
// An event counts as booked from Confirmed on.
export const bookedEventStatuses = ["preparation", "finished"] as const satisfies readonly EventStatus[];
// The status a new event starts at when none is given.
export const defaultEventStatus: EventStatus = "preparation";
// An internal event (training, a staff meal, a pickup run) has no client and
// no sales side. The Event types list's built-in Internal value (any case) is
// the type of an internal event: an event is internal exactly when its type is
// Internal.
export const internalEventType = "Internal";
export const isInternalEventType = (label: string) =>
  label.trim().toLowerCase() === internalEventType.toLowerCase();
// The type a client-only record (a lead, an imported event) keeps: Internal
// would make it internal, so it reads as no type.
export const clientEventType = (label: string) => (isInternalEventType(label) ? "" : label);
// What turning Internal on archives (open proposals, the invoice,
// payment schedule items and recorded payments), counted for the confirm.
export const internalArchiveSchema = z.object({
  proposals: z.number().int(),
  invoices: z.number().int(),
  paymentScheduleItems: z.number().int(),
  payments: z.number().int(),
});
export type InternalArchive = z.infer<typeof internalArchiveSchema>;
export const internalArchiveTotal = (counts: InternalArchive) =>
  counts.proposals + counts.invoices + counts.paymentScheduleItems + counts.payments;
// "1 proposal and 1 payment", "2 proposals, 1 invoice and 3 payments"; "" for none.
export function internalArchiveText(counts: InternalArchive): string {
  const parts = ([
    [counts.proposals, "proposal", "proposals"],
    [counts.invoices, "invoice", "invoices"],
    [counts.paymentScheduleItems, "scheduled payment", "scheduled payments"],
    [counts.payments, "payment", "payments"],
  ] as const).filter(([count]) => count > 0).map(([count, one, many]) => counted(count, one, many));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}
// Sales › Past Events: an event dated before today (New York) is
// Past once it was booked (Confirmed or Finished), and Lost when it
// never was. The API applies the same rule
// (`GET /api/events?period=past|lost`).
export const pastEventStatuses = bookedEventStatuses;
export const eventPeriods = ["past", "lost"] as const;
export const eventPeriodSchema = z.enum(eventPeriods);
export type EventPeriod = z.infer<typeof eventPeriodSchema>;
export function pastEventPeriod(event: { date: string; status: EventStatus }, today: string): EventPeriod | null {
  if (event.date >= today) return null;
  return (pastEventStatuses as readonly EventStatus[]).includes(event.status) ? "past" : "lost";
}
export const localTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
const count = z.number().int().min(0).max(100_000).nullable().default(null);
export const eventInputSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(200),
  // New York wall-clock date and times; stored as UTC instants.
  date: localDate,
  startTime: localTime,
  endTime: localTime.nullable().default(null),
  // Optional: an event can be saved before its client is known.
  clientId: id.nullable().default(null),
  pocContactId: id.nullable().default(null),
  venueId: id.nullable().default(null),
  // Empty takes the venue's address.
  address: text(500).default(""),
  // Omitted copies the venue's areas when the venue is first picked or changed.
  areas: z.array(text(100).min(1)).max(50).optional(),
  eventType: text(100).default(""),
  serviceType: text(100).default(""),
  foodServiceStyle: text(100).default(""),
  guestCount: count,
  servingsCount: count,
  // The salespeople, in order (the first is the lead salesperson);
  // empty allowed. Omitted keeps the saved list (a new event takes its
  // client's salesperson). `assignedSalespersonId` alone still sets a list of
  // one for older callers.
  salespeopleIds: z.array(id).max(20).optional(),
  assignedSalespersonId: id.nullable().optional(),
  // Production Leads are named through PUT /api/events/<id>/production-leads,
  // which checks who may name them and who may be named.
  dressCode: text(500).default(""),
  // A free-text note beside the times. Omitted keeps it.
  timeNote: text(200).optional(),
  // When staff arrive at the venue on the event date.
  arrivalTime: localTime.nullable().default(null),
  // On create, the text of the event's first Company note (TipTap JSON).
  // Ignored on update: notes are changed through /api/notes. Transportation
  // is not a field: its text lives in the notes. Guest restrictions have their
  // own route (guestRestrictions on the event).
  eventNotes: sopContentSchema.nullable().optional(),
  // How the client means to pay (optional). Omitted keeps it.
  paymentMethod: paymentMethodSchema.nullable().optional(),
  // Pending, Confirmed or Finished on create (Confirmed when omitted).
  // Ignored on update: status changes go through POST /api/events/<id>/status.
  status: eventStatusSchema.default(defaultEventStatus),
  // An internal event (no client, proposal, invoice or warnings) is one whose
  // eventType is Internal: the type decides. `internal` may still be sent, but
  // only to agree with the type.
  internal: z.boolean().optional(),
  // "Show on Marketing › Events". Omitted keeps it (false on create).
  marketing: z.boolean().optional(),
});
export type EventInput = z.input<typeof eventInputSchema>;

// Phone and email typed on a lead's or an event's page while it has a client
// record: they are the client contact's that its Client field shows, and are
// saved on the client's record. `was` holds the values the person started from:
// one that has changed since refuses the save.
const typedContact = { phone: phone.optional(), email: email.optional() };
const startedFrom = { phone: z.string().optional(), email: z.string().optional() };
export const clientContactChangeSchema = z.object({ ...typedContact, was: z.object(startedFrom).optional() }).strict();
export type ClientContactChange = z.output<typeof clientContactChangeSchema>;
// Who inquired, typed on the page of an event that has a lead and no client
// record: saved on the lead.
export const leadContactChangeSchema = z.object({
  ...typedContact,
  name: text(200).optional(),
  was: z.object({ ...startedFrom, name: z.string().optional() }).optional(),
}).strict();
export type LeadContactChange = z.output<typeof leadContactChangeSchema>;
export const eventUpdateSchema = eventInputSchema.extend({
  // The date was given in this save. An event with no date yet has a stand-in
  // one: sent back as it is without this, the event still has no date.
  dated: z.boolean().optional(),
  clientContact: clientContactChangeSchema.optional(),
  leadContact: leadContactChangeSchema.optional(),
});
export type EventUpdateInput = z.input<typeof eventUpdateSchema>;

// The lead an event was made from, as the event's detail carries it.
export const eventLeadSchema = z.object({
  id,
  // The lead's event name, else the name of whoever inquired.
  name: z.string(),
  status: pipelineStatusSchema,
  contactName: z.string(),
  // Null for a viewer who may not see a lead's contact details.
  email: z.string().nullable(),
  phone: z.string().nullable(),
  source: z.string(),
  receivedAt: timestamp,
});
export type EventLead = z.infer<typeof eventLeadSchema>;

export const eventSchema = z.object({
  id,
  title: z.string(),
  date: z.string(),
  startTime: z.string(),
  endTime: z.string().nullable(),
  startsAt: timestamp,
  endsAt: timestamp.nullable(),
  client: z.object({ id, name: z.string() }).nullable(),
  leadId: id.nullable().optional(),
  pocContactId: id.nullable(),
  venue: z.object({ id, name: z.string() }).nullable(),
  address: z.string(),
  areas: z.array(z.object({ id, name: z.string() })),
  eventType: z.string(),
  serviceType: z.string(),
  foodServiceStyle: z.string(),
  guestCount: z.number().nullable(),
  servingsCount: z.number().nullable(),
  // The lead salesperson (the first of `salespeople`), kept for one
  // release; read `salespeople` instead.
  assignedSalespersonId: id.nullable(),
  // The event's salespeople, in order; the first is the lead
  // salesperson. Empty when none.
  salespeople: salespersonRefSchema.array().optional(),
  productionLeadId: id.nullable(),
  assistantLeadIds: z.array(id),
  dressCode: z.string(),
  // A free-text note beside the start and end times.
  timeNote: z.string().optional(),
  arrivalTime: z.string().nullable(),
  // The event's Company notes as one text, read-only; null when none is
  // written.
  eventNotes: sopContentSchema.nullable().optional(),
  // Picked when the record moved to Closing, or in Edit mode.
  paymentMethod: paymentMethodSchema.nullable().optional(),
  // What the client still owes on a Finished event (0 once it is paid), in the
  // event lists and on its page, for those who see its payments.
  balanceDueCents: z.number().int().nonnegative().optional(),
  status: eventStatusSchema,
  // An internal event: its type is Internal.
  internal: z.boolean().optional(),
  // On the save that turned Internal on, what it archived.
  internalArchived: internalArchiveSchema.optional(),
  // Listed on Marketing › Events; its current poster (an attachment
  // of the event's files), if one was uploaded.
  marketing: z.boolean().optional(),
  posterAttachmentId: id.nullable().optional(),
  // The guests' allergies and dietary needs, edited on their own card
  // (PUT /api/events/<id>/guest-restrictions).
  guestRestrictions: guestRestrictionsSchema.optional(),
  bookedAt: timestamp.nullable(),
  planningStaleAt: timestamp.nullable(),
  // The event's lead (null for an event made without one), on the event's
  // detail. The lead's own details live on the lead.
  lead: eventLeadSchema.nullable().optional(),
  // dateTbd: no event date was given yet (date and times are a stand-in).
  dateTbd: z.boolean().optional(),
  // How the event started: "app" (New event), "import", or its lead's channel.
  // leadChannels in shared/leads.ts (that file imports this one).
  channel: z.enum(["collector", "webhook", "manual", "import", "app"]).optional(),
  // Its lead's source, received time, first response and lost reason.
  source: z.string().optional(),
  receivedAt: timestamp.optional(),
  firstRespondedAt: timestamp.nullable().optional(),
  lostReason: z.string().optional(),
  // The linked inventory items (hidden field), on the event's own page only.
  linkedInventory: z.array(linkedInventoryLineSchema).optional(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type FlowEvent = z.infer<typeof eventSchema>;

// POST /api/events/<id>/status: a manual status change. The reason is
// optional.
export const eventTransitionSchema = z.object({
  status: eventStatusSchema,
  reason: text(1000).default(""),
  // A move to Pending may name the payment method; saved on the
  // event when given (ignored for other statuses).
  paymentMethod: paymentMethodSchema.nullable().optional(),
  // A move to Confirmed closes the event's lead.
  ...statusRecords,
});
export type EventTransitionInput = z.input<typeof eventTransitionSchema>;
export const eventStatusChangeSchema = z.object({
  id,
  // false when the system moved the event along the forward chain.
  manual: z.boolean(),
  // null for the status the event was created with.
  from: eventStatusSchema.nullable(),
  to: eventStatusSchema,
  reason: z.string(),
  // null for an automatic change.
  actorId: id.nullable(),
  at: timestamp,
});
export type EventStatusChange = z.infer<typeof eventStatusChangeSchema>;
