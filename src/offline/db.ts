import Dexie, { type EntityTable } from "dexie";
import type { Attachment } from "../../shared/attachments";
import type { User } from "../../shared/users";
import { CopyError, removeEndedCopies, type CopyStore, type SavedBeo, type SavedFile } from "./copies";
import { withCheck, type CheckStore, type PullCheck } from "./pull-checks";

// The BEOs kept on this device (ADR-18), in IndexedDB, read-only but for the checks
// on their pull lists. They hold only what the signed-in person's role may see (the
// API already projects it), are brought up to date each time Flowbase opens online,
// and are removed on sign-out.

// A file is kept as its bytes: Safari can't keep a Blob in a private window. Older
// copies hold one.
type StoredFile = { key: string } & ({ bytes: ArrayBuffer; type: string } | { blob: Blob });
const blobOf = (file: StoredFile) => ("blob" in file ? file.blob : new Blob([file.bytes], { type: file.type }));
const storedFile = async ({ key, blob }: SavedFile): Promise<StoredFile> => ({ key, bytes: await blob.arrayBuffer(), type: blob.type });

type OfflineDb = Dexie & {
  beos: EntityTable<SavedBeo, "eventId">;
  // The photo lists of a copy saved before BEOs were kept by choice; its photos
  // are in `images`, one per size.
  attachmentLists: EntityTable<{ key: string; items: Attachment[] }, "key">;
  // The PDF and pictures of the copies.
  images: EntityTable<StoredFile, "key">;
  meta: EntityTable<{ key: string; value: string }, "key">;
  profile: EntityTable<{ key: string; user: User }, "key">;
  // The checks to send once there is a signal, the last one of each line.
  checks: EntityTable<PullCheck, "lineId">;
};

let instance: OfflineDb | undefined;
function offlineDb(): OfflineDb {
  if (!instance) {
    const db = new Dexie("flowbase-offline") as OfflineDb;
    db.version(1).stores({
      beos: "eventId",
      attachmentLists: "key",
      images: "key",
      meta: "key",
      profile: "key",
    });
    db.version(2).stores({ checks: "lineId" });
    instance = db;
  }
  return instance;
}

// Storage can be missing or refused (private windows, blocked site data): the app
// then simply has no offline copy.
async function safely<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch {
    return fallback;
  }
}

// A request that never reached the server (no signal), as opposed to one the
// server answered with an error.
export const isNetworkError = (error: unknown) =>
  error instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);

const imageKey = (attachmentId: string, variant: string) => `${attachmentId}:${variant}`;
const areaListKey = (areaId: string) => `beo_area:${areaId}`;
const areaIds = ({ beo: { content } }: SavedBeo) => [...content.layout.areas, ...content.setupCleanup.areas].map((area) => area.id);

// Out of space, however the browser or Dexie wraps it.
const isFull = (error: unknown): boolean => {
  const { name, inner } = (error ?? {}) as { name?: string; inner?: unknown };
  return name === "QuotaExceededError" || (inner !== undefined && inner !== error && isFull(inner));
};
async function stored<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CopyError) throw error;
    throw new CopyError(isFull(error) ? "full" : "storage");
  }
}

// Files and lists no copy uses any more.
async function prune(db: OfflineDb) {
  const rows = await db.beos.toArray();
  const lists = new Set(rows.filter((row) => !row.files).flatMap(areaIds).map(areaListKey));
  const used = new Set(rows.flatMap((row) => row.files ?? [`beo-pdf:${row.eventId}`]));
  for (const list of await db.attachmentLists.toArray()) {
    if (!lists.has(list.key)) await db.attachmentLists.delete(list.key);
    else for (const file of list.items) for (const variant of Object.keys(file.urls)) used.add(imageKey(file.id, variant));
  }
  const keys = await db.images.toCollection().primaryKeys();
  await db.images.bulkDelete(keys.filter((key) => !used.has(key)));
}

const clearAll = (db: OfflineDb) =>
  db.transaction("rw", [db.beos, db.checks, db.attachmentLists, db.images, db.meta, db.profile], () =>
    Promise.all([db.beos.clear(), db.checks.clear(), db.attachmentLists.clear(), db.images.clear(), db.meta.clear(), db.profile.clear()]));

export const copyStore: CopyStore = {
  claim: (userId) => stored(async () => {
    const db = offlineDb();
    const owner = await db.meta.get("user");
    if (owner?.value === userId) return;
    if (owner) {
      const profile = await db.profile.get("user");
      await clearAll(db);
      if (profile?.user.id === userId) await db.profile.put(profile);
    }
    await db.meta.put({ key: "user", value: userId });
  }),
  list: () => stored(() => offlineDb().beos.toArray()),
  files: (keys) => stored(async () => {
    const found = await offlineDb().images.bulkGet(keys);
    return new Map(found.flatMap((file) => (file ? [[file.key, blobOf(file)] as const] : [])));
  }),
  put: (userId, copy, files, update) => stored(async () => {
    const db = offlineDb();
    // Read before the transaction, which would end while it waits for them.
    const kept = await Promise.all(files.map(storedFile));
    await db.transaction("rw", [db.beos, db.checks, db.attachmentLists, db.images, db.meta], async () => {
      // Signed out, or someone else signed in, while it was being made.
      if ((await db.meta.get("user"))?.value !== userId) throw new CopyError("gone");
      if (update && !(await db.beos.get(copy.eventId))) return;
      await db.images.bulkPut(kept);
      // A check that still waits to be sent stays on it.
      const waiting = await db.checks.filter((check) => check.eventId === copy.eventId).toArray();
      await db.beos.put(waiting.reduce(withCheck, copy));
      await prune(db);
    });
  }),
  remove: (eventIds) => stored(async () => {
    const db = offlineDb();
    await db.transaction("rw", [db.beos, db.attachmentLists, db.images], async () => {
      await db.beos.bulkDelete(eventIds);
      await prune(db);
    });
  }),
};

export const checkStore: CheckStore = {
  waiting: () => stored(() => offlineDb().checks.toArray()),
  drop: (check) => stored(async () => {
    const db = offlineDb();
    await db.transaction("rw", [db.checks], async () => {
      if ((await db.checks.get(check.lineId))?.at === check.at) await db.checks.delete(check.lineId);
    });
  }),
};
// A check made with no signal, on the copy and for the server. False when the
// event's BEO isn't kept here.
export const keepCheck = (check: PullCheck) => safely(async () => {
  const db = offlineDb();
  return db.transaction("rw", [db.beos, db.checks], async () => {
    const copy = await db.beos.get(check.eventId);
    if (!copy) return false;
    await db.beos.put(withCheck(copy, check));
    await db.checks.put(check);
    return true;
  });
}, false);
export const anyWaitingCheck = () => safely(async () => (await offlineDb().checks.count()) > 0, false);

export const cachedBeo = (eventId: string) => safely(() => offlineDb().beos.get(eventId), undefined);
// The person has opened the copy: its guest restrictions are no longer news.
export const markRestrictionsSeen = (eventId: string) =>
  safely(async () => { await offlineDb().beos.update(eventId, { restrictionsUpdated: false }); }, undefined);
// The copies to read, soonest event first; those of events that are over go.
export const cachedBeos = () =>
  safely(async () => (await removeEndedCopies(copyStore)).sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt)), []);
export const anyCachedBeo = () => safely(async () => (await offlineDb().beos.count()) > 0, false);
export const cachedFile = (key: string): Promise<SavedFile | undefined> => safely(async () => {
  const file = await offlineDb().images.get(key);
  return file && { key, blob: blobOf(file) };
}, undefined);
// The photos of an area on an older copy, each with the size its pages show.
export const cachedAreaPhotos = (areaId: string) => safely(async () => {
  const db = offlineDb();
  const list = await db.attachmentLists.get(areaListKey(areaId));
  return Promise.all((list?.items ?? []).filter((file) => file.kind === "photo").map(async (file) => {
    const photo = await db.images.get(imageKey(file.id, "display")) ?? await db.images.get(imageKey(file.id, "original"));
    return { file, blob: photo && blobOf(photo) };
  }));
}, []);

// Signing out (or changing user) removes every cached BEO, file and the profile.
export const clearOfflineData = () => safely(async () => { await clearAll(offlineDb()); }, undefined);

export const rememberProfile = (user: User) =>
  safely(() => offlineDb().profile.put({ key: "user", user }), undefined);
export const cachedProfile = () =>
  safely(async () => (await offlineDb().profile.get("user"))?.user ?? null, null);
