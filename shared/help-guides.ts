import { z } from "zod";
import { roleKeyOf, roleKeySchema, type Actor } from "./access";
import { can, type Action } from "./policy";
import { sopContentSchema } from "./sops";
import { id, text, timestamp } from "./schema-primitives";

// Help guides: the "How do I…" tutorials Help & resources lists.
// Admins write them (help.manage); everyone reads the published ones their role
// may see on pages they may open.

// The on-page elements a walkthrough step points at: a stable `data-guide`
// attribute on the element (docs/features/help-guides.md). The server stores
// any well-formed key, so a key added to a screen later works without a server
// change; this list names the ones the app has, for the editor's "Points at".
// Renaming a key here or on a screen needs a data migration that rewrites the
// stored steps (help_guides.steps), like a renamed wording key.
export const guideTargets: Record<string, { label: string; path: string }> = {
  "leads.new-lead": { label: "New Lead", path: "/leads" },
  "proposals.new-proposal": { label: "New Proposal", path: "/proposals" },
  "events.new-event": { label: "New Event", path: "/events/overview" },
  "beos.new-beo": { label: "New BEO", path: "/events/beos" },
  "inventory.start-count": { label: "Start Stock Count", path: "/inventory" },
  "inventory.new-order-list": { label: "New Order List", path: "/inventory/order" },
  "kitchen.events": { label: "Kitchen Menus (Upcoming Events)", path: "/kitchen/overview" },
  "staff.availability": { label: "My Availability", path: "/profile" },
  "compensation.add-time": { label: "Add Time", path: "/compensation/hours" },
  "compensation.submit-hours": { label: "Submit Hours", path: "/compensation/hours" },
};
export const guideKeyPattern = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/;
export const guideTargetLabel = (key: string) => guideTargets[key]?.label ?? key;

// A page in the app, as the hash router names it ("/leads", "/events/beos").
const appPath = text(200).regex(/^\/[A-Za-z0-9\-_/.]*$/, "Choose a page in the app.");
// A guide's page may be a sub-tab ("/company-settings/setup?tab=lists").
const guidePage = text(200).regex(/^\/[A-Za-z0-9\-_/.]*(\?tab=[a-z-]+)?$/, "Choose a page in the app.");

export const guideTargetSchema = z.object({
  key: text(100).regex(guideKeyPattern, "Pick a button on the page."),
  path: appPath,
});
export type GuideTarget = z.infer<typeof guideTargetSchema>;
export const guideStepSchema = z.object({
  title: text(200).min(1, "Give every step a title."),
  // The same rich text as SOPs (tiptap JSON).
  content: sopContentSchema,
  // An uploaded picture (an attachment on the guide, record type help_guide).
  screenshotId: id.nullable().default(null),
  target: guideTargetSchema.nullable().default(null),
});
export type GuideStep = z.infer<typeof guideStepSchema>;
export const guideInputSchema = z.object({
  title: text(200).min(1, "Enter the question the guide answers."),
  area: text(100).min(1, "Enter an area."),
  path: guidePage,
  // Empty: everyone who may open the page.
  roles: z.array(roleKeySchema).max(50).default([]),
  published: z.boolean().default(false),
  steps: z.array(guideStepSchema).min(1, "Add at least one step.").max(50, "A guide has at most 50 steps."),
});
export type GuideInput = z.input<typeof guideInputSchema>;
export const guideUpdateSchema = guideInputSchema.extend({ version: z.number().int().positive() });
export type GuideUpdate = z.input<typeof guideUpdateSchema>;
export const guideOrderSchema = z.object({ ids: z.array(id).min(1).max(500) });

export const guideSummarySchema = z.object({
  id,
  title: z.string(),
  area: z.string(),
  path: z.string(),
  roles: z.array(z.string()),
  published: z.boolean(),
  sortOrder: z.number().int(),
  stepCount: z.number().int(),
  version: z.number().int().positive(),
  updatedAt: timestamp,
  updatedBy: z.string().nullable(),
});
export type GuideSummary = z.infer<typeof guideSummarySchema>;
export const guideStepViewSchema = guideStepSchema.extend({
  // A short-lived link to the screenshot's display size; null without one.
  screenshotUrl: z.string().nullable(),
});
export type GuideStepView = z.infer<typeof guideStepViewSchema>;
export const guideSchema = guideSummarySchema.extend({ steps: z.array(guideStepViewSchema) });
export type Guide = z.infer<typeof guideSchema>;

// The read permission of the page a guide is about, by its first path
// segments (the longest match wins). A page not listed has no extra rule.
const pagePermissions: [string, Action][] = [
  ["/leads", "leads.read"],
  ["/clients", "clients.read"],
  ["/proposals", "proposals.read"],
  ["/events", "events.read"],
  ["/events/beos", "beos.read"],
  ["/beos", "beos.read"],
  ["/production", "production.read"],
  ["/inventory", "inventory.read"],
  ["/kitchen", "recipes.read"],
  ["/recipes", "recipes.read"],
  ["/vendors", "vendors.read"],
  ["/marketing", "marketing.read"],
  // Payroll's old address, which opens the new one.
  ["/staffing/payroll", "staff.pay.read"],
  ["/compensation/staff-hours", "staff.pay.read"],
  ["/compensation/payroll", "staff.pay.read"],
  ["/staff", "staff.read"],
  ["/tasks", "tasks.read"],
  ["/sops", "sops.read"],
  ["/analytics", "analytics.read"],
  ["/company-settings", "settings.manage"],
  // Developer's tabs, under the Company settings addresses they had too.
  ["/developer", "developer.read"],
  ["/company-settings/connections", "developer.read"],
  ["/company-settings/analytics", "developer.read"],
  ["/company-settings/imports", "developer.read"],
  ["/company-settings/navigation", "developer.read"],
  ["/settings/imports", "developer.read"],
];
// Longest address first: the first that matches a guide's page decides.
export const guidePages = [...pagePermissions].sort((a, b) => b[0].length - a[0].length);
export function guidePagePermission(path: string): Action | undefined {
  return guidePages.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`))?.[1];
}

// Who reads a guide: Admins read every guide, drafts too; anyone
// else a published guide whose roles include theirs (none listed = everyone)
// about a page they may open.
export function mayReadGuide(actor: Actor, guide: { published: boolean; roles: readonly string[]; path: string }) {
  if (can(actor, "help.manage")) return true;
  if (!guide.published) return false;
  if (guide.roles.length && !guide.roles.includes(roleKeyOf(actor)) && !guide.roles.includes(actor.role)) return false;
  const permission = guidePagePermission(guide.path);
  return !permission || can(actor, permission);
}
