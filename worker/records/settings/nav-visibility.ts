import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { allRoleKeys, isAdminRole, roleKeyOf, type Actor } from "../../../shared/access";
import { navTabKey, normalizeNavHidden, type NavHidden } from "../../../shared/nav-visibility";
import { NAV_LAYOUT_KEY } from "../../../shared/navigation-layout";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { roleNavHidden, uiLayout } from "../../db/schema";

// Which roles see each sidebar heading and tab, one row per role in
// role_nav_hidden. A role with no row hides nothing.

// Every audit row for a save belongs to this one entity.
export const NAV_VISIBILITY_AUDIT_ID = "00000000-0000-4000-8000-000000000284";

export async function loadNavHidden(db: DbLike): Promise<NavHidden> {
  const rows = await db
    .select({ role: roleNavHidden.role, hidden: roleNavHidden.hidden })
    .from(roleNavHidden)
    .where(isNull(roleNavHidden.archivedAt));
  return normalizeNavHidden(Object.fromEntries(rows.map((row) => [row.role, row.hidden])));
}

// In a query on role_nav_hidden: the row that closes a page to this person's
// role. Its list names the page's tab, or the heading the tab is under, which is
// another one once an Admin moved it. Undefined for an Admin, whose list only
// tidies their own sidebar.
export function rowClosingPage(actor: Actor, heading: string, tab: string): SQL | undefined {
  if (isAdminRole(roleKeyOf(actor))) return undefined;
  const moved = sql`(select "heading"."value"->>'id' from ${uiLayout} cross join lateral jsonb_array_elements(${uiLayout.layout}->'groups') as "heading"("value")
    where ${uiLayout.pageKey} = ${NAV_LAYOUT_KEY} and "heading"."value"->'tabs' @> ${JSON.stringify([{ id: tab, from: heading }])}::jsonb limit 1)`;
  return and(
    eq(roleNavHidden.role, roleKeyOf(actor)),
    isNull(roleNavHidden.archivedAt),
    sql`(${roleNavHidden.hidden} @> to_jsonb(${navTabKey(heading, tab)}::text) or ${roleNavHidden.hidden} @> to_jsonb(coalesce(${moved}, ${heading}::text)))`,
  );
}

// Saves every role's list, audit-logged with the lists before and after.
// Admin's list hides items from Admin's normal view only.
export async function saveNavHidden(db: Db, actor: Actor, next: NavHidden): Promise<NavHidden> {
  return db.transaction((tx) => writeNavHidden(tx, actor, next));
}

// The same inside the caller's transaction (a deleted or renamed
// tab's keys change with the navigation document).
export async function writeNavHidden(tx: DbLike, actor: Actor, next: NavHidden): Promise<NavHidden> {
  const saved = normalizeNavHidden(next);
  const before = await loadNavHidden(tx);
  // Every stored role, custom ones too; an unknown key is ignored.
  const changed = allRoleKeys().filter((role) => JSON.stringify(before[role] ?? []) !== JSON.stringify(saved[role] ?? []));
  if (!changed.length) return before;
  for (const role of changed)
    await tx
      .insert(roleNavHidden)
      .values({ role, hidden: saved[role] ?? [], createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({
        target: roleNavHidden.role,
        set: { hidden: saved[role] ?? [], archivedAt: null, updatedBy: actor.userId, updatedAt: sql`now()` },
      });
  await writeAudit(tx, actor, {
    entityType: "role_nav_hidden",
    entityId: NAV_VISIBILITY_AUDIT_ID,
    action: "update",
    before: Object.fromEntries(changed.map((role) => [role, before[role]])),
    after: Object.fromEntries(changed.map((role) => [role, saved[role]])),
  });
  return saved;
}
