import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { kitchenBeoHistory, cleanChanges, signRemovals } from "../../../shared/kitchen-beo-edits";
import type { kitchenBeoInputSchema, KitchenBeoChanges, KitchenTagChange } from "../../../shared/kitchen-beo-changes";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { mayEditKitchenMenu } from "../../../shared/policy";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { kitchenBeoEdits, users } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { requireTab } from "../events/event-tabs";
import { lockVisibleEvent } from "../events/events";
import { assertListLabels } from "../settings/settings";
import { writeLeavesKitchen } from "./kitchen-menu";
import { getKitchenEventMenu, withRecipeTags } from "./kitchen-overview";

// Saving what the kitchen changed by hand on an event's Kitchen BEO. Only
// kitchen_beo_edits is written, and the event's one Food Ready By time when that
// was changed: the event's menu, its BEO, ingredient needs, order lists, costs and
// prices never read these changes.

const stale = (what: string) => new ApiError(409, STALE_CODE, `${what} changed since you opened it. Load the current version and make your changes again.`);

// A dish from the recipe book has the recipe's own tags, a typed one none.
async function ownTags(tx: DbLike, before: KitchenBeoChanges, changes: KitchenBeoChanges): Promise<KitchenBeoChanges> {
  const added = changes.added.map((dish) => {
    const kept = dish.recipeId ? before.added.find((each) => each.id === dish.id && each.recipeId === dish.recipeId) : undefined;
    return { ...dish, allergens: kept?.allergens ?? [], dietaryTags: kept?.dietaryTags ?? [] };
  });
  return withRecipeTags(tx, { ...changes, added });
}

// A tag put on a dish must be in its Settings list, unless it was there already.
async function checkTags(tx: DbLike, before: KitchenBeoChanges, changes: KitchenBeoChanges) {
  const labels = (from: KitchenBeoChanges, tone: KitchenTagChange["tone"]) =>
    [...Object.values(from.lines), ...from.added].flatMap((line) => line.addedTags ?? []).filter((tag) => tag.tone === tone).map((tag) => tag.label);
  await assertListLabels(tx, "allergen", labels(changes, "allergy"), labels(before, "allergy"));
  await assertListLabels(tx, "dietary_tag", labels(changes, "dietary"), labels(before, "dietary"));
}

export async function saveKitchenBeo(db: Db, actor: Actor, eventId: string, input: z.output<typeof kitchenBeoInputSchema>): Promise<KitchenEventMenu> {
  if (!mayEditKitchenMenu(actor)) throw forbidden();
  return db.transaction(async (tx) => {
    // One save of an event's Kitchen BEO at a time.
    const event = await lockVisibleEvent(tx, actor, eventId);
    const menu = await getKitchenEventMenu(tx, actor, eventId);
    const before = menu.edits.changes;
    if (menu.edits.updatedAt !== input.loadedAt) throw stale("This Kitchen BEO");
    await checkTags(tx, before, input.changes);
    const [me] = await tx.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, actor.userId));
    const changes = signRemovals(before, cleanChanges(menu, await ownTags(tx, before, input.changes)), me?.name || me?.email || "");
    const history = kitchenBeoHistory(menu, before, changes);

    const { foodReady } = input;
    if (foodReady && foodReady.value !== foodReady.event) {
      // An event without its Food tab shows no time, whatever is kept for it.
      await requireTab(tx, eventId, "food");
      if (!await writeLeavesKitchen(tx, actor, event, foodReady.value, foodReady.event)) throw stale("This event's Food Ready By");
      history["foodReadyBy:"] = { before: foodReady.event, after: foodReady.value };
    }

    const [row] = await tx.insert(kitchenBeoEdits)
      .values({ eventId, changes, createdBy: actor.userId, updatedBy: actor.userId })
      .onConflictDoUpdate({ target: kitchenBeoEdits.eventId, set: { changes, updatedBy: actor.userId, updatedAt: new Date() } })
      .returning({ id: kitchenBeoEdits.id });
    await writeAudit(tx, actor, {
      entityType: "kitchen_beo", entityId: row.id, action: "update",
      before: Object.fromEntries(Object.entries(history).map(([key, value]) => [key, value.before])),
      after: Object.fromEntries(Object.entries(history).map(([key, value]) => [key, value.after])),
    });
    return getKitchenEventMenu(tx, actor, eventId);
  });
}
