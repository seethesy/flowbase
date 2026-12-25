import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { can } from "../../../shared/policy";
import { STORED_PICTURE_TYPE } from "../../../shared/picture-file";
import { DEFAULT_SHOW_PICTURES, type PictureSaved, type ProfilePictures } from "../../../shared/profile-pictures";
import type { Bindings, FileStore } from "../../bindings";
import { writeAudit } from "../../audit/log";
import type { Db, DbLike } from "../../db/client";
import { users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { pictureKey } from "../../attachments/picture-key";
import { errorFields } from "../../errors";

// Profile pictures. The picture is one square JPEG in the file store, under a
// random id that is new with every upload and is kept on the person's user row.
// Everyone signed in may see them; a person sets and removes their own, and an
// Admin (users.manage) may remove anyone's.

// Who has a picture, and whether the signed-in person sees them. The list is
// whole either way: a profile's menu offers Remove Picture with the switch off
// too. A deleted person's picture is left out until they are restored.
export async function profilePictures(db: DbLike, actor: Actor): Promise<ProfilePictures> {
  const [me] = await db.select({ show: users.showProfilePictures }).from(users).where(eq(users.id, actor.userId));
  const rows = await db.select({ id: users.id, pictureId: users.pictureId }).from(users)
    .where(and(isNotNull(users.pictureId), isNull(users.archivedAt)));
  return { show: me?.show ?? DEFAULT_SHOW_PICTURES, pictures: Object.fromEntries(rows.map((row) => [row.id, row.pictureId!])) };
}

export async function saveShowPictures(db: Db, actor: Actor, show: boolean): Promise<ProfilePictures> {
  await db
    .update(users)
    // updated_at is set to itself, so an open staff edit doesn't go stale.
    .set({ showProfilePictures: show, updatedAt: sql`${users.updatedAt}` })
    .where(eq(users.id, actor.userId));
  return profilePictures(db, actor);
}

function pictureStore(env: Partial<Bindings>): FileStore & Required<Pick<FileStore, "get" | "put">> {
  const files = env.FILES;
  if (!files?.get || !files.put) throw new ApiError(503, "STORAGE_NOT_CONFIGURED", "File storage is not configured.");
  return files as FileStore & Required<Pick<FileStore, "get" | "put">>;
}

// The picture's bytes, while someone still has it: a replaced or removed
// picture is gone at once, whatever the file store still holds.
export async function readPicture(db: DbLike, env: Partial<Bindings>, pictureId: string): Promise<ArrayBuffer> {
  const userId = await pictureOwner(db, pictureId);
  const object = await pictureStore(env).get(pictureKey(userId, pictureId));
  if (!object) throw notFound("Picture");
  return object.arrayBuffer();
}
export async function pictureOwner(db: DbLike, pictureId: string): Promise<string> {
  const [row] = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.pictureId, pictureId), isNull(users.archivedAt)));
  if (!row) throw notFound("Picture");
  return row.id;
}

// Only the person themselves sets their picture.
export function assertMaySetPicture(actor: Actor, id: string) {
  if (id !== actor.userId) throw forbidden();
}

export async function setPicture(db: Db, actor: Actor, env: Partial<Bindings>, id: string, bytes: ArrayBuffer): Promise<PictureSaved> {
  assertMaySetPicture(actor, id);
  const files = pictureStore(env);
  const pictureId = crypto.randomUUID();
  const key = pictureKey(id, pictureId);
  await files.put(key, bytes, { httpMetadata: { contentType: STORED_PICTURE_TYPE } });
  try {
    await replacePicture(db, actor, files, id, pictureId);
  } catch (error) {
    await removeFile(files, key);
    throw error;
  }
  return { pictureId };
}

export async function removePicture(db: Db, actor: Actor, env: Partial<Bindings>, id: string): Promise<PictureSaved> {
  if (id !== actor.userId && !can(actor, "users.manage")) throw forbidden();
  await replacePicture(db, actor, pictureStore(env), id, null);
  return { pictureId: null };
}

// Points the person's row at the new picture (or none), then deletes the old file.
async function replacePicture(db: Db, actor: Actor, files: FileStore, id: string, pictureId: string | null) {
  const old = await db.transaction(async (tx) => {
    const [row] = await tx.select({ pictureId: users.pictureId }).from(users)
      .where(and(eq(users.id, id), isNull(users.archivedAt))).for("update");
    if (!row) throw notFound("Staff member");
    if (row.pictureId === pictureId) return null;
    await tx.update(users)
      .set({ pictureId, updatedAt: sql`${users.updatedAt}` })
      .where(eq(users.id, id));
    await writeAudit(tx, actor, {
      entityType: "user",
      entityId: id,
      action: "update",
      before: { picture: row.pictureId },
      after: { picture: pictureId },
    });
    return row.pictureId;
  });
  if (old) await removeFile(files, pictureKey(id, old));
}

// After the commit nothing points at the file any more, so a store that
// refuses the delete leaves an unreachable file and fails nothing.
async function removeFile(files: FileStore, key: string) {
  try {
    await files.delete(key);
  } catch (error) {
    console.error(JSON.stringify({
      event: "picture_file_delete_failed",
      key,
      ...errorFields(error),
    }));
  }
}
