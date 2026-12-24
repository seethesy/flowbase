import { roleKeySchema } from "./access.ts";
import { z } from "zod";
import { statusRecords } from "./contracts.ts";
import { MAX_PAYMENT_CENTS, paymentMethodSchema } from "./payments.ts";
import { email, id, localDate, text, timestamp } from "./schema-primitives.ts";
import { sopContentSchema } from "./sops.ts";
import type { ListValue } from "./settings.ts";
import { clientContactChangeSchema, eventStatusSchema, isInternalEventType, listedEventStatuses, localTime, salespersonRefSchema, type EventStatus } from "./core-records.ts";
import { pipelineLabels, pipelineStatusSchema, pipelineStatuses, type PipelineStatus } from "./pipeline.ts";

// Leads (inbox, triage and status, conversion), shared by
// the API and the app. Every lead source (collector, webhook, manual entry, import)
// writes the same record through createLead on the worker.

// How a record started (leads.channel, events.channel): a lead comes from the
// collector, a webhook, "manual" from New lead or "import" from the lead
// import; an event made without a lead is "app" from New event (Added in app)
// or "import" from an import (Events CSV, BEO import). An event made from a
// lead keeps its lead's channel.
export const leadChannels = ["collector", "webhook", "manual", "import", "app"] as const;
export const leadChannelSchema = z.enum(leadChannels);
export type LeadChannel = z.infer<typeof leadChannelSchema>;
export const leadChannelLabels: Record<LeadChannel, string> = {
  collector: "Collector",
  webhook: "Webhook",
  manual: "Manual",
  import: "Import",
  app: "Added in app",
};
// The channels of records that came in as leads. Only these are ever flagged
// Needs review: an event added in the app or imported has no lead, contact or
// proposal by design.
export const leadOriginChannels = ["collector", "webhook", "manual"] as const satisfies readonly LeadChannel[];
export const cameAsLead = (channel: LeadChannel) => (leadOriginChannels as readonly string[]).includes(channel);
// The Source shown for a record with no source text: where it came from, for
// an event that didn't start as a lead.
export const originSourceLabels: Partial<Record<LeadChannel, string>> = {
  app: "Added in app",
  import: "Imported",
};

// Sources are free text so the list stays configurable; these are the ones the
// inbox filter and the manual-entry form offer by default.
export const defaultLeadSources = [
  "Bark",
  "Perfect Venue",
  "WeddingPro",
  "Eventective",
  "Thumbtack",
  "Shopify",
  "Referral",
  "Phone",
  "Walk-in",
  "Email inquiry",
  "Other",
  // Leads that come in through social media (Social leads on
  // Marketing › Influencers). Migration 0183 adds them to a saved list.
  "Instagram",
  "Facebook",
  "TikTok",
  "LinkedIn",
] as const;
export const socialLeadSources = ["Instagram", "Facebook", "TikTok", "LinkedIn"] as const;
export type SocialLeadSource = (typeof socialLeadSources)[number];
// A lead is always a client event, so New lead never offers the Internal type.
export { internalEventType, isInternalEventType } from "./core-records.ts";

// New lead's Event type choices: the Event types list's active values in
// order, without Internal, and then a type the lead already holds that the
// list lacks, as it is.
export function leadEventTypeOptions(values: readonly ListValue[] | undefined, current = ""): string[] {
  const offered = (values ?? [])
    .filter((value) => !value.archived && !isInternalEventType(value.label))
    .map((value) => value.label);
  return current && !offered.includes(current) ? [...offered, current] : offered;
}
// A lead's social handle ("@name"), kept bare of the "@".
export const SOCIAL_HANDLE_MAX = 120;

// A lead is the sale: its own record, with the sales statuses. Its event (the
// job) is made when it reaches Closing or Closed and has its own statuses.
export const leadStatuses = pipelineStatuses;
export const leadStatusSchema = pipelineStatusSchema;
export type LeadStatus = PipelineStatus;
export const leadStatusLabels = pipelineLabels;
// Still being worked: not Closed, and not Lost.
export const openLeadStatuses: readonly LeadStatus[] = ["inquiry", "pitching", "p_creation", "p_sent", "negotiation", "closing"];
export const isOpenLeadStatus = (status: LeadStatus) => openLeadStatuses.includes(status);
// A lead at Closing or Closed has an event: Pending while it is at Closing,
// Confirmed once it is Closed. Before Closing, or Lost, its event (if one was
// ever made) is Canceled, unless a person brought the event back since.
export const leadEventStatuses: readonly LeadStatus[] = ["closing", "closed"];
export const hasEventAt = (status: LeadStatus) => leadEventStatuses.includes(status);
export const eventStatusForLead = (status: LeadStatus): EventStatus =>
  status === "closing" ? "pending" : status === "closed" ? "preparation" : "canceled";
// The lead status a linked event's Pending or Confirmed stands for.
export const leadStatusForEvent = (status: EventStatus): LeadStatus | null =>
  status === "pending" ? "closing" : status === "preparation" ? "closed" : null;

// Each list keeps to its own statuses: Sales › Leads the leads at
// Inquiry or Pitching; Sales › Pipeline the leads from P Creation on (Lost
// behind its status filter); the Events heading lists events, at Pending,
// Confirmed or Finished. The list endpoints enforce the same sets.
export const leadsHeadingStatuses: readonly LeadStatus[] = ["inquiry", "pitching"];
export const leadsHeadingDefaultStatuses: readonly LeadStatus[] = leadsHeadingStatuses;
export const salesHeadingStatuses: readonly LeadStatus[] = leadStatuses.filter((status) => !leadsHeadingStatuses.includes(status));
export const salesHeadingDefaultStatuses: readonly LeadStatus[] = salesHeadingStatuses.filter((status) => status !== "lost");
export const eventsHeadingStatuses: readonly EventStatus[] = listedEventStatuses;

// Moves from the Leads and Sales tables: any status to any other, except that
// Closed comes only from Closing, and Closed and Lost are changed on the
// lead's page (leadStatusChangeSchema.override).
const finalForLeads: readonly LeadStatus[] = ["closed", "lost"];
export const leadStatusTransitions: Record<LeadStatus, readonly LeadStatus[]> = Object.fromEntries(
  leadStatuses.map((from) => [from, finalForLeads.includes(from) ? [] :
    leadStatuses.filter((to) => to !== from && (to !== "closed" || from === "closing"))]),
) as unknown as Record<LeadStatus, readonly LeadStatus[]>;

// The longest budget text kept.
export const BUDGET_MAX = 200;
// A whole-dollar or cents amount as budget text: 300000 → "$3,000", 12345 →
// "$123.45". The same form the migration gave existing budgets.
export const budgetFromCents = (cents: number) =>
  "$" + (cents / 100).toLocaleString("en-US", cents % 100 === 0
    ? { maximumFractionDigits: 0 }
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// The budget an intake stores: its text, else a legacy number of cents.
export const intakeBudget = (lead: { budget?: string; budgetCents?: number | null }) =>
  lead.budget || (lead.budgetCents === null || lead.budgetCents === undefined ? "" : budgetFromCents(lead.budgetCents));

// The inbox's "needs review" view: no event date, or no way to reach them.
// Each is a cause of the record's Needs review warning.
export const needsReviewCauses = ["no_date", "no_contact"] as const;
export type NeedsReviewCause = (typeof needsReviewCauses)[number];
export const needsReviewCauseLabels: Record<NeedsReviewCause, string> = {
  no_date: "No event date",
  no_contact: "No email or phone",
};
// A record added in the app or imported never needs review, whatever it is
// missing (cameAsLead).
export const needsReviewCausesOf = (lead: {
  eventDate: string | null;
  email: string;
  phone: string;
  channel: LeadChannel;
}): NeedsReviewCause[] => !cameAsLead(lead.channel) ? [] : [
  ...(lead.eventDate === null ? ["no_date" as const] : []),
  ...(lead.email.trim() === "" && lead.phone.trim() === "" ? ["no_contact" as const] : []),
];
export const leadNeedsReview = (lead: {
  eventDate: string | null;
  email: string;
  phone: string;
  channel: LeadChannel;
}) => needsReviewCausesOf(lead).length > 0;

// A record's warnings, shown as a triangle beside its status. Each
// warning has causes: Needs review's are needsReviewCauses; Possible duplicate's
// are the open lead_duplicates rows (their ids). Dismissing a warning dismisses
// its current causes for everyone; it comes back when a
// cause that went away is true again, or a new cause appears.
export const leadWarningKinds = ["needs_review", "possible_duplicate"] as const;
export const leadWarningKindSchema = z.enum(leadWarningKinds);
export type LeadWarningKind = z.infer<typeof leadWarningKindSchema>;
export const leadWarningLabels: Record<LeadWarningKind, string> = {
  needs_review: "Needs review",
  possible_duplicate: "Possible duplicate",
};
export const leadWarningSchema = z.object({
  kind: leadWarningKindSchema,
  // The causes not dismissed, at least one.
  causes: z.array(z.string()).min(1),
});
export type LeadWarning = z.infer<typeof leadWarningSchema>;

// What a source hands to createLead. Everything but channel and source may be
// missing; such leads land in "needs review".
export const leadIntakeSchema = z.object({
  channel: leadChannelSchema,
  source: z.string().trim().min(1, "Source is required.").max(100),
  sourceLeadId: text(200).default(""),
  sourceLeadUrl: text(2000).default(""),
  // The contact details were unlocked on the source site (a paid lead).
  purchased: z.boolean().default(false),
  receivedAt: timestamp.optional(),
  name: text(200).default(""),
  email: email.default(""),
  phone: text(40).default(""),
  eventDate: localDate.nullable().default(null),
  guestCount: z.number().int().min(0).max(100_000).nullable().default(null),
  location: text(500).default(""),
  eventType: text(100).default(""),
  eventName: text(200).default(""),
  // The text of the lead's first Company note.
  notes: sopContentSchema.nullable().default(null),
  // The budget as the client or source put it ("$3–5k", "around
  // $40/person"), kept as text.
  budget: text(BUDGET_MAX).default(""),
  // A number of cents, from older senders (older collector
  // builds and stored receipts replayed): used as "$3,000" when no budget text
  // is given.
  budgetCents: z.number().int().min(0).max(1_000_000_000).nullable().optional(),
  message: text(10_000).default(""),
  // Their social handle, for a lead from Instagram, Facebook, TikTok
  // or LinkedIn.
  socialHandle: text(SOCIAL_HANDLE_MAX).default(""),
  rawPayload: z.unknown().optional(),
  // Sent by the one-time import of past lead emails. A new lead whose
  // event date has passed arrives Lost with pastImportLostReason; one with a
  // future (or no) event date arrives at Inquiry (New) as usual.
  pastImport: z.boolean().optional(),
});
export const pastImportLostReason = "past date, imported";
export type LeadIntake = z.input<typeof leadIntakeSchema>;

// Duplicate detection and merge. Matching order: same source and source
// lead id (the same lead again: it updates the existing lead instead), then email
// or phone, then name and event date.
export const leadDuplicateReasonSchema = z.enum(["email", "phone", "name_event_date"]);
export type LeadDuplicateReason = z.infer<typeof leadDuplicateReasonSchema>;
export const leadDuplicateReasonLabels: Record<LeadDuplicateReason, string> = {
  email: "Same email",
  phone: "Same phone",
  name_event_date: "Same name and event date",
};
// Shown to a salesperson whose lead matches a record they can't see; nothing else
// about the match is returned to them.
export const assignedElsewhereMessage =
  "A possible duplicate is already assigned to another salesperson. Admin will resolve it.";

export const leadSummarySchema = z.object({
  id,
  name: z.string(),
  source: z.string(),
  channel: leadChannelSchema,
  status: leadStatusSchema,
  receivedAt: timestamp,
  eventDate: z.string().nullable(),
  assignedSalespersonId: id.nullable(),
  // Every salesperson, when the summary carries them.
  salespeople: salespersonRefSchema.array().optional(),
});
export type LeadSummary = z.infer<typeof leadSummarySchema>;

export const leadSourceLinkSchema = z.object({
  leadId: id,
  channel: leadChannelSchema,
  source: z.string(),
  sourceLeadId: z.string(),
  sourceLeadUrl: z.string(),
  receivedAt: timestamp,
  // Set on links that came from a merged lead.
  mergedAt: timestamp.nullable(),
  mergedBy: id.nullable(),
});
export type LeadSourceLink = z.infer<typeof leadSourceLinkSchema>;

// One possible duplicate, seen from one lead: the other lead or a client.
export const leadMatchSchema = z.object({
  duplicateId: id,
  reason: leadDuplicateReasonSchema,
  lead: leadSummarySchema.nullable(),
  client: z.object({ id, name: z.string() }).nullable(),
});
export type LeadMatch = z.infer<typeof leadMatchSchema>;

// An open pair in the duplicates queue. crossOwner: both leads are assigned, to
// different salespeople, so only Admin and the Sales Manager can resolve it.
export const leadDuplicateSchema = z.object({
  id,
  reason: leadDuplicateReasonSchema,
  lead: leadSummarySchema,
  matchedLead: leadSummarySchema.nullable(),
  matchedClient: z.object({ id, name: z.string() }).nullable(),
  crossOwner: z.boolean(),
  createdAt: timestamp,
});
export type LeadDuplicate = z.infer<typeof leadDuplicateSchema>;

export const leadMergeSchema = z.object({ keepLeadId: id });

// The BEO of a lead's event.
export const leadBeoSchema = z.object({ id, eventId: id });
export type LeadBeo = z.infer<typeof leadBeoSchema>;

// GET /api/leads/owners: who the Salesperson picker offers. Any
// stored role whose Leads or Events level lets it own them.
export const leadOwnerSchema = z.object({ id: z.uuid(), name: z.string(), role: roleKeySchema });

// A lead's event, as the lead's detail and list rows carry it.
export const leadEventSchema = z.object({
  id,
  name: z.string(),
  status: eventStatusSchema,
  canceled: z.boolean(),
  startsAt: timestamp,
  // Whether opening the lead opens this event: one the person can open, not
  // deleted, whatever its status.
  opens: z.boolean(),
});
export type LeadEvent = z.infer<typeof leadEventSchema>;

// The page a lead opens, wherever it is opened from: the page of its event that
// the person can open (`eventId`), else its own. A link that knows only the
// lead's id leads to /leads/:id, which moves on to the event by the same rule.
export const leadPath = (leadId: string, eventId?: string | null) =>
  eventId ? `/events/${encodeURIComponent(eventId)}` : `/leads/${encodeURIComponent(leadId)}`;
export const leadOpens = (lead: { id: string; event?: Pick<LeadEvent, "id" | "opens"> | null }) =>
  leadPath(lead.id, lead.event?.opens ? lead.event.id : null);

export const leadSchema = z.object({
  id,
  receivedAt: timestamp,
  channel: leadChannelSchema,
  source: z.string(),
  sourceLeadId: z.string(),
  sourceLeadUrl: z.string(),
  purchased: z.boolean(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  eventDate: z.string().nullable(),
  guestCount: z.number().nullable(),
  location: z.string(),
  eventType: z.string(),
  // Text as typed; "" when none.
  budget: z.string(),
  message: z.string(),
  // "" when none.
  socialHandle: z.string(),
  status: leadStatusSchema,
  eventName: z.string().optional(),
  // How the food is served: the event's once there is one, else the lead's own.
  foodServiceStyle: z.string().optional(),
  // The event's start and end time on its date ("HH:mm"); null when not set.
  eventTime: z.string().nullable().optional(),
  eventEndTime: z.string().nullable().optional(),
  company: z.string().optional(),
  venueId: id.nullable().optional(),
  pocContactId: id.nullable().optional(),
  // The lead's event, made when the lead first reaches Closing or Closed; null
  // until then. A Canceled event stays linked (the lead moved back, or was lost).
  event: leadEventSchema.nullable().optional(),
  // Only on the answer to a status change: the event that change just made.
  eventCreated: z.object({ id, name: z.string() }).nullable().optional(),
  // The lead's event while it is not Canceled, for screens that show its start.
  latestEvent: z.object({ id, title: z.string(), startsAt: timestamp }).nullable().optional(),
  // The proposal marked Active, which its event is planned from; null with none, or for a
  // role that may not read proposals.
  activeProposal: z.object({ id, title: z.string() }).nullable().optional(),
  latestProposal: z.object({ id, leadId: id, eventId: id.nullable(), title: z.string() }).nullable().optional(),
  // The BEO of the lead's event, for the Leads table link.
  latestBeo: leadBeoSchema.nullable().optional(),
  // List rows only: the total of the lead's proposals' current versions
  // (proposals not Lost or archived), in cents; null with no such proposal, or
  // for a role that may not read proposals.
  proposalTotalCents: z.number().nullable().optional(),
  possibleDuplicate: z.boolean().optional(),
  // The most recently changed Company note that has text, read-only; null with
  // none. Notes are changed through /api/notes.
  notes: sopContentSchema.nullable().optional(),
  // What was entered when the lead was lost (lostDetails), kept when it is
  // reopened. The budget is a financial: null for whoever may not see it.
  lostCategory: z.string().optional(),
  lostCompetitor: z.string().optional(),
  lostBudgetCents: z.number().nullable().optional(),
  lostReason: z.string(),
  firstRespondedAt: timestamp.nullable(),
  // Seconds from received to the first move to "contacted".
  firstResponseSeconds: z.number().nullable(),
  // The lead salesperson (the first of `salespeople`), kept for one
  // release.
  assignedSalespersonId: id.nullable(),
  // Every salesperson on the record, in order. Empty when none.
  salespeople: salespersonRefSchema.array().optional(),
  // The lead's client, and its event while that is not Canceled.
  clientId: id.nullable().optional(),
  convertedClientId: id.nullable(),
  convertedEventId: id.nullable(),
  // List rows only: the client's name, for the Client column.
  clientName: z.string().nullable().optional(),
  // True only while the Needs review warning isn't dismissed (and
  // possibleDuplicate likewise for Possible duplicate).
  needsReview: z.boolean(),
  // The warnings not dismissed, on the detail and list responses
  warnings: leadWarningSchema.array().optional(),
  // Debugging payload as received. Present only for FT+ users and only on the detail
  // response; null for everyone else.
  rawPayload: z.unknown().nullable().optional(),
  // Detail response only: every source record behind this lead, its
  // possible duplicates the caller may see, and whether one is hidden from them.
  sourceLinks: leadSourceLinkSchema.array().optional(),
  duplicates: leadMatchSchema.array().optional(),
  assignedElsewhere: z.boolean().optional(),
  mergedIntoLeadId: id.nullable(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Lead = z.infer<typeof leadSchema>;

// What is kept about a lost lead, none of it required: why, from the Lost
// reasons list; who it went to; what the client had to spend; and a note. One
// left out stays as it is, and an empty one clears it.
const lostDetails = {
  lostCategory: text(100).optional(),
  lostCompetitor: text(200).optional(),
  // Financials: only someone who may see the lead's budget may set it.
  lostBudgetCents: z.number().int("Enter an amount in dollars and cents.").min(0, "Enter an amount of $0 or more.")
    .max(MAX_PAYMENT_CENTS, "That amount is too large.").nullable().optional(),
  lostReason: text(1000).optional(),
};
const lostDetailsSchema = z.object(lostDetails).strict();
export type LostDetails = z.infer<typeof lostDetailsSchema>;
export const lostDetailKeys = ["lostCategory", "lostCompetitor", "lostBudgetCents", "lostReason"] as const satisfies readonly (keyof LostDetails)[];

export const leadStatusChangeSchema = z.object({
  status: leadStatusSchema,
  // Why, for the status history. A lost lead keeps it as its note.
  reason: text(1000).default(""),
  // With a move to Lost.
  lost: lostDetailsSchema.optional(),
  // The payment method picked with a move to Closing, kept for the lead's event.
  paymentMethod: paymentMethodSchema.nullable().optional(),
  // The lead's own page: any status from any status, for Admin or one of the
  // lead's salespeople. Without it the list rules apply (leadStatusTransitions).
  override: z.boolean().optional(),
  ...statusRecords,
});
export type LeadStatusChange = z.input<typeof leadStatusChangeSchema>;
// One row of a lead's status history.
export const leadStatusChangeEntrySchema = z.object({
  id,
  // false when the system moved the lead (a proposal, contract or payment).
  manual: z.boolean(),
  // null for the status the lead arrived with.
  from: leadStatusSchema.nullable(),
  to: leadStatusSchema,
  reason: z.string(),
  // null for an automatic change.
  actorId: id.nullable(),
  at: timestamp,
});
export type LeadStatusChangeEntry = z.infer<typeof leadStatusChangeEntrySchema>;

// Manual entry: a phone call, referral or walk-in typed in by a user.
// The channel is always manual; a salesperson's lead is assigned to them.
export const leadManualSchema = leadIntakeSchema
  .pick({
    source: true,
    name: true,
    email: true,
    phone: true,
    eventDate: true,
    guestCount: true,
    location: true,
    eventType: true,
    eventName: true,
    notes: true,
    budget: true,
    message: true,
    socialHandle: true,
  })
  .extend({
    name: text(200).min(1, "Name is required."),
    // The New lead form's Salespeople (ignored for a viewer whose
    // leads are their own: the lead is theirs).
    salespeopleIds: z.array(id).max(20).optional(),
  });
export type LeadManualInput = z.input<typeof leadManualSchema>;

// Assign takes the whole list (`salespeopleIds`, in order, empty
// allowed); `assignedSalespersonId` alone still means a list of one.
const assignTarget = {
  assignedSalespersonId: id.optional(),
  salespeopleIds: z.array(id).max(20).optional(),
};
const oneTarget = (value: { assignedSalespersonId?: string; salespeopleIds?: string[] }) =>
  value.salespeopleIds !== undefined || value.assignedSalespersonId !== undefined;
export const leadAssignSchema = z.object(assignTarget).refine(oneTarget, "Choose who to assign.");
export type LeadAssignInput = z.input<typeof leadAssignSchema>;
// The list an assign input names.
export const assignedIds = (input: { assignedSalespersonId?: string; salespeopleIds?: string[] }): string[] =>
  input.salespeopleIds ?? (input.assignedSalespersonId ? [input.assignedSalespersonId] : []);
// The lead page's Edit mode: every stored field the page shows. The
// status moves through POST /:id/status; calculated values (first response,
// needs review, linked events) are never accepted: .strict() answers 400.
// The details a lead shares with its event (its name, client, date, venue,
// guests, type and service style) are written to that event in the same save.
export const leadUpdateSchema = z.object({
  name: text(200).optional(),
  email: email.optional(),
  phone: text(40).optional(),
  eventName: text(200).optional(),
  eventDate: localDate.nullable().optional(),
  // null clears the time.
  eventTime: localTime.nullable().optional(),
  eventEndTime: localTime.nullable().optional(),
  guestCount: z.number().int().min(0).max(100_000).nullable().optional(),
  eventType: text(100).optional(),
  foodServiceStyle: text(100).optional(),
  location: text(500).optional(),
  company: text(200).optional(),
  venueId: id.nullable().optional(),
  // The lead's client and its point of contact there.
  clientId: id.nullable().optional(),
  pocContactId: id.nullable().optional(),
  // With a client record, the phone and email its Client field shows.
  clientContact: clientContactChangeSchema.optional(),
  // The values the person started from, for the fields this save changes: one
  // that has changed since refuses the save. Left out, nothing is compared.
  was: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
  // Financials: only someone who may see the lead's budget may set it.
  budget: text(BUDGET_MAX).optional(),
  message: text(10_000).optional(),
  socialHandle: text(SOCIAL_HANDLE_MAX).optional(),
  source: z.string().trim().min(1, "Source is required.").max(100).optional(),
  channel: leadChannelSchema.optional(),
  receivedAt: timestamp.optional(),
  sourceLeadId: text(200).optional(),
  sourceLeadUrl: z.union([z.literal(""), z.string().trim().url("Enter a full link, starting with https://.").max(2000)]).optional(),
  // Only on a lost lead.
  ...lostDetails,
}).strict();
export type LeadUpdateInput = z.infer<typeof leadUpdateSchema>;
// Several leads at once: the whole list for all of them, or one person added to
// or taken off each lead's own list, which leaves the others on it as they are.
export const leadBulkAssignSchema = z.object({
  leadIds: z.array(id).min(1, "Pick at least one lead.").max(200),
  ...assignTarget,
  addSalespersonId: id.optional(),
  removeSalespersonId: id.optional(),
}).refine((value) => [oneTarget(value), value.addSalespersonId !== undefined, value.removeSalespersonId !== undefined].filter(Boolean).length === 1,
  "Choose who to assign.");
export type LeadAssignChange = { set: readonly string[] } | { add: string } | { remove: string };
export const leadAssignChange = (input: z.output<typeof leadBulkAssignSchema>): LeadAssignChange =>
  input.addSalespersonId !== undefined ? { add: input.addSalespersonId }
    : input.removeSalespersonId !== undefined ? { remove: input.removeSalespersonId }
      : { set: assignedIds(input) };

// Lead dashboard: which sources are worth paying for, over a date range of
// received dates (New York days, inclusive).
// Budgets are text, so closed value comes from proposal totals only: a closed
// record counts at the totals of its proposals' current versions (not Lost or
// archived); a version with no priced lines (uploaded) adds nothing.
export const leadDashboardRowSchema = z.object({
  leads: z.number(),
  converted: z.number(),
  // converted / leads, 0–1; null with no leads.
  conversionRate: z.number().nullable(),
  // Leads that reached Closed (paid and signed).
  closed: z.number(),
  estimatedClosedCents: z.number(),
  medianFirstResponseSeconds: z.number().nullable(),
  // Open leads nobody has contacted yet (status New).
  awaitingAction: z.number(),
  purchased: z.number(),
});
export type LeadDashboardRow = z.infer<typeof leadDashboardRowSchema>;

export const leadDashboardSchema = z.object({
  from: z.string(),
  to: z.string(),
  // Only Admin, Technical and the Sales Manager see everyone's numbers.
  scope: z.enum(["all", "own"]),
  totals: leadDashboardRowSchema,
  bySource: leadDashboardRowSchema
    .extend({
      // Trimmed; "" for leads with no source (shown as "Unknown").
      source: z.string(),
      // False when no lead from the source was purchased: the source has no
      // purchased flag, so purchased vs not isn't shown for it.
      hasPurchased: z.boolean(),
    })
    .array(),
  byChannel: leadDashboardRowSchema.extend({ channel: leadChannelSchema }).array(),
  byStatus: z.object({ status: leadStatusSchema, leads: z.number(), estimatedClosedCents: z.number() }).array(),
  // The salesperson's name (null with no salesperson, or a user with
  // no name), so the page never shows an id.
  bySalesperson: leadDashboardRowSchema
    .extend({ salespersonId: id.nullable(), salespersonName: z.string().nullable() })
    .array(),
});
export type LeadDashboard = z.infer<typeof leadDashboardSchema>;

