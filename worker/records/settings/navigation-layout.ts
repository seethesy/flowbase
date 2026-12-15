import { eq, like, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { navHiddenWithKey, type NavHidden } from "../../../shared/nav-visibility";
import { customTabPageKey, emptyNavLayout, NAV_LAYOUT_KEY, type NavLayoutDoc, type NavTabChanges } from "../../../shared/navigation-layout";
import { withNavTabChanges } from "../../../shared/navigation-layout-schema";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { notesDocs, uiCopy, uiLayout } from "../../db/schema";
import { ApiError } from "../../hono";
import { syncLayoutNotes } from "../notes/notes-docs";
import { loadNavHidden, writeNavHidden } from "./nav-visibility";

// The Admin's arrangement of the sidebar headings and tabs, stored
// with the page layouts under the reserved key app.navigation (no table of its
// own). No row: the code's navigation. Saves and resets are audit-logged.

type StoredValue = typeof uiLayout.$inferInsert.layout;

export async function loadNavLayout(db: DbLike): Promise<NavLayoutDoc | null> {
  const [row] = await db.select({ layout: uiLayout.layout }).from(uiLayout).where(eq(uiLayout.pageKey, NAV_LAYOUT_KEY));
  return row ? (row.layout as unknown as NavLayoutDoc) : null;
}

export async function saveNavLayout(db: Db, actor: Actor, doc: NavLayoutDoc): Promise<NavLayoutDoc> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(uiLayout).where(eq(uiLayout.pageKey, NAV_LAYOUT_KEY));
    const layout = doc as unknown as StoredValue;
    const [row] = await tx
      .insert(uiLayout)
      .values({ pageKey: NAV_LAYOUT_KEY, layout, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({ target: uiLayout.pageKey, set: { layout, updatedBy: actor.userId, updatedAt: sql`now()` } })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: row.id,
      action: before ? "update" : "create",
      before: before ? { pageKey: NAV_LAYOUT_KEY, layout: before.layout } : null,
      after: { pageKey: NAV_LAYOUT_KEY, layout: doc },
    });
    return doc;
  });
}

export async function resetNavLayout(db: Db, actor: Actor): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(uiLayout).where(eq(uiLayout.pageKey, NAV_LAYOUT_KEY)).returning();
    if (row)
      await writeAudit(tx, actor, {
        entityType: "ui_layout",
        entityId: row.id,
        action: "archive",
        before: { pageKey: NAV_LAYOUT_KEY, layout: row.layout },
        after: { pageKey: NAV_LAYOUT_KEY, layout: null },
      });
  });
}

// Deleting and renaming the Admin's own tabs, in one transaction with
// everything keyed by the tab: its page layout (custom.<heading>.<tab>) and the
// page's Notes docs, its page header wording (page-header.<page>.*) and its
// "Who sees this" key in every role's list. A delete removes them (the Notes
// are archived, as a page reset does); a rename moves them to the new key, so
// the old address no longer finds the page. Audit-logged: the document, each
// page layout and the role lists.
export async function changeNavTabs(
  db: Db,
  actor: Actor,
  changes: NavTabChanges,
  known: ReadonlySet<string>,
): Promise<{ layout: NavLayoutDoc | null; hidden: NavHidden }> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(uiLayout).where(eq(uiLayout.pageKey, NAV_LAYOUT_KEY)).for("update");
    const before = row ? (row.layout as unknown as NavLayoutDoc) : null;
    const next = withNavTabChanges(before ?? emptyNavLayout(), changes, known);
    if (typeof next === "string") throw new ApiError(400, "INVALID_NAV_LAYOUT", next);
    if (row && JSON.stringify(next) !== JSON.stringify(before)) {
      await tx
        .update(uiLayout)
        .set({ layout: next as unknown as StoredValue, updatedBy: actor.userId, updatedAt: sql`now()` })
        .where(eq(uiLayout.id, row.id));
      await writeAudit(tx, actor, {
        entityType: "ui_layout",
        entityId: row.id,
        action: "update",
        before: { pageKey: NAV_LAYOUT_KEY, layout: before },
        after: { pageKey: NAV_LAYOUT_KEY, layout: next },
      });
    }
    let hidden = await loadNavHidden(tx);
    for (const { group, tab } of changes.deletes) {
      await dropTabPage(tx, actor, customTabPageKey(group, tab));
      hidden = navHiddenWithKey(hidden, `${group}.${tab}`, null);
    }
    for (const { group, from, to } of changes.renames) {
      if (from === to) continue;
      await moveTabPage(tx, actor, customTabPageKey(group, from), customTabPageKey(group, to));
      hidden = navHiddenWithKey(hidden, `${group}.${from}`, `${group}.${to}`);
    }
    return { layout: row ? next : null, hidden: await writeNavHidden(tx, actor, hidden) };
  });
}

const likePrefix = (text: string) => text.replace(/[\\%_]/g, "\\$&");
const headerWording = (pageKey: string) => `page-header.${pageKey}.`;

async function dropTabPage(tx: DbLike, actor: Actor, pageKey: string) {
  const [page] = await tx.delete(uiLayout).where(eq(uiLayout.pageKey, pageKey)).returning();
  if (page)
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: page.id,
      action: "archive",
      before: { pageKey, layout: page.layout },
      after: { pageKey, layout: null },
    });
  await syncLayoutNotes(tx, actor, pageKey, null);
  await tx.delete(uiCopy).where(like(uiCopy.key, `${likePrefix(headerWording(pageKey))}%`));
}

async function moveTabPage(tx: DbLike, actor: Actor, from: string, to: string) {
  // A page left at the new key (a tab deleted by resetting the navigation)
  // goes first; its archived Notes let go of their place.
  await dropTabPage(tx, actor, to);
  await tx.update(notesDocs).set({ source: null }).where(like(notesDocs.source, `${likePrefix(to)}:%`));
  const [page] = await tx
    .update(uiLayout)
    .set({ pageKey: to, updatedBy: actor.userId, updatedAt: sql`now()` })
    .where(eq(uiLayout.pageKey, from))
    .returning();
  if (page)
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: page.id,
      action: "update",
      before: { pageKey: from },
      after: { pageKey: to },
    });
  await tx
    .update(notesDocs)
    .set({ source: sql`${to} || substr(${notesDocs.source}, ${from.length + 1})`, updatedBy: actor.userId })
    .where(like(notesDocs.source, `${likePrefix(from)}:%`));
  const wording = headerWording(from);
  await tx
    .update(uiCopy)
    .set({ key: sql`${headerWording(to)} || substr(${uiCopy.key}, ${wording.length + 1})`, updatedBy: actor.userId })
    .where(like(uiCopy.key, `${likePrefix(wording)}%`));
}
