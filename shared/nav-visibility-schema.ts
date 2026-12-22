import { z } from "zod";
import { roleKeySchema, roles } from "./access";
import { adminAlwaysSees, type NavHidden } from "./nav-visibility";

// What GET/PUT /api/permissions/navigation carry, and the checks a
// save must pass. Kept apart from nav-visibility.ts so the browser's first load
// doesn't build these schemas.

const navKeyPattern = /^[a-z0-9-]+(\.[a-z0-9-]+)?$/;
export const navKeySchema = z.string().max(120).regex(navKeyPattern);

// What GET/PUT /api/permissions/navigation carry: a list for every role.
// Every built-in role must be there; a custom role is any other key.
export const navHiddenSchema = z
  .record(roleKeySchema, z.array(navKeySchema).max(500))
  .refine((hidden) => roles.every((role) => role in hidden), "Every built-in role needs a list.") as unknown as z.ZodType<NavHidden>;
export const navVisibilitySchema = z.object({ hidden: navHiddenSchema });

// Why a setting can't be saved, or null. Every key must be a heading or tab that
// exists. Admin may hide them from their own normal view, except Company
// settings and its Navigation tab; the Settings gear and live edit aren't
// headings or tabs, so they can't be hidden.
export function navHiddenProblem(hidden: NavHidden, known: ReadonlySet<string>): string | null {
  for (const role of Object.keys(hidden))
    for (const key of hidden[role] ?? []) {
      if (!known.has(key)) return `There is no heading or tab "${key}".`;
      if (adminAlwaysSees(role, key)) return "Company settings and its Navigation tab always show to Admin.";
    }
  return null;
}
