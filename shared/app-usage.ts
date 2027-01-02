import { z } from "zod";
import { id, timestamp } from "./schema-primitives";

// App usage analytics: how the app is used, in counts and timings, so the
// slow workflows show. An event holds only the fields below, each from a fixed
// list or a number. There is no free-text field: nothing anyone typed, read or
// said can be stored. People and records are stored as codes the server makes
// (worker/records/settings/app-usage.ts), never as ids.

export const usageEventKinds = ["active", "click", "step", "error", "repeat"] as const;
export type UsageEventKind = (typeof usageEventKinds)[number];

// Records an event can be about. A lead, its event and the event's
// proposals, BEOs and tasks share one job code, so a job is followed from
// inquiry to booking.
export const usageRecordKinds = ["lead", "client", "event", "proposal", "beo", "task"] as const;
export type UsageRecordKind = (typeof usageRecordKinds)[number];

// Every screen, as its route pattern (src/app/router.tsx). Print views and
// the offline copies record nothing, so they are not listed.
// tests/core/app-usage.test.ts fails when the router gains a page this list
// doesn't name.
export const usageScreens = [
  "/", "/sign-in",
  "/leads", "/leads/contracts", "/leads/payment", "/leads/dashboard", "/leads/:id", "/leads/:id/proposal",
  "/clients/:id",
  "/proposals", "/proposals/:id/edit", "/proposals/:id/options", "/proposals/:id/options/:optionId/edit", "/proposals/:id",
  "/sales/overview", "/sales/pipeline", "/sales/past-events", "/sales/invoices", "/sales/invoices/:id",
  "/sales/network", "/sales/analytics", "/sales/pricing", "/sales/time-tracking",
  "/marketing/overview", "/marketing/socials", "/marketing/influencers", "/marketing/influencers/:id",
  "/marketing/partners", "/marketing/events", "/marketing/orders", "/marketing/movies", "/marketing/other-events",
  "/marketing/seo", "/marketing/website", "/marketing/analytics", "/marketing", "/marketing/notes",
  "/documents/overview", "/documents", "/documents/templates", "/documents/beos", "/documents/notes", "/documents/:id",
  "/inventory", "/inventory/order", "/inventory/orders/:id", "/inventory/order/approvals", "/inventory/bar",
  "/inventory/counts/:id", "/inventory/photos", "/inventory/:id",
  "/kitchen/ingredients", "/kitchen/overview", "/kitchen/events/:id", "/kitchen/menus", "/kitchen/packages", "/kitchen/photos",
  "/recipes", "/recipes/client", "/recipes/:id",
  "/events/overview", "/events/:id", "/events/:id/operations", "/events/:id/beo/:beoId", "/events/:id/beo/:beoId/edit",
  "/events/beos", "/beos", "/production",
  "/venues/:id", "/vendors", "/vendors/:id",
  "/analytics", "/analytics/:tab",
  "/staff", "/staff/:id", "/staffing/my-schedule", "/staffing/schedule", "/staffing/notes", "/staffing/payroll",
  "/compensation/hours", "/compensation/earnings", "/compensation/staff-hours", "/compensation/payroll",
  "/notes/:id", "/profile",
  "/tasks", "/tasks/all", "/tasks/templates", "/tasks/:id", "/sops", "/sops/:id",
  "/settings", "/settings/imports/files/proposals", "/settings/imports/files/beos", "/settings/imports/log/:id",
  "/settings/imports/:module", "/settings/collector", "/settings/usage", "/settings/operations",
  "/company-settings", "/company-settings/:view", "/developer", "/developer/:view",
  "/:group/p/:tab",
  "/help", "/help/guides", "/help/guides/:id", "/help/guides/:id/edit", "/help/changelog",
  "/messages", "/messages/:id",
  // Any address no route matches (Page not found).
  "*",
] as const;
export type UsageScreen = (typeof usageScreens)[number];

// The record a screen is about, when its address names one: the kind and
// which part of the pattern holds its id.
const screenRecords: Partial<Record<UsageScreen, { kind: UsageRecordKind; param: string }>> = {
  "/leads/:id": { kind: "lead", param: ":id" },
  "/leads/:id/proposal": { kind: "lead", param: ":id" },
  "/clients/:id": { kind: "client", param: ":id" },
  "/proposals/:id": { kind: "proposal", param: ":id" },
  "/proposals/:id/edit": { kind: "proposal", param: ":id" },
  "/proposals/:id/options": { kind: "proposal", param: ":id" },
  "/proposals/:id/options/:optionId/edit": { kind: "proposal", param: ":id" },
  "/events/:id": { kind: "event", param: ":id" },
  "/events/:id/operations": { kind: "event", param: ":id" },
  "/events/:id/beo/:beoId": { kind: "beo", param: ":beoId" },
  "/events/:id/beo/:beoId/edit": { kind: "beo", param: ":beoId" },
  "/kitchen/events/:id": { kind: "event", param: ":id" },
  "/tasks/:id": { kind: "task", param: ":id" },
};

export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const patterns = usageScreens.filter((screen) => screen !== "*").map((screen) => ({
  screen,
  parts: screen.split("/").filter(Boolean),
}));

export type UsageScreenContext = {
  screen: UsageScreen;
  record: { kind: UsageRecordKind; id: string } | null;
};

// The route pattern of an address (never the address itself) and the record
// it names, if any. A literal part beats a parameter, as in the router, so
// /leads/dashboard is not a lead.
export function screenFor(pathname: string): UsageScreenContext {
  const parts = pathname.split("/").filter(Boolean);
  let best: { screen: UsageScreen; parts: string[]; literals: number } | null = null;
  for (const pattern of patterns) {
    if (pattern.parts.length !== parts.length) continue;
    if (!pattern.parts.every((part, index) => part.startsWith(":") || part === parts[index])) continue;
    const literals = pattern.parts.filter((part) => !part.startsWith(":")).length;
    if (!best || literals > best.literals) best = { screen: pattern.screen, parts: pattern.parts, literals };
  }
  if (!best) return { screen: "*", record: null };
  const named = screenRecords[best.screen];
  const value = named ? parts[best.parts.indexOf(named.param)] : undefined;
  return {
    screen: best.screen,
    record: named && value && uuidPattern.test(value) ? { kind: named.kind, id: value.toLowerCase() } : null,
  };
}

// Recording names on controls, set by developers in the code as
// data-usage="<name>" on a button or link. Never a label, never anything from
// the data. The label is what the App analytics page shows.
export const usageControlLabels = {
  "lead.new": "New Lead",
  "lead.save": "Create Lead",
  "lead.open-event": "Open Event",
  "proposal.new": "New Proposal",
  "proposal.create": "Create Proposal",
  "proposal.edit": "Edit Proposal",
  "proposal.send": "Mark Proposal Sent",
  "beo.edit": "Edit BEO",
  "beo.save": "Save BEO",
  "staffing.open": "Open in Schedule",
  "task.new": "New Task",
  "task.save": "Create Task",
  "undo": "Undo",
} as const;
export type UsageControl = keyof typeof usageControlLabels;
export const usageControls = Object.keys(usageControlLabels) as [UsageControl, ...UsageControl[]];

// Named points in a workflow, sent by the screens the moment they happen.
export const usageStepLabels = {
  "lead.created": "Lead Created",
  "lead.inquiry-opened": "Inquiry Opened",
  "lead.first-response": "First Response",
  "lead.status-changed": "Lead Status Changed",
  "proposal.created": "Proposal Created",
  "proposal.sent": "Proposal Sent",
  "beo.opened": "BEO Opened",
  "beo.saved": "BEO Saved",
  "staffing.opened": "Staffing Opened",
  "staff.assigned": "Staff Assigned",
  "task.created": "Task Created",
} as const;
export type UsageStep = keyof typeof usageStepLabels;
export const usageSteps = Object.keys(usageStepLabels) as [UsageStep, ...UsageStep[]];

export type UsageName = UsageControl | UsageStep;
export const usageNameLabel = (name: string): string =>
  (usageControlLabels as Record<string, string>)[name] ?? (usageStepLabels as Record<string, string>)[name] ?? name;

// An error's code, as the API sends it (VALIDATION_FAILED) or one of the
// screen's own (below). A code, never a message.
export const usageErrorCodePattern = /^[A-Z][A-Z0-9_]{1,47}$/;
export const screenErrorCodes = {
  // A form refused to save before asking the API (a required field, a bad value).
  validation: "FORM_BLOCKED",
  // A screen that failed to load or crashed.
  page: "PAGE_ERROR",
} as const;

// A tab's session code: random, made in the browser, never tied to a person.
export const usageSessionPattern = /^[a-z0-9]{16}$/;

// Longest single stretch of active time an event may report.
export const MAX_ACTIVE_MS = 12 * 60 * 60_000;
// Most events one request may carry; more are refused.
export const MAX_USAGE_BATCH = 200;
// Detail is kept this many days; daily totals this many months.
export const USAGE_DETAIL_DAYS = 30;
export const USAGE_TOTALS_MONTHS = 12;
// A figure built from fewer people than this is not shown.
export const USAGE_MIN_PEOPLE = 3;

const control = z.enum(usageControls);
const step = z.enum(usageSteps);
const screen = z.enum(usageScreens);
const recordKind = z.enum(usageRecordKinds);
const errorCode = z.string().max(48).regex(usageErrorCodePattern);

// One event as the browser sends it. Strict: an unknown field fails, and so
// does any value outside the lists or longer than a code.
export const usageEventInputSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("active"), at: timestamp, screen, durationMs: z.number().int().min(1).max(MAX_ACTIVE_MS), recordKind: recordKind.optional(), recordId: id.optional() }),
  z.strictObject({ kind: z.literal("click"), at: timestamp, screen, name: control, recordKind: recordKind.optional(), recordId: id.optional() }),
  z.strictObject({ kind: z.literal("step"), at: timestamp, screen, name: step, recordKind: recordKind.optional(), recordId: id.optional() }),
  z.strictObject({ kind: z.literal("error"), at: timestamp, screen, errorCode, name: control.optional(), recordKind: recordKind.optional(), recordId: id.optional() }),
  z.strictObject({ kind: z.literal("repeat"), at: timestamp, screen, name: control, count: z.number().int().min(1).max(1000), recordKind: recordKind.optional(), recordId: id.optional() }),
]).refine((event) => (event.recordKind === undefined) === (event.recordId === undefined), "A record needs its kind and id.");
export type UsageEventInput = z.infer<typeof usageEventInputSchema>;

// POST /api/app-usage/events. Each event is checked on its own, so one bad
// event is dropped and the rest are kept.
export const usageBatchSchema = z.strictObject({
  session: z.string().regex(usageSessionPattern),
  events: z.array(z.unknown()).max(MAX_USAGE_BATCH),
});
export const usageBatchResultSchema = z.object({ accepted: z.number().int().min(0) });

// GET /api/app-usage/status: whether events are collected. Collection needs
// the Admin's switch on and the server's code secret set.
export const usageStatusSchema = z.object({
  enabled: z.boolean(),
  configured: z.boolean(),
  collecting: z.boolean(),
});
export type UsageStatus = z.infer<typeof usageStatusSchema>;
// PUT /api/app-usage/collection (Admin).
export const usageCollectionInputSchema = z.strictObject({ enabled: z.boolean() });
// The `usage` settings row.
export const usageSettingSchema = z.object({ enabled: z.boolean().default(true) });
