import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { adminDashboardCards, cleanDashboardLayout, isLibraryCard, layoutCards, type DashboardLayout } from "../../../shared/dashboard-layout";
import type { DashboardCard } from "../../../shared/dashboard-cards";
import { dashboardCatalog, libraryCards, type LibrarySource } from "../../../shared/dashboard-library";
import { DASHBOARD_PAGE_KEY } from "../../../shared/role-permissions";
import type { DbLike } from "../../db/client";
import { dashboardLayouts } from "../../db/schema";
import { ApiError } from "../../hono";
import { getLayout, listLayouts } from "../settings/layout";
import { codeBlockIds, layoutAsRead } from "../settings/layout-read";
import { loadNavHidden } from "../settings/nav-visibility";
import { loadNavLayout } from "../settings/navigation-layout";

// Each person's own home Dashboard arrangement. Only the signed-in
// person's row is ever read or written. Not audit-logged: it changes nothing
// anyone else sees.

// The cards on the Admin's Dashboard layout now.
async function adminCards(db: DbLike): Promise<string[]> {
  const saved = await getLayout(db, DASHBOARD_PAGE_KEY);
  const codeIds = codeBlockIds(DASHBOARD_PAGE_KEY);
  return adminDashboardCards(saved ? layoutAsRead(DASHBOARD_PAGE_KEY, saved.layout) : null, codeIds);
}

// What the catalog of cards is worked out from.
async function librarySource(db: DbLike): Promise<LibrarySource> {
  const [layouts, nav, hidden] = await Promise.all([listLayouts(db), loadNavLayout(db), loadNavHidden(db)]);
  return { layouts: new Map(layouts.map(({ pageKey, layout }) => [pageKey, layoutAsRead(pageKey, layout)])), nav, hidden };
}
// The other pages' cards this person may use. A layout that names none needs
// no catalog, so it isn't read.
async function libraryIds(db: DbLike, actor: Actor, layout: DashboardLayout): Promise<ReadonlySet<string>> {
  if (!layoutCards(layout).some(isLibraryCard)) return new Set();
  return new Set(libraryCards(actor, await librarySource(db)).map((card) => card.id));
}

// Every card this person can put on their Dashboard, from any page.
export async function listDashboardCards(db: DbLike, actor: Actor): Promise<DashboardCard[]> {
  return dashboardCatalog(actor, await librarySource(db), codeBlockIds(DASHBOARD_PAGE_KEY));
}

// The person's saved layout against the cards there are now (removed cards
// and those of pages they can no longer open dropped, new Dashboard cards at the
// bottom of the first column), or null with none.
export async function getDashboardLayout(db: DbLike, actor: Actor): Promise<DashboardLayout | null> {
  const [row] = await db.select({ layout: dashboardLayouts.layout }).from(dashboardLayouts).where(eq(dashboardLayouts.userId, actor.userId));
  return row ? cleanDashboardLayout(row.layout, await adminCards(db), await libraryIds(db, actor, row.layout)) : null;
}

// Refused, with nothing saved, when it names a card of a page this person can't
// open (or a card that page no longer has).
export async function saveDashboardLayout(db: DbLike, actor: Actor, layout: DashboardLayout): Promise<DashboardLayout> {
  const library = await libraryIds(db, actor, layout);
  if (layoutCards(layout).some((id) => isLibraryCard(id) && !library.has(id)))
    throw new ApiError(403, "DASHBOARD_CARD_UNAVAILABLE", "One of these cards isn't available to you any more. Take it off your Dashboard and save again.");
  await db
    .insert(dashboardLayouts)
    .values({ userId: actor.userId, layout, createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({ target: dashboardLayouts.userId, set: { layout, updatedBy: actor.userId, updatedAt: sql`now()` } });
  return cleanDashboardLayout(layout, await adminCards(db), library);
}

// "Reset to default": back to the Admin's layout. False when nothing was saved.
export async function resetDashboardLayout(db: DbLike, actor: Actor): Promise<boolean> {
  const removed = await db.delete(dashboardLayouts).where(eq(dashboardLayouts.userId, actor.userId)).returning({ id: dashboardLayouts.id });
  return removed.length > 0;
}
