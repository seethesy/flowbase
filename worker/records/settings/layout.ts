import { layoutLifecycleChanges } from "../../../shared/layout-deletion";
import { emptyLayout } from "../../../shared/layout";
import { asLatest } from "../../../shared/page-grid";
import { eq, notInArray, sql } from "drizzle-orm";
import { NAV_LAYOUT_KEY } from "../../../shared/navigation-layout";
import { PALETTE_KEY } from "../../../shared/layout-palette";
import type { Actor } from "../../../shared/access";
import type { LayoutDoc, SavedLayout } from "../../../shared/layout";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { uiLayout } from "../../db/schema";
import { syncLayoutNotes } from "../notes/notes-docs";

// Saved page layouts: one row per page, shared by everyone. No row
// means the page's code default. Save and reset are audit-logged. A row saved
// as an older version, or without its tables or field boxes, reads as the
// current shape (asLatest); its next Save stores that shape. Read a stored
// layout through asLatest, never raw.

type Row = typeof uiLayout.$inferSelect;
const saved = (row: Row): NonNullable<SavedLayout> => ({
  pageKey: row.pageKey,
  layout: asLatest(row.layout),
  updatedAt: row.updatedAt.toISOString(),
  updatedBy: row.updatedBy,
});

export async function getLayout(db: DbLike, pageKey: string): Promise<SavedLayout> {
  const [row] = await db.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey));
  return row ? saved(row) : null;
}

// Every saved page layout (orphan report).
export async function listLayouts(db: DbLike): Promise<{ pageKey: string; layout: LayoutDoc }[]> {
  // The navigation arrangement and the saved colors
  // share the table but aren't page layouts.
  const rows = await db
    .select({ pageKey: uiLayout.pageKey, layout: uiLayout.layout })
    .from(uiLayout)
    .where(notInArray(uiLayout.pageKey, [NAV_LAYOUT_KEY, PALETTE_KEY]));
  return rows.map((row) => ({ pageKey: row.pageKey, layout: asLatest(row.layout) }));
}

export async function saveLayout(db: Db, actor: Actor, pageKey: string, layout: LayoutDoc): Promise<SavedLayout> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(uiLayout).where(eq(uiLayout.pageKey, pageKey));
    const [row] = await tx
      .insert(uiLayout)
      .values({ pageKey, layout, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({
        target: uiLayout.pageKey,
        set: { layout, updatedBy: actor.userId, updatedAt: sql`now()` },
      })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: row.id,
      action: before ? "update" : "create",
      before: before ? { pageKey, layout: before.layout } : null,
      after: { pageKey, layout, lifecycle: layoutLifecycleChanges(before ? asLatest(before.layout) : emptyLayout(), layout) },
    });
    // The page's Notes keep their notes docs in step.
    await syncLayoutNotes(tx, actor, pageKey, layout);
    return saved(row);
  });
}

// Back to the code default, colors included. Resetting a page with no saved
// layout is a no-op: false (no ping is sent for it).
export async function resetLayout(db: Db, actor: Actor, pageKey: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx.delete(uiLayout).where(eq(uiLayout.pageKey, pageKey)).returning();
    if (!row) return false;
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: row.id,
      action: "archive",
      before: { pageKey, layout: row.layout },
      after: { pageKey, layout: null },
    });
    await syncLayoutNotes(tx, actor, pageKey, null);
    return true;
  });
}
