import { adminRoles, isAdminRole, type Actor } from "./access";
import { analyticsScope, can, clientScope, leadScope } from "./policy";

// Contact details and costs follow the Roles & permissions areas of
// the same names, not the role's name.
export const seesContacts = (actor: Actor) => can(actor, "contacts.read");
const seesCosts = (actor: Actor) => can(actor, "costs.read");

export const fieldGroups = [
  "client_contact",
  "venue_contact",
  // Vendor contacts and the business's account number with them.
  "vendor_contact",
  "lead_contact",
  "internal_cost",
  "financials",
  "staff_contact",
] as const;
export type FieldGroup = (typeof fieldGroups)[number];
export type ViewContext = {
  assignedSalespersonId?: string | null;
  // Every salesperson of the event; any of them sees its financials.
  salespersonIds?: readonly string[] | null;
  // The staff member a staff_contact value belongs to.
  subjectUserId?: string | null;
  view?: "internal" | "internal_recipe" | "client_recipe" | "beo";
};
const fieldRules: Record<
  FieldGroup,
  (actor: Actor, context: ViewContext) => boolean
> = {
  client_contact: seesContacts,
  venue_contact: seesContacts,
  vendor_contact: seesContacts,
  lead_contact: (actor) => leadScope(actor) !== "none",
  internal_cost: seesCosts,
  financials: (actor, context) =>
    isAdminRole(actor.role) ||
    ["technical", "sales_manager"].includes(actor.role) ||
    (actor.role === "salesperson" &&
      (context.assignedSalespersonId === actor.userId ||
        (context.salespersonIds ?? []).includes(actor.userId))),
  // A staff member's phone number: Contact details, and the person themselves
  staff_contact: (actor, context) =>
    seesContacts(actor) ||
    (Boolean(context.subjectUserId) && context.subjectUserId === actor.userId),
};
export function canSeeField(
  actor: Actor,
  group: FieldGroup,
  context: ViewContext = {},
): boolean {
  if (
    context.view === "beo" &&
    (group === "internal_cost" || group === "financials")
  )
    return false;
  if (context.view === "client_recipe" && group === "internal_cost")
    return false;
  // Recipe costs follow the Costs area.
  if (context.view === "internal_recipe" && group === "internal_cost")
    return seesCosts(actor);
  return fieldRules[group](actor, context);
}

// An event's payment schedule and log: whoever may see the
// event's financials.
export const canSeePayments = (
  actor: Actor,
  context: ViewContext = {},
): boolean => canSeeField(actor, "financials", context);

// The budgets in the Lost Business report: whoever may see the financials of
// every lead it covers.
export const seesLostBudgets = (actor: Actor): boolean =>
  canSeePayments(actor, analyticsScope(actor) === "own" ? { assignedSalespersonId: actor.userId } : {});

// Who edits the schedule (the staffing sheet and the Grid) and sets everyone's
// availability: Admin and Sales Manager.
// Everyone else keeps My schedule. A custom role acts as its based-on role.
// It lives here, not with the schedule schemas, because the sidebar reads it
// on first load.
export const SCHEDULE_EDITOR_ROLES = [...adminRoles, "sales_manager"] as const;
export const editsSchedule = (actor: Pick<Actor, "role"> | null | undefined) =>
  actor != null && (SCHEDULE_EDITOR_ROLES as readonly string[]).includes(actor.role);

// Who gets Company settings › Company › Templates: the Admin (document templates) and
// whoever keeps an audience's company email templates. Here for the sidebar too.
export const keepsCompanyTemplates = (actor: Actor) =>
  (["settings.manage", "email_templates.manage", "marketing.write"] as const).some((action) => can(actor, action));

// Who gets Settings › My Templates: anyone who writes proposals (their own
// proposal templates), and anyone who drafts client emails or keeps an
// audience's company email templates. Marketing is readable by everyone, so
// reading it alone doesn't bring the tab.
export const keepsOwnTemplates = (actor: Actor) =>
  (["proposals.write", "clients.read", "email_templates.manage", "marketing.write"] as const).some((action) => can(actor, action));

// These paths describe the existing API shapes. Nested values and historical
// before/after snapshots pass through the very same projection.
type Rule =
  | FieldGroup
  | "lead_payload"
  | "duplicate_match"
  | "pricing"
  | "staff_notes"
  | "rental_cost"
  | { [key: string]: Rule };
const contact: Rule = { email: "client_contact", phone: "client_contact" };
const shapes = {
  client_contact: contact,
  client: { contacts: contact, possibleDuplicateOf: "duplicate_match" },
  venue: { contacts: "venue_contact" },
  vendor: { contacts: "vendor_contact", accountNumber: "vendor_contact" },
  lead: {
    email: "lead_contact",
    phone: "lead_contact",
    rawPayload: "lead_payload",
    lostBudgetCents: "financials",
  },
  inventory_item: {
    consumable: { unitCostCents: "internal_cost" },
    rental: {
      priceCents: "pricing",
      internalCostCents: "rental_cost",
      replacementCostCents: "rental_cost",
      vendorCostCents: "rental_cost",
    },
    service: { priceCents: "pricing", addons: { priceCents: "pricing" } },
  },
  // Address and staff ID follow the mobile number's rule.
  staff_member: {
    mobile: "staff_contact",
    address: "staff_contact",
    employeeId: "staff_contact",
    notes: "staff_notes",
  },
} satisfies Record<string, Rule>;
export type VisibilityShape = keyof typeof shapes;
function visible(actor: Actor, rule: string, context: ViewContext): boolean {
  if (rule === "rental_cost") return canSeeRentalCosts(actor, context);
  if (rule === "lead_payload")
    return canSeeField(actor, "client_contact", context);
  if (rule === "duplicate_match") return clientScope(actor) === "all";
  // Catalog selling prices are public to staff; BEOs omit all pricing.
  if (rule === "pricing") return context.view !== "beo";
  // Notes about a staff member: Contact details; being the person doesn't
  // grant them.
  if (rule === "staff_notes") return seesContacts(actor);
  return canSeeField(actor, rule as FieldGroup, context);
}
export const canSeeRentalCosts = (actor: Actor, context: ViewContext = {}) =>
  actor.role !== "staff" &&
  actor.role !== "kitchen_staff" &&
  actor.role !== "marketing" &&
  canSeeField(actor, "internal_cost", context);
function project(
  actor: Actor,
  value: unknown,
  rule: Rule,
  context: ViewContext,
): unknown {
  if (typeof rule === "string")
    return visible(actor, rule, context) ? value : null;
  if (Array.isArray(value))
    return value.map((item) => project(actor, item, rule, context));
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = { ...value };
  for (const [key, child] of Object.entries(rule)) {
    if (key in result)
      result[key] = project(actor, result[key], child, context);
  }
  return result;
}
export function serializeFields<T>(
  actor: Actor,
  shape: VisibilityShape,
  value: T,
  context: ViewContext = {},
): T {
  const result = project(actor, value, shapes[shape], context) as T;
  if (
    shape === "inventory_item" &&
    result &&
    typeof result === "object" &&
    "consumable" in result &&
    result.consumable
  ) {
    Object.assign(result.consumable, {
      costHidden: !canSeeField(actor, "internal_cost", context),
    });
  }
  return result;
}
export function redactFieldHistory(
  actor: Actor,
  shape: VisibilityShape,
  changes: Record<string, { before: unknown; after: unknown }>,
  context: ViewContext = {},
) {
  const rules: Record<string, Rule> = shapes[shape];
  return Object.fromEntries(
    Object.entries(changes).flatMap(([key, change]) => {
      const rule = rules[key];
      if (!rule) return [[key, change]];
      const masked = {
        before: project(actor, change.before, rule, context),
        after: project(actor, change.after, rule, context),
      };
      return JSON.stringify(masked.before) === JSON.stringify(masked.after)
        ? []
        : [[key, masked]];
    }),
  );
}

// Document builders pass named groups through the same rules as API records.
// BEO context suppresses every cost, total and payment even for Admin.
export function serializeFieldGroups<
  T extends Partial<Record<FieldGroup, unknown>>,
>(actor: Actor, groups: T, context: ViewContext = {}): T {
  return Object.fromEntries(
    Object.entries(groups).map(([group, value]) => [
      group,
      canSeeField(actor, group as FieldGroup, context) ? value : null,
    ]),
  ) as T;
}
