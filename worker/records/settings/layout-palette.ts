import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { PALETTE_KEY, type PaletteDoc } from "../../../shared/layout-palette";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { uiLayout } from "../../db/schema";

// The Admin's saved colors, stored with the page layouts under the
// reserved key app.palette (no table of its own, like app.navigation). No row:
// no saved colors. Saves are audit-logged.

type StoredValue = typeof uiLayout.$inferInsert.layout;

export async function loadPalette(db: DbLike): Promise<PaletteDoc | null> {
  const [row] = await db.select({ layout: uiLayout.layout }).from(uiLayout).where(eq(uiLayout.pageKey, PALETTE_KEY));
  return row ? (row.layout as unknown as PaletteDoc) : null;
}

export async function savePalette(db: Db, actor: Actor, doc: PaletteDoc): Promise<PaletteDoc> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(uiLayout).where(eq(uiLayout.pageKey, PALETTE_KEY));
    const layout = doc as unknown as StoredValue;
    const [row] = await tx
      .insert(uiLayout)
      .values({ pageKey: PALETTE_KEY, layout, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({ target: uiLayout.pageKey, set: { layout, updatedBy: actor.userId, updatedAt: sql`now()` } })
      .returning();
    await writeAudit(tx, actor, {
      entityType: "ui_layout",
      entityId: row.id,
      action: before ? "update" : "create",
      before: before ? { pageKey: PALETTE_KEY, layout: before.layout } : null,
      after: { pageKey: PALETTE_KEY, layout: doc },
    });
    return doc;
  });
}
