import { z } from "zod";
import { adminRoles, allRoleKeys, baseRole, builtinRoleLabels, isAdminRole, rolesInclude, roleKeyOf, roleKeysBasedOn, roleKeySchema, roles, type Actor, type Role } from "./access";
import {
  builtInCan,
  recordScopes,
  setPolicyHooks,
  type Action,
  type Scope,
  type ScopedRecord,
} from "./policy";
import { policyState } from "./policy-scope";

// Roles and permissions: what each role may read or write, area by
// area. The matrix is stored (role_permissions) and edited in Settings; it is
// seeded from the built-in rules in shared/policy.ts, so until an Admin changes a
// cell every answer is the built-in one. A changed cell replaces the built-in
// rule for that role in that area:
//   None  — nothing in the area.
//   Read  — read-only, every record.
//   Own   — read and write, only the records assigned to them (Leads, Clients,
//           Proposals, Events, BEOs; Tasks: the ones they are assigned to,
//           oversee or created; Analytics: the sales figures of their leads).
//   Write — read and write, every record.
// Admin and Software Engineer are locked to Write everywhere, so no one can
// lock them out.

export const levels = ["none", "read", "own", "write"] as const;
export const levelSchema = z.enum(levels);
export type Level = z.infer<typeof levelSchema>;
export const levelLabels: Record<Level, string> = {
  none: "None",
  read: "Read",
  own: "Own",
  write: "Write",
};

export type AreaKey =
  | "leads"
  | "clients"
  | "proposals"
  | "events"
  | "beos"
  | "production"
  | "tasks"
  | "staff_directory"
  | "staff_pay"
  | "inventory_bar"
  | "purchasing"
  | "vendors"
  | "recipes_menus"
  | "documents"
  | "marketing_photos"
  | "reports"
  | "settings_users"
  | "live_editing"
  | "contacts"
  | "costs"
  | "completed_tasks"
  | "analytics";

export type AreaDef = {
  key: AreaKey;
  label: string;
  // Offers the Own level: records have an owner (an assigned salesperson or the
  // event's staff).
  own?: boolean;
  // What Read allows; Write adds the second list. The first action of each list
  // decides a role's seeded level.
  read: readonly Action[];
  write: readonly Action[];
};

export const areas: readonly AreaDef[] = [
  { key: "leads", label: "Leads", own: true, read: ["leads.read"], write: ["leads.update", "leads.create", "leads.convert", "leads.merge", "leads.assign"] },
  { key: "clients", label: "Clients", own: true, read: ["clients.read"], write: ["clients.write"] },
  { key: "proposals", label: "Proposals", own: true, read: ["proposals.read"], write: ["proposals.write", "bookings.record", "addendums.record", "payments.record"] },
  { key: "events", label: "Events", own: true, read: ["events.read", "venues.read"], write: ["events.write", "venues.write", "events.status", "events.production_leads"] },
  { key: "beos", label: "BEOs", own: true, read: ["beos.read"], write: [] },
  { key: "production", label: "Production", read: ["production.read"], write: ["home.kitchen"] },
  { key: "tasks", label: "Tasks", own: true, read: ["tasks.read"], write: ["tasks.write", "tasks.delegate", "tasks.triage", "tasks.templates"] },
  // Write: add and remove people's skills, Admin only by default.
  { key: "staff_directory", label: "Staff Directory", read: ["staff.read"], write: ["staff.skills.write"] },
  { key: "staff_pay", label: "Staff Pay", read: ["staff.pay.read"], write: ["staff.pay.write"] },
  {
    key: "inventory_bar",
    label: "Inventory and Bar",
    read: ["inventory.read", "inventory.count", "inventory.move", "inventory.rentals.move", "inventory.ingredients.count", "inventory.consumables.count", "inventory.changes.request"],
    write: ["inventory.write", "inventory.sections", "rentals.write", "rentals.approve", "rentals.apply_directly"],
  },
  { key: "purchasing", label: "Purchasing", read: [], write: ["order_lists.write", "order_lists.approve"] },
  { key: "vendors", label: "Vendors", read: ["vendors.read"], write: ["vendors.write"] },
  { key: "recipes_menus", label: "Recipes and Menus", read: ["recipes.read"], write: ["recipes.write"] },
  { key: "documents", label: "Documents", read: ["attachments.read", "sops.read"], write: ["attachments.write", "sops.write"] },
  { key: "marketing_photos", label: "Marketing Photos", read: ["marketing.read"], write: ["marketing.write"] },
  { key: "reports", label: "Reports", read: ["reports.operations.read"], write: [] },
  { key: "settings_users", label: "Settings and Users", read: [], write: ["settings.manage", "users.manage"] },
  { key: "live_editing", label: "Live Editing (Wording and Layout)", read: [], write: ["copy.edit", "layout.edit"] },
  // What used to be "full-time staff and up". Client, venue, vendor
  // and staff phones and emails (BEOs too), staff addresses, IDs and notes.
  { key: "contacts", label: "Contact Details", read: ["contacts.read"], write: [] },
  // Consumable unit costs and recipe costs.
  { key: "costs", label: "Costs", read: ["costs.read"], write: [] },
  // The Completed Tasks card on other people's staff pages; everyone sees their own.
  { key: "completed_tasks", label: "Completed Tasks", read: ["tasks.completed.read"], write: [] },
  // Read: every Analytics tab, all records. Own: the Sales tab, their own leads.
  { key: "analytics", label: "Analytics", own: true, read: ["analytics.read"], write: [] },
];
export const areaKeys = areas.map((area) => area.key);
export const areaSchema = z.enum(areaKeys as [AreaKey, ...AreaKey[]]);
const areaByKey = new Map(areas.map((area) => [area.key, area]));
export const areaOf = (key: AreaKey) => areaByKey.get(key)!;
// The area an action belongs to; actions outside every area (signing in, search,
// own notifications, own time...) are never changed by the matrix.
const areaByAction = new Map<Action, AreaDef>(
  areas.flatMap((area) => [...area.read, ...area.write].map((action) => [action, area] as const)),
);

// The levels an area offers: Read only where something can be read, Own only
// where records have an owner, and Write only where something can be written.
export function levelsFor(area: AreaDef): Level[] {
  return levels.filter(
    (level) =>
      level === "none" ||
      (level === "read" && area.read.length > 0) ||
      (level === "own" && area.own === true) ||
      (level === "write" && area.write.length > 0),
  );
}

// One row per stored role key: the built-in roles, always present,
// and any custom role, whose row starts as a copy of its based-on role's.
export type Matrix = Record<Role, Record<AreaKey, Level>> & Record<string, Record<AreaKey, Level>>;

// Records whose scope helpers read the matrix; proposals and BEOs follow the
// event they belong to.
const scopeRecord = (area: AreaKey): ScopedRecord =>
  area === "clients" ? "client" : area === "leads" ? "lead" : area === "tasks" ? "task" : area === "analytics" ? "analytics" : "event";
const scopeArea: Record<ScopedRecord, AreaKey> = { client: "clients", lead: "leads", event: "events", task: "tasks", analytics: "analytics" };

// The level today's rules give a role in an area. This seeds the matrix.
function seededLevel(role: Role, area: AreaDef): Level {
  if (isAdminRole(role)) return "write";
  const actor: Actor = { userId: "00000000-0000-4000-8000-000000000000", role };
  const holds = (action: Action) => builtInCan(actor, action);
  const [primaryRead] = area.read;
  const [primaryWrite] = area.write;
  if (area.own) {
    const scope = recordScopes[role][scopeRecord(area.key)];
    if (scope === "none" || ![...area.read, ...area.write].some(holds)) return "none";
    if (scope === "own" || scope === "staffed") return "own";
  }
  if (primaryWrite && holds(primaryWrite)) return "write";
  if (primaryRead && holds(primaryRead)) return "read";
  return "none";
}

export const defaultMatrix: Matrix = Object.fromEntries(
  roles.map((role) => [
    role,
    Object.fromEntries(areas.map((area) => [area.key, seededLevel(role, area)])),
  ]),
) as Matrix;

// What GET/PUT /api/permissions carry: a level for every role and area. Every
// built-in role must be there; a custom role is any other key.
const areaLevelsSchema = z.object(Object.fromEntries(areaKeys.map((key) => [key, levelSchema]))).strict() as unknown as z.ZodType<
  Record<AreaKey, Level>
>;
export const matrixSchema = z
  .record(roleKeySchema, areaLevelsSchema)
  .refine((matrix) => roles.every((role) => role in matrix), "Every built-in role needs a row.") as unknown as z.ZodType<Matrix>;

// A role's seeded level: a custom role's is its based-on role's.
export const defaultLevel = (role: string, area: AreaKey): Level => defaultMatrix[baseRole(role)][area];

// Why a matrix can't be saved, or null. Admin and Software Engineer must stay at Write everywhere (the
// API answers 400), and a level must be one the area offers.
export function matrixProblem(matrix: Matrix): string | null {
  for (const area of areas) {
    for (const role of adminRoles)
      if (matrix[role][area.key] !== "write") return `${builtinRoleLabels[role]} always has Write on ${area.label}.`;
    for (const role of Object.keys(matrix))
      if (!isAdminRole(role) && !levelsFor(area).includes(matrix[role][area.key]))
        return `${area.label} has no ${levelLabels[matrix[role][area.key]]} level.`;
  }
  return null;
}

// Fills in any role or area a stored matrix lacks with the seeded level. The
// roles are the built-in ones plus every stored role.
export function completeMatrix(
  partial: Partial<Record<string, Partial<Record<AreaKey, Level>>>>,
  keys: readonly string[] = allRoleKeys(),
): Matrix {
  return Object.fromEntries(
    [...new Set([...roles, ...keys])].map((role) => [
      role,
      Object.fromEntries(
        areas.map((area) => {
          const saved = partial[role]?.[area.key];
          // Write saved for an area that only has Read any more reads it.
          const stored = saved === "write" && !area.write.length && area.read.length ? "read" : saved;
          const level = isAdminRole(role) ? "write" : stored && levelsFor(area).includes(stored) ? stored : defaultLevel(role, area.key);
          return [area.key, level];
        }),
      ),
    ]),
  ) as Matrix;
}

export const levelOf = (matrix: Matrix, role: string, area: AreaKey): Level =>
  isAdminRole(role) ? "write" : (matrix[role]?.[area] ?? defaultLevel(role, area));

// The matrix's answer for one action, or null where the role keeps its built-in
// rule (Admin, Software Engineer, actions outside the areas, and cells left at their seeded level).
export function matrixCan(matrix: Matrix, actor: Actor, action: Action): boolean | null {
  const area = areaByAction.get(action);
  if (!area || isAdminRole(actor.role)) return null;
  // A custom role's cells are its own; where one equals its based-on role's
  // seeded level the based-on role's built-in rule answers.
  const level = levelOf(matrix, roleKeyOf(actor), area.key);
  if (level === defaultMatrix[actor.role][area.key]) return null;
  if (level === "none") return false;
  if (level === "read") return area.read.includes(action);
  return true;
}

export function matrixScope(matrix: Matrix, actor: Actor, record: ScopedRecord): Scope | null {
  if (isAdminRole(actor.role)) return null;
  const key = scopeArea[record];
  const level = levelOf(matrix, roleKeyOf(actor), key);
  if (level === defaultMatrix[actor.role][key]) return null;
  if (level === "none") return "none";
  if (level === "own") {
    const built = recordScopes[actor.role][record];
    return built === "staffed" ? "staffed" : "own";
  }
  return "all";
}

const current = policyState<Matrix | null>(null);
// The matrix in force (the seeded one until a stored matrix is set).
export const policyMatrix = (): Matrix => current.get() ?? defaultMatrix;

// Who may be a client's, lead's or event's Salesperson:
// people whose role is Admin, Sales Manager, Salesperson or Marketing. A custom
// role counts through the built-in role it is based on, so an "Owner" role
// based on Admin is included. A role's Leads or Events level does not decide who is
// offered.
export const salespersonBaseRoles = [...adminRoles, "sales_manager", "salesperson", "marketing"] as const satisfies readonly Role[];
// A role key nobody stored is never offered.
export const canBeSalesperson = (role: string) => salespersonRoleKeys().includes(role);
// Every stored role key whose holders may be picked as Salesperson.
export const salespersonRoleKeys = (): string[] => roleKeysBasedOn(salespersonBaseRoles);

// Makes the matrix the one `can` and the scope helpers use; null goes back to
// the built-in rules. The Worker calls it for each request or job after loading
// the matrix (shared/policy-scope.ts), the browser once after sign-in.
export function setPolicyMatrix(matrix: Matrix | null) {
  current.set(matrix);
  setPolicyHooks(
    matrix
      ? {
          can: (actor, action) => matrixCan(matrix, actor, action),
          scope: (actor, record) => matrixScope(matrix, actor, record),
        }
      : null,
  );
}

// ---- Card visibility --------------------------------------------------------

// The dashboard's built-in cards, their block ids on the "dashboard.home" page
// layout, and the area each reads from. A custom card names its own source.
export const dashboardCards: { key: string; label: string; area: AreaKey }[] = [
  { key: "my-leads", label: "My Leads", area: "leads" },
  { key: "upcoming-events", label: "Upcoming Events", area: "events" },
  { key: "working-staff", label: "Working Staff", area: "events" },
  { key: "my-tasks", label: "My Tasks", area: "tasks" },
  { key: "all-tasks", label: "All Tasks", area: "tasks" },
];
export const DASHBOARD_PAGE_KEY = "dashboard.home";

export const cardShown = (visibleTo: readonly string[] | undefined, role: string) =>
  !visibleTo || rolesInclude(visibleTo, role);

// A card shows only if it is visible to the role and the role can read its
// source area.
export const cardVisibleTo = (
  matrix: Matrix,
  role: string,
  area: AreaKey,
  visibleTo: readonly string[] | undefined,
) => cardShown(visibleTo, role) && levelOf(matrix, role, area) !== "none";

// The API's response and the Settings screen's draft.
export const permissionsSchema = z.object({ matrix: matrixSchema });
export type Permissions = z.infer<typeof permissionsSchema>;

// The area a custom card's list source reads from.
export const sourceArea: Record<string, AreaKey | undefined> = {
  documents: "documents",
  recipes: "recipes_menus", sops: "documents", "working-staff": "staff_directory",
  leads: "leads",
  events: "events",
  clients: "clients",
  venues: "events",
  vendors: "vendors",
  staff: "staff_directory",
  inventory: "inventory_bar",
  proposals: "proposals",
  tasks: "tasks",
};
