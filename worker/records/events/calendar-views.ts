import { and, eq, isNull, isNotNull } from "drizzle-orm";
import { roles, type Actor, type Role } from "../../../shared/access";
import {
  builtInCalendarView,
  calendarFilterSchema,
  type CalendarFilter,
  type CalendarViews,
} from "../../../shared/calendar";
import type { DbLike } from "../../db/client";
import { calendarViews } from "../../db/schema";
import { can } from "../../policy";

// Calendar default views. The Admin's default for a role wins over
// the role's built-in default. Personal saved views went with rows a
// person saved before are left alone and no longer read.

// A view saved by an older version keeps only what still parses.
const parse = (filter: unknown): CalendarFilter =>
  calendarFilterSchema.catch(calendarFilterSchema.parse({})).parse(filter);

const live = isNull(calendarViews.archivedAt);

export async function getCalendarViews(db: DbLike, actor: Actor): Promise<CalendarViews> {
  const roleRows = await db
    .select({ role: calendarViews.role, filter: calendarViews.filter })
    .from(calendarViews)
    .where(and(live, isNotNull(calendarViews.role)));
  const byRole = new Map(roleRows.map((row) => [row.role as Role, parse(row.filter)]));
  const roleView = byRole.get(actor.role);
  return {
    view: roleView ?? builtInCalendarView(actor.role),
    source: roleView ? "role" : "built_in",
    roles: can(actor, "settings.manage")
      ? (Object.fromEntries(roles.map((role) => [role, byRole.get(role) ?? null])) as CalendarViews["roles"])
      : null,
  };
}

// Set (or, with null, clear) a role's default. The route checks settings.manage.
// The live row is archived, then the new one written: the unique index allows
// one live row per role.
export async function saveRoleCalendarView(db: DbLike, actor: Actor, role: Role, filter: CalendarFilter | null) {
  await db.transaction(async (tx) => {
    await tx
      .update(calendarViews)
      .set({ archivedAt: new Date(), updatedBy: actor.userId })
      .where(and(live, eq(calendarViews.role, role)));
    if (filter)
      await tx.insert(calendarViews).values({ role, filter, createdBy: actor.userId, updatedBy: actor.userId });
  });
  return getCalendarViews(db, actor);
}
