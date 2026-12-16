import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { adminDashboardCards, cleanDashboardLayout, type DashboardLayout } from "../../../shared/dashboard-layout";
import { DASHBOARD_PAGE_KEY } from "../../../shared/role-permissions";
import type { DbLike } from "../../db/client";
import { dashboardLayouts } from "../../db/schema";
import { getLayout } from "../settings/layout";
import { codeBlockIds, layoutAsRead } from "../settings/layout-read";

// Each person's own home Dashboard arrangement. Only the signed-in
// person's row is ever read or written. Not audit-logged: it changes nothing
// anyone else sees.

// The cards on the Admin's Dashboard layout now.
async function adminCards(db: DbLike): Promise<string[]> {
  const saved = await getLayout(db, DASHBOARD_PAGE_KEY);
  const codeIds = codeBlockIds(DASHBOARD_PAGE_KEY);
  return adminDashboardCards(saved ? layoutAsRead(DASHBOARD_PAGE_KEY, saved.layout) : null, codeIds);
}

// The person's saved layout against the Admin's cards now (removed cards
// dropped, new ones at the bottom of the first column), or null with none.
export async function getDashboardLayout(db: DbLike, actor: Actor): Promise<DashboardLayout | null> {
  const [row] = await db.select({ layout: dashboardLayouts.layout }).from(dashboardLayouts).where(eq(dashboardLayouts.userId, actor.userId));
  return row ? cleanDashboardLayout(row.layout, await adminCards(db)) : null;
}

export async function saveDashboardLayout(db: DbLike, actor: Actor, layout: DashboardLayout): Promise<DashboardLayout> {
  await db
    .insert(dashboardLayouts)
    .values({ userId: actor.userId, layout, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({ target: dashboardLayouts.userId, set: { layout, updatedBy: actor.userId, updatedAt: sql`now()` } });
  return cleanDashboardLayout(layout, await adminCards(db));
}

// "Reset to default": back to the Admin's layout. False when nothing was saved.
export async function resetDashboardLayout(db: DbLike, actor: Actor): Promise<boolean> {
  const removed = await db.delete(dashboardLayouts).where(eq(dashboardLayouts.userId, actor.userId)).returning({ id: dashboardLayouts.id });
  return removed.length > 0;
}
