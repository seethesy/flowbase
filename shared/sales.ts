import { z } from "zod";
import { eventStatusSchema, salespersonRefSchema } from "./core-records";
import { leadStatusSchema } from "./leads";
import { pipelineLabels, pipelineStatusSchema } from "./pipeline";
import { id, localDate, timestamp } from "./schema-primitives";

export const salesFilterSchema = z.object({
  kind: z.enum(["all", "lead", "client", "event", "proposal"]).default("all"),
  stage: z.string().max(100).default(""),
  owner: id.optional(),
  search: z.string().max(200).default(""),
  history: z.boolean().default(false),
  sort: z.enum(["activity", "eventDate", "client", "total"]).default("activity"),
});
export type SalesFilter = z.infer<typeof salesFilterSchema>;
export const salesViewInputSchema = z.object({ name: z.string().trim().min(1).max(80), filter: salesFilterSchema });
export const salesViewSchema = salesViewInputSchema.extend({ id, createdAt: timestamp });

export const salesRowSchema = z.object({
  id, kind: z.enum(["lead", "client", "event", "proposal"]),
  clientId: id.nullable(), client: z.string(), eventId: id.nullable(),
  title: z.string(), eventDate: localDate.nullable(), eventType: z.string(),
  stage: z.string(), ownerId: id.nullable(), owner: z.string().nullable(),
  // The event's salespeople, in order, on lead, event and proposal
  // rows (a proposal keeps its own one Salesperson, its writer); none on a client row.
  eventSalespeople: salespersonRefSchema.array().optional(),
  source: z.string().nullable(), totalCents: z.number().int().nullable(),
  receivedCents: z.number().int().nullable(), balanceCents: z.number().int().nullable(),
  lastActivity: timestamp, nextFollowUp: timestamp.nullable(),
  bookedAt: timestamp.nullable(), eventStatus: eventStatusSchema.nullable(),
  // On lead, event and proposal rows: a proposal's status is its lead's.
  leadStatus: leadStatusSchema.nullable(),
  versionNumber: z.number().int().nullable(),
});
export type SalesRow = z.infer<typeof salesRowSchema>;
// The tracker's list comes in portions of one kind of record each, in this
// order; a lead comes with its proposals.
export const salesPortionKinds = ["lead", "client", "event"] as const;
export type SalesPortionKind = (typeof salesPortionKinds)[number];
export const salesClientSchema = z.object({
  clientId: id, events: z.array(z.object({
    eventId: id, title: z.string(), status: eventStatusSchema,
    eventDate: localDate, bookedAt: timestamp.nullable(),
    // Received and Balance Due only for a person who may see the event's payments.
    totalCents: z.number().int().nullable(), receivedCents: z.number().int().nullable(),
    balanceCents: z.number().int().nullable(),
    proposals: z.array(z.object({ id, title: z.string(), leadStatus: leadStatusSchema,
      versions: z.array(z.object({ id, number: z.number().int(), totalCents: z.number().int().nullable() })) })),
  })),
  eventCount: z.number().int(), lifetimeBookedCents: z.number().int(),
});
export const salesReportSchema = z.object({
  // Proposals by their lead's status.
  pipeline: z.array(z.object({ status: leadStatusSchema, count: z.number().int(), totalCents: z.number().int() })),
  bookedByMonth: z.array(z.object({ month: z.string(), count: z.number().int(), totalCents: z.number().int() })),
  winBySalesperson: z.array(z.object({ owner: z.string(), wins: z.number().int(), decided: z.number().int(), rate: z.number().nullable() })),
  winBySource: z.array(z.object({ source: z.string(), wins: z.number().int(), decided: z.number().int(), rate: z.number().nullable() })),
});

export function filterSalesRows(rows: SalesRow[], filter: SalesFilter) {
  const term = filter.search.toLocaleLowerCase();
  return rows.filter((row) =>
    (filter.kind === "all" || row.kind === filter.kind) &&
    (filter.history || !["finished", "canceled"].includes(row.eventStatus ?? "")) &&
    (!filter.stage || row.stage === filter.stage) &&
    (!filter.owner || row.ownerId === filter.owner) &&
    (!term || [row.client, row.title, row.source ?? ""].some((value) => value.toLocaleLowerCase().includes(term)))
  ).sort((a, b) => {
    if (filter.sort === "client") return a.client.localeCompare(b.client) || a.id.localeCompare(b.id);
    if (filter.sort === "total") return (b.totalCents ?? -1) - (a.totalCents ?? -1) || a.id.localeCompare(b.id);
    if (filter.sort === "eventDate") return (a.eventDate ?? "9999").localeCompare(b.eventDate ?? "9999") || a.id.localeCompare(b.id);
    return b.lastActivity.localeCompare(a.lastActivity) || a.id.localeCompare(b.id);
  });
}

// The Client / record cell: the client once, then the record's own
// name when it differs; no leading "· " when there is no client.
export function clientRecord(row: Pick<SalesRow, "client" | "title">) {
  const client = row.client.trim();
  const title = row.title.trim();
  if (!client) return title;
  if (!title || title.toLocaleLowerCase() === client.toLocaleLowerCase()) return client;
  return `${client} · ${title}`;
}

export function salesCsv(rows: SalesRow[]) {
  const quote = (value: string | number | null) => {
    const content = String(value ?? "");
    const safe = /^[\s]*[=+@-]/.test(content) && typeof value === "string" ? `'${content}` : content;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return ["Type,Client,Title,Event date,Event type,Stage,Salesperson,Source,Total,Received,Balance,Last activity,Next follow-up",
    ...rows.map((row) => [row.kind, row.client, row.title, row.eventDate, row.eventType,
      pipelineStatusSchema.safeParse(row.stage).success ? pipelineLabels[row.stage as keyof typeof pipelineLabels] : row.stage,
      row.owner, row.source, row.totalCents === null ? null : row.totalCents / 100,
      row.receivedCents === null ? null : row.receivedCents / 100,
      row.balanceCents === null ? null : row.balanceCents / 100,
      row.lastActivity, row.nextFollowUp].map(quote).join(","))].join("\r\n");
}

// Sales › Overview: four tiles and a short Needs action list. A tile
// is null when the viewer's role may not see what it adds up (no tiles at all
// without Leads read).
export const salesNeedsActionKinds = ["proposal", "contract", "invoice"] as const;
export const salesOverviewSchema = z.object({
  // Leads first booked this New York month and what they are worth: null while
  // none of them has a total.
  bookedThisMonth: z.object({ count: z.number(), cents: z.number().nullable() }).nullable(),
  // The current versions' totals of the open leads' proposals (not Closed or Lost).
  pipelineCents: z.number().nullable(),
  // Leads received in the last 90 days that reached Closing or later.
  conversion: z.object({ rate: z.number().nullable(), leads: z.number(), converted: z.number() }).nullable(),
  // Booked events starting in the next 7 days.
  eventsNext7Days: z.number().nullable(),
  // At most 8, soonest event first: proposals waiting on a reply (P sent),
  // leads at Closing whose event has no signed contract, and unpaid invoices.
  // A proposal's lead may have no event, and no date, yet.
  needsAction: z.object({
    kind: z.enum(salesNeedsActionKinds),
    id,
    leadId: id.nullable(),
    eventId: id.nullable(),
    title: z.string(),
    eventStartsAt: timestamp.nullable(),
    amountCents: z.number().nullable(),
  }).array().max(8),
});
export type SalesOverview = z.infer<typeof salesOverviewSchema>;
export const SALES_NEEDS_ACTION_LIMIT = 8;
