import { z } from "zod";
import { policyState } from "./policy-scope.ts";

// The built-in roles from the architecture terms. shared/policy.ts owns the
// role/action matrix. Roles are stored records (the `roles`
// table): these ten are seeded with these keys and labels, and an Admin can add
// more. Code that hard-wires behavior to a role (kitchen screens, record
// scopes) reads a custom role through the built-in role it is "based on".
// Part Time Staff is an ordinary role: what it may do
// comes from its Roles & permissions levels, like every other role.
export const builtinRoles = [
  "admin",
  "technical",
  "sales_manager",
  "salesperson",
  "kitchen_lead",
  "kitchen_staff",
  "staff",
  "part_time_staff",
  // Last, so the seed's stable user ids for the other roles stay put.
  "marketing",
  // Whoever maintains the app: everything an Admin can do, plus the Developer
  // page and App analytics (engineerOnly in shared/policy.ts).
  "software_engineer",
] as const;
// The built-in roles, as before every place that needs one entry per
// built-in role (the seeded matrix, record scopes, the seed) iterates these.
export const roles = builtinRoles;
export const roleSchema = z.enum(roles);
export type Role = z.infer<typeof roleSchema>;
export type BuiltinRole = Role;

// A stored role's key: a built-in key or a custom one. Lowercase,
// digits and underscores, so it reads like the built-in keys.
export const roleKeyPattern = /^[a-z][a-z0-9_]{1,47}$/;
export const roleKeySchema = z.string().regex(roleKeyPattern, "Unknown role.");
export type RoleKey = string;

export const builtinRoleLabels: Record<Role, string> = {
  admin: "Admin",
  technical: "Technical",
  sales_manager: "Sales Manager",
  salesperson: "Salesperson",
  kitchen_lead: "Kitchen Lead",
  kitchen_staff: "Kitchen Staff",
  staff: "Staff",
  part_time_staff: "Part Time Staff",
  marketing: "Marketing",
  software_engineer: "Software Engineer",
};

// Admin and Software Engineer: ask isAdminRole wherever the app asks whether
// someone is an Admin, and use adminRoles to pick Admins in a query. Never
// compare a role with "admin" alone: it leaves the Software Engineer out.
export const adminRoles = ["admin", "software_engineer"] as const satisfies readonly Role[];
type RoleOf = string | null | undefined;
export const isAdminRole = (role: RoleOf): boolean => (adminRoles as readonly RoleOf[]).includes(role);
export const isSoftwareEngineer = (role: RoleOf): boolean => role === "software_engineer";
// The role an Admin can't give, change or take away: only a Software Engineer
// hands it out (worker/records/settings/engineer-role.ts enforces it).
export const mayGiveRole = (actorRole: RoleOf, role: RoleOf): boolean =>
  !isSoftwareEngineer(role) || isSoftwareEngineer(actorRole);
// Whether a list of role keys (who sees a card, whom a guide is for) takes in a
// role. A Software Engineer is in every list Admin is in.
export const rolesInclude = (list: readonly string[], role: string): boolean =>
  list.includes(role) || (isSoftwareEngineer(role) && list.includes("admin"));
// Whether a role's place in such a list (absent = every role) can't be changed
// alone, because Admin is in it.
export const followsAdmin = (list: readonly string[] | undefined, role: string): boolean =>
  isSoftwareEngineer(role) && (!list || list.includes("admin"));

// A stored role as the API returns it (GET /api/roles).
export const roleInfoSchema = z.object({
  key: roleKeySchema,
  label: z.string(),
  builtIn: z.boolean(),
  basedOn: roleSchema,
  sortOrder: z.number().int(),
  archived: z.boolean(),
});
export type RoleInfo = z.infer<typeof roleInfoSchema>;
export const roleHolderSchema = z.object({ id: z.uuid(), role: roleKeySchema, name: z.string() });

export const builtinRoleInfos = (): RoleInfo[] =>
  roles.map((key, index) => ({
    key,
    label: builtinRoleLabels[key],
    builtIn: true,
    // Based on Admin, so roleKeysBasedOn(["admin"]) finds both.
    basedOn: key === "software_engineer" ? "admin" : key,
    sortOrder: index,
    archived: false,
  }));

// The stored roles in force: the Worker sets them with the policy matrix (same
// cache) for each request or job (shared/policy-scope.ts), the browser after
// sign-in. Until then, only the built-in roles.
type RoleRegistry = { list: RoleInfo[]; byKey: Map<string, RoleInfo> };
const registryOf = (list: RoleInfo[]): RoleRegistry => ({ list, byKey: new Map(list.map((role) => [role.key, role])) });
const registry = policyState(registryOf(builtinRoleInfos()));
export function setRoles(next: readonly RoleInfo[] | null) {
  const list = next?.length ? [...next] : builtinRoleInfos();
  // The built-in roles always exist, whatever was stored.
  for (const builtin of builtinRoleInfos())
    if (!list.some((role) => role.key === builtin.key)) list.push(builtin);
  registry.set(registryOf(list.sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))));
}
export const storedRoles = (): readonly RoleInfo[] => registry.get().list;
export const roleInfo = (key: string): RoleInfo | undefined => registry.get().byKey.get(key);
// Every role that may be assigned (not archived), in the Admin's order.
export const activeRoleKeys = (): string[] => storedRoles().filter((role) => !role.archived).map((role) => role.key);
// Every stored role, archived ones too (their matrix rows are kept).
export const allRoleKeys = (): string[] => storedRoles().map((role) => role.key);
export const isBuiltinRole = (key: string): key is Role => (roles as readonly string[]).includes(key);
// The built-in role whose hard-wired behavior a role has: itself for a built-in
// role, the based-on role for a custom one, and the least privileged role for
// a key nobody knows (never more access than that).
export const baseRole = (key: string | null | undefined): Role =>
  !key ? "part_time_staff" : isBuiltinRole(key) ? key : (roleInfo(key)?.basedOn ?? "part_time_staff");
// Every stored role key whose behavior comes from one of these built-in roles:
// for queries that pick users by role (Salesperson picker, approvers).
export const roleKeysBasedOn = (bases: readonly Role[]): string[] =>
  storedRoles().filter((role) => bases.includes(role.basedOn)).map((role) => role.key);
export const roleLabelOf = (key: string): string =>
  roleInfo(key)?.label ??
  key
    .split("_")
    .map((s) => (s ? s[0].toUpperCase() + s.slice(1) : s))
    .join(" ");

// A role that may be given to someone now: stored and not archived.
export const assignableRoleSchema = roleKeySchema.refine((key) => activeRoleKeys().includes(key), "Choose an active role.");

// The signed-in person. `role` is the built-in role whose behavior they get
// (their own role, or the one their custom role is based on); `roleKey` is the
// stored role when it differs, which the permissions matrix and the sidebar
// settings are keyed by.
export const actorSchema = z.object({
  userId: z.string().uuid(),
  role: roleSchema,
  roleKey: roleKeySchema.optional(),
});
// Older test fixtures still pass the former employment category. Authorization
// reads only role (employment type is information only); the parsed
// actor and persisted user no longer contain it.
export type EmploymentType = "full_time" | "part_time";
export const employmentTypes = ["full_time", "part_time"] as const;
export type Actor = z.infer<typeof actorSchema> & { employmentType?: EmploymentType };
// The actor's stored role key.
export const roleKeyOf = (actor: Actor): string => actor.roleKey ?? actor.role;
// The actor for a stored role key.
export const actorFor = (userId: string, roleKey: string): Actor =>
  isBuiltinRole(roleKey) ? { userId, role: roleKey } : { userId, role: baseRole(roleKey), roleKey };

// Who can be a client's or an event's Salesperson follows the roles' Leads and
// Events levels: salespersonRoleKeys in shared/role-permissions.ts.
// Who the Tasks page's Manager filter lists.
export const taskManagerRoles = [...adminRoles, "technical", "sales_manager", "salesperson", "marketing"] as const satisfies readonly Role[];
// Whether a stored role key's base role is in a list (custom roles included).
export const roleIn = (key: string | null | undefined, list: readonly Role[]) =>
  Boolean(key) && list.includes(baseRole(key));
