import { eq, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { takesMarkup, type PhotoMarkup, type PhotoMarkupInput } from "../../../shared/photo-markup";
import { photoAreaActions, type Photo } from "../../../shared/photos";
import { STALE_CODE } from "../../../shared/schema-primitives";
import { writeAudit } from "../../audit/log";
import type { Bindings } from "../../bindings";
import type { Db, DbLike } from "../../db/client";
import { attachments, photoMarkups, users } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { can } from "../../policy";
import { findPhoto, galleryOf, toPhotos } from "./photos";

// The drawing over a photo: a row of its own beside the photo's. Nothing here
// writes the photo's row or its stored file, so the original stays as it is.

// Whoever may see the photo sees its markup.
async function photoWithLayer(db: DbLike, actor: Actor, id: string) {
  const photo = await findPhoto(db, actor, id);
  if (!takesMarkup(galleryOf(photo))) throw new ApiError(400, "INVALID_PHOTO", "Photos of this gallery can't be marked up.");
  return photo;
}

export async function loadMarkup(db: Db, actor: Actor, id: string): Promise<PhotoMarkup> {
  const photo = await photoWithLayer(db, actor, id);
  const [layer] = await db.select().from(photoMarkups).where(eq(photoMarkups.attachmentId, photo.id));
  return { marks: layer?.marks ?? [], updatedAt: layer?.updatedAt.toISOString() ?? null };
}

const stale = (who: string) =>
  new ApiError(409, STALE_CODE, `${who} since you opened it, so yours wasn't saved. Load the current markup and draw your changes again.`);

// Saves the whole layer in place of the one the drawing started from, or clears
// it when nothing is left of it. Another save in between refuses this one.
export async function saveMarkup(db: Db, actor: Actor, env: Partial<Bindings>, id: string, input: PhotoMarkupInput): Promise<Photo> {
  return db.transaction(async (tx) => {
    const photo = await photoWithLayer(tx, actor, id);
    if (!can(actor, photoAreaActions[galleryOf(photo)].write)) throw forbidden();
    // Saves take turns on the photo's row: its first layer has no row to lock.
    await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.id, photo.id)).for("update");
    const [stored] = await tx.select({ layer: photoMarkups, by: users.name }).from(photoMarkups)
      .leftJoin(users, eq(users.id, sql`coalesce(${photoMarkups.updatedBy}, ${photoMarkups.createdBy})`))
      .where(eq(photoMarkups.attachmentId, photo.id));
    const layer = stored?.layer;
    if ((layer?.updatedAt.getTime() ?? null) !== (input.updatedAt === null ? null : Date.parse(input.updatedAt)))
      throw stale(layer ? `${stored.by ?? "Someone"} changed this photo's markup` : "This photo's markup was cleared");
    // Nothing drawn where nothing was: there is nothing to save.
    if (!layer && !input.marks.length) return (await toPhotos(tx, env, [photo]))[0];
    const mine = eq(photoMarkups.attachmentId, photo.id);
    const [saved] = !input.marks.length ? (await tx.delete(photoMarkups).where(mine), [])
      : layer ? await tx.update(photoMarkups).set({ marks: input.marks, updatedBy: actor.userId }).where(mine).returning()
      : await tx.insert(photoMarkups).values({ attachmentId: photo.id, marks: input.marks, createdBy: actor.userId, updatedBy: actor.userId }).returning();
    const facts = (row: typeof layer) => ({ marks: row?.marks.length ?? 0, savedAt: row?.updatedAt.toISOString() ?? null });
    await writeAudit(tx, actor, { entityType: "photo_markup", entityId: id, action: layer ? "update" : "create", before: layer ? facts(layer) : null, after: facts(saved) });
    return (await toPhotos(tx, env, [photo]))[0];
  });
}
