import { isAdminRole, type Actor, type Role } from "./access";
import type { BeoContact, BeoContent } from "./beo";
import { policyState } from "./policy-scope";

// ADR-07: the API and browser share this map. Database queries enforce row
// ownership separately; an action never grants access to another owner's row.
const common = [
  "auth.read",
  "venues.read",
  "events.read",
  "inventory.read",
  "recipes.read",
  "search.read",
  "attachments.read",
  "time.record",
  "time.read",
  // Staff directory: everyone reads it and edits their own phone number
  // and SMS consent; record modules limit the fields. users.manage edits everything.
  "staff.read",
  "staff.update_self",
  // Business settings and lists: forms read them; Admin changes them.
  "settings.read",
  // Tasks: everyone creates tasks and works the ones they can see;
  // taskScope limits which ones. Assigning others needs tasks.delegate.
  "tasks.read",
  "tasks.write",
  // Their own notifications and email preferences.
  "notifications.read",
  // Messages: every signed-in user messages any other; who is in
  // each conversation decides what they read. Admins post announcements.
  "messages.use",
  "sops.read",
  // Approval requests: anyone may have made one or be its approver;
  // the engine checks who may see, decide or withdraw each request.
  "approvals.read",
  "approvals.write",
  // Production, BEOs and Vendors are their own areas in the roles and
  // permissions editor. Everyone reads them today, as they did when
  // these screens were guarded by events.read and inventory.read.
  "production.read",
  "beos.read",
  "vendors.read",
  // Marketing › Photos: everyone looks; Sales roles and Admin change.
  "marketing.read",
] as const;
const sales = [
  "clients.read",
  "clients.write",
  "venues.write",
  "events.write",
  "leads.read",
  "leads.create",
  "leads.update",
  "leads.convert",
  "leads.merge",
  // Proposals: on the events the user can open.
  "proposals.read",
  "proposals.write",
  "bookings.record",
  "addendums.record",
  "payments.record",
  "rentals.write",
  "inventory.rentals.move",
  "marketing.write",
  "inventory.count",
  "inventory.move",
] as const;
const inventory = [
  "inventory.write",
  "vendors.write",
  "inventory.count",
  "inventory.move",
] as const;
const kitchen = [
  "inventory.ingredients.count",
  "inventory.rentals.move",
  "inventory.count",
  "inventory.move",
] as const;
const adminOnly = [
  "users.manage",
  "settings.manage",
  "inventory.sections",
  "leads.assign",
  "rentals.approve",
  "order_lists.approve",
  // Admin live text editing: change the app's built-in wording.
  "copy.edit",
  // Admin live layout editing: change page layouts, columns, field
  // boxes, custom cards and their colors. Every Admin has it.
  "layout.edit",
  // Help guides: write, reorder, publish and delete the
  // "How do I…" guides. Outside the Roles & permissions areas: Admin only.
  "help.manage",
  // Analytics › Overview: the yearly targets. Outside the Roles & permissions
  // areas: Admin only, whoever reads the reports.
  "analytics.targets",
] as const;
// The Software Engineer's alone, Admin's too left out. Outside the Roles &
// permissions areas, so the matrix can't grant them to another role.
export const engineerOnly = [
  // Developer › Connections and the data behind it (/api/admin): outside
  // services, system status, background jobs, collector health, the SMS outbox
  // and usage.
  "developer.read",
  // App analytics: the usage reports and the collection switch.
  "usage.analytics",
  // Developer › Roles & Access: the roles themselves (add, rename, remove,
  // restore) and each role's level in each area. Everyone reads both, for
  // pickers and their own access; giving a person a role is users.manage.
  "roles.manage",
  // Developer › Imports: every spreadsheet importer.
  "imports.run",
  // Developer › Navigation: the sidebar's arrangement, and which roles see each
  // heading and tab. Everyone reads both, to draw their own sidebar.
  "navigation.manage",
] as const;
// Contact details and staff notes, and item and recipe costs: every
// built-in role but Part Time Staff by default, through the "Contact details"
// and "Costs" areas, so an Admin can change either for any role.
const details = ["contacts.read", "costs.read"] as const;
// Staff pay (area): everyone's rates, hours and payroll. Admin and Software
// Engineer read and edit it; other roles only when an Admin grants it. Everyone
// reads their own hours and earnings without it.
const staffPay = ["staff.pay.read", "staff.pay.write"] as const;
export const actions = [
  ...new Set([
    ...common,
    ...sales,
    ...inventory,
    ...kitchen,
    ...adminOnly,
    ...engineerOnly,
    ...staffPay,
    ...details,
    // Changing a staff member's role from the staff directory, one by one or in
    // bulk: Admin and Technical. Only an Admin grants or removes Admin, and only
    // a Software Engineer grants or removes Software Engineer.
    "staff.roles",
    // Adding and removing people's skills: Admin; other roles only
    // when an Admin gives them Write on Staff directory in Roles & permissions.
    "staff.skills.write",
    "events.status",
    // Naming an event's Production Leads: Admin and Sales Manager.
    "events.production_leads",
    // Assigning tasks to other people: every built-in
    // role but Part Time Staff by default.
    "tasks.delegate",
    // The dashboard's "Needs delegation" section and task templates:
    // Admin, Technical, Sales Manager and Kitchen Lead.
    "tasks.triage",
    "tasks.templates",
    // How many tasks someone else finished, on their staff page: Admin and
    // Sales Manager.
    "tasks.completed.read",
    // The Analytics heading. analyticsScope decides how much of it: every tab
    // and record, or a salesperson's Sales tab with their own leads.
    "analytics.read",
    // Role home and read-only operational summaries.
    "home.kitchen",
    "reports.operations.read",
    "rentals.apply_directly",
    // Master inventory changes: staff with this action submit rental
    // and service item edits as a batch; rentals.apply_directly applies them
    // without approval.
    "inventory.changes.request",
    // Order lists: Admin and Kitchen Lead build, edit and submit them;
    // order_lists.approve decides them.
    "order_lists.write",
    "inventory.consumables.count",
    "recipes.write",
    "attachments.write",
    "sops.write",
    // Email templates for clients: Admin and Sales Manager manage
    // them; Influencers templates follow marketing.write.
    "email_templates.manage",
  ] as const),
];
export type Action = (typeof actions)[number];
type Rule = (actor: Actor) => boolean;
const allow: Rule = () => true;
const grants = (
  ...allowed: (readonly Action[])[]
): Partial<Record<Action, Rule>> =>
  Object.fromEntries(allowed.flat().map((action) => [action, allow]));

export const permissionMap: Record<Role, Partial<Record<Action, Rule>>> = {
  admin: grants(actions.filter((action) => !(engineerOnly as readonly Action[]).includes(action))),
  technical: {
    ...grants(common, sales, inventory, details, [
      "staff.roles",
      "recipes.write",
      "attachments.write",
      "inventory.consumables.count",
      "inventory.changes.request",
      "tasks.delegate",
      "tasks.triage",
      "tasks.templates",
      "reports.operations.read",
    ]),
  },
  sales_manager: {
    ...grants(common, sales, inventory, details, [
      "recipes.write",
      "attachments.write",
      "sops.write",
      "events.production_leads",
      "rentals.apply_directly",
      "inventory.consumables.count",
      "inventory.changes.request",
      "tasks.delegate",
      "tasks.triage",
      "tasks.templates",
      "tasks.completed.read",
      "analytics.read",
      "reports.operations.read",
      "email_templates.manage",
    ]),
  },
  // The seeded rules that were "full-time or above" are plain grants;
  // Part Time Staff simply doesn't have them.
  salesperson: grants(common, sales, details, [
    "events.status",
    "attachments.write",
    "inventory.consumables.count",
    "inventory.changes.request",
    // Recipes: the kitchen and staff edit them.
    "recipes.write",
    "tasks.delegate",
    "analytics.read",
  ]),
  kitchen_lead: grants(common, inventory, kitchen, details, [
      "recipes.write",
      "attachments.write",
      "sops.write",
      "tasks.delegate",
      "tasks.triage",
      "tasks.templates",
      "order_lists.write",
      "home.kitchen",
      "inventory.consumables.count",
      "inventory.changes.request",
  ]),
  kitchen_staff: grants(common, kitchen, details, [
    "recipes.write",
    "home.kitchen",
    "inventory.consumables.count",
    "inventory.changes.request",
    "tasks.delegate",
  ]),
  staff: grants(common, details, [
    "recipes.write",
    "inventory.count",
    "inventory.move",
    "inventory.rentals.move",
    "inventory.consumables.count",
    "inventory.changes.request",
    "tasks.delegate",
  ]),
  part_time_staff: grants(common),
  // Staff's access plus Marketing editing and assigning tasks; no
  // Leads, Clients, Proposals or Sales.
  marketing: grants(common, details, [
    "marketing.write",
    "tasks.delegate",
    "recipes.write",
    "inventory.count",
    "inventory.move",
    "inventory.rentals.move",
    "inventory.consumables.count",
    "inventory.changes.request",
  ]),
  // Everything an Admin can do, and engineerOnly.
  software_engineer: grants(actions),
};
const defaultCan = (actor: Actor, action: Action): boolean =>
  permissionMap[actor.role]?.[action]?.(actor) ?? false;

// The stored roles and permissions matrix plugs in here
// (shared/role-permissions.ts). It answers null for an action the matrix leaves
// at the role's built-in rule, so with no matrix loaded, or one equal to the
// seeded defaults, every answer is the built-in rule below.
export type PolicyHooks = {
  can: (actor: Actor, action: Action) => boolean | null;
  scope: (actor: Actor, record: ScopedRecord) => Scope | null;
};
const hooks = policyState<PolicyHooks | null>(null);
export const setPolicyHooks = (next: PolicyHooks | null) => {
  hooks.set(next);
};
export const can = (actor: Actor, action: Action): boolean =>
  hooks.get()?.can(actor, action) ?? defaultCan(actor, action);
// Built-in answers, for deriving the seeded matrix (never reads the stored one).
export const builtInCan = defaultCan;

type StockItem = { kind: string; subtype: string | null };
export function canCountItem(actor: Actor, item: StockItem) {
  if (isAdminRole(actor.role)) return true;
  if (item.kind === "rental") return can(actor, "inventory.rentals.move");
  if (item.kind !== "consumable") return can(actor, "inventory.write");
  return can(
    actor,
    item.subtype === "ingredient"
      ? "inventory.ingredients.count"
      : "inventory.consumables.count",
  );
}
export const canMoveItem = (actor: Actor, item: StockItem) =>
  can(
    actor,
    item.kind === "rental" ? "inventory.rentals.move" : "inventory.write",
  );

export type Scope = "all" | "own" | "staffed" | "none";
export type ScopedRecord = "client" | "lead" | "event" | "task" | "analytics";
// Each built-in role's seeded record scopes. They seed the Roles & permissions
// matrix (Own for "own" and "staffed"); a changed cell replaces them.
// Tasks: "own" is the tasks a person is assigned to, oversees or
// created; "all" adds the communal list.
// Analytics: "own" is the Sales tab, for the person's own leads.
export const recordScopes: Record<Role, Record<ScopedRecord, Scope>> =
  {
    admin: { client: "all", lead: "all", event: "all", task: "all", analytics: "all" },
    technical: { client: "all", lead: "all", event: "all", task: "all", analytics: "none" },
    sales_manager: { client: "all", lead: "all", event: "all", task: "all", analytics: "all" },
    salesperson: { client: "own", lead: "own", event: "own", task: "all", analytics: "own" },
    kitchen_lead: { client: "none", lead: "none", event: "staffed", task: "all", analytics: "none" },
    kitchen_staff: { client: "none", lead: "none", event: "staffed", task: "all", analytics: "none" },
    staff: { client: "none", lead: "none", event: "staffed", task: "all", analytics: "none" },
    part_time_staff: { client: "none", lead: "none", event: "staffed", task: "own", analytics: "none" },
    // Marketing reads every event (Events = Read), not only the
    // ones they work.
    marketing: { client: "none", lead: "none", event: "all", task: "all", analytics: "none" },
    software_engineer: { client: "all", lead: "all", event: "all", task: "all", analytics: "all" },
  };
export const clientScope = (actor: Actor): Scope =>
  hooks.get()?.scope(actor, "client") ?? recordScopes[actor.role].client;
// Admin, Technical and Sales Manager see all leads; salespeople see their own.
export const leadScope = (actor: Actor): Scope =>
  hooks.get()?.scope(actor, "lead") ?? recordScopes[actor.role].lead;
// Whether someone reads leads at all, and so may open the ones in their scope.
export const readsLeads = (actor: Actor): boolean =>
  can(actor, "leads.read") && leadScope(actor) !== "none";
// Whose leads Marketing › Influencers › Social Leads lists for someone: for a
// person who reads leads the ones they may read, all or their own; for anyone
// else all of them with marketing.write, and none without it.
export const socialLeadScope = (actor: Actor): "all" | "own" | "none" => {
  if (readsLeads(actor)) return leadScope(actor) === "all" ? "all" : "own";
  return can(actor, "marketing.write") ? "all" : "none";
};
export const eventScope = (actor: Actor): Scope =>
  hooks.get()?.scope(actor, "event") ?? recordScopes[actor.role].event;
// How much of Analytics someone reads: "all" is every tab and record, "own" only
// the Sales tab and their own leads.
export const analyticsScope = (actor: Actor): Scope =>
  hooks.get()?.scope(actor, "analytics") ?? recordScopes[actor.role].analytics;
export const timeReportScope = (actor: Actor): "all" | "own" =>
  isAdminRole(actor.role) || actor.role === "sales_manager" ? "all" : "own";
// Tasks: the Tasks level decides. Own sees the tasks a
// person is assigned to, oversees or created; Read and Write also see every task
// (the communal list).
export const taskScope = (actor: Actor): "all" | "own" =>
  (hooks.get()?.scope(actor, "task") ?? recordScopes[actor.role].task) === "own" ? "own" : "all";
// Changing a task's details, assignees or managers: its creator, a manager, or
// anyone who may delegate. Assignees who can't still update status, checklist and
// comments.
// Approval requests: people see the requests they made and those their
// role approves; Admin sees all. Only the approver role or Admin decides one.
export const approvalScope = (actor: Actor): "all" | "own_and_role" =>
  isAdminRole(actor.role) ? "all" : "own_and_role";
// A custom role decides what its based-on role decides.
export const mayDecideApproval = (actor: Actor, approverRole: string) =>
  isAdminRole(actor.role) || actor.role === approverRole;
// One of a "needs approval" task's managers, or an Admin, approves it
// (or sends it back); Admin sees every task waiting for approval.
export const mayApproveTask = (actor: Actor, managerIds: string[]) =>
  isAdminRole(actor.role) || managerIds.includes(actor.userId);
export const approvesEveryTask = (actor: Actor) => isAdminRole(actor.role);
export const mayManageTask = (
  actor: Actor,
  task: { createdBy: string | null; managerIds: string[] },
) =>
  can(actor, "tasks.delegate") ||
  task.createdBy === actor.userId ||
  task.managerIds.includes(actor.userId);
export const mayOverrideStatus = (
  actor: Actor,
  event: { assignedSalespersonId: string | null },
) =>
  can(actor, "events.status") &&
  (isAdminRole(actor.role) || event.assignedSalespersonId === actor.userId);
// A lead's own page: Admin, or one of the lead's salespeople, may set any
// status from any status.
export const mayOverrideLeadStatus = (actor: Actor, salespersonIds: readonly (string | null)[]) =>
  isAdminRole(actor.role) || salespersonIds.includes(actor.userId);
export const mayCloseLead = (actor: Actor, assignedSalespersonId: string | null) =>
  isAdminRole(actor.role) || assignedSalespersonId === actor.userId;

// The kitchen menu: managers who edit events, and the Kitchen Lead, who
// plans the quantities.
export const mayEditKitchenMenu = (actor: Actor) =>
  can(actor, "events.write") || actor.role === "kitchen_lead";

// The pull list: only the Admin role builds it (groups,
// schedule, regenerate, line details, removing any line). Everyone else who can
// see the event searches, checks lines off, adds lines and removes their own
// unchecked ones.
export const managesPullList = (actor: Actor) => isAdminRole(actor.role);

// Only the Admin retries a failed preparation step.
export const mayRetryPreparationStep = (actor: Actor) => isAdminRole(actor.role);

// The Admin, the Sales Manager and the Salesperson add and remove pull
// list lines, change the lists' sections and regenerate the lists; everyone else
// who pulls checks lines off.
export const editsPullList = (actor: Actor) =>
  managesPullList(actor) || actor.role === "sales_manager" || actor.role === "salesperson";

// Production leads can see their event's full list; operational managers can
// see all lists and respond to readiness checks.
export const mayViewAllProduction = (actor: Actor) =>
  isAdminRole(actor.role) || actor.role === "sales_manager" || actor.role === "technical";
export const mayRespondToReadiness = (actor: Actor, productionLeadId: string | null) =>
  mayViewAllProduction(actor) || productionLeadId === actor.userId;

// Files inherit their parent resource's write permission in both the API and UI.
export const attachmentWriteActions = {
  lead: "leads.update",
  client: "clients.write",
  venue: "venues.write",
  vendor: "vendors.write",
  document: "attachments.write",
  event: "events.write",
  inventory_item: "inventory.write",
  recipe: "recipes.write",
  task: "tasks.write",
  sop: "sops.write",
  beo_area: "events.write",
  // A help guide's step screenshots.
  help_guide: "help.manage",
} as const satisfies Record<string, Action>;

export const canChangeProtectedDocumentType = (actor: Actor) => isAdminRole(actor.role);

// The BEO as one reader may see it. The single projection every BEO
// surface uses: the calendar detail, print and offline copies must call this and
// never re-derive what a role sees. Client and venue phones and emails are for
// roles that read Contact details; everyone else sees names and roles only. Nothing here
// ever returns a price, cost or payment: the content has no such field, and the
// projection rebuilds the content from named fields so a field added later is
// hidden until someone adds it here on purpose.
export function projectBeo(
  actor: Actor,
  content: BeoContent,
  { seesContacts = can(actor, "contacts.read") }: { seesContacts?: boolean } = {},
): BeoContent {
  const contact = (c: BeoContact): BeoContact => ({
    name: c.name,
    role: c.role,
    phone: seesContacts ? c.phone : "",
    email: seesContacts ? c.email : "",
  });
  return {
    header: { ...content.header },
    event: {
      title: content.event.title,
      client: content.event.client,
      pointOfContact: content.event.pointOfContact ? contact(content.event.pointOfContact) : null,
      venue: content.event.venue,
      address: content.event.address,
      venueContacts: content.event.venueContacts.map(contact),
      clientContacts: content.event.clientContacts.map(contact),
      contactHidden: !seesContacts,
    },
    summary: { ...content.summary },
    foodSetup: content.foodSetup,
    staff: { ...content.staff, productionLeadPhone: seesContacts ? content.staff.productionLeadPhone : "" },
    timeline: content.timeline,
    equipment: content.equipment,
    runOfShow: content.runOfShow,
    rentalDivision: content.rentalDivision,
    layout: { ...content.layout },
    setupCleanup: { ...content.setupCleanup },
    notes: { ...content.notes },
    guestRestrictions: content.guestRestrictions ?? null,
    pullLists: content.pullLists ?? [],
    pullTables: content.pullTables ?? [],
    // Drink packages and their items (no prices).
    drinks: content.drinks ?? null,
  };
}
