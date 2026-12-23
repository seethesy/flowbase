import { and, eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { EDIT_LOCK_SECONDS, type ProposalEditLock } from "../../../shared/proposals";
import type { Db, DbLike } from "../../db/client";
import { beoEditLocks, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { findVisibleEvent } from "../events/events";
import { findBeo } from "./beo";

// One editor at a time per BEO, like the proposal
// editor's lock. Opening the BEO editor takes the lock (or renews it
// while the editor is open); someone else then sees who is editing, reads the
// BEO read-only and can take over. A lock not renewed for EDIT_LOCK_SECONDS (a
// closed tab, a crash) is free. Saving the BEO, or one of its parts, is refused
// while someone else holds it.

const fresh = (heartbeatAt: Date, now: Date) => now.getTime() - heartbeatAt.getTime() < EDIT_LOCK_SECONDS * 1000;

async function holder(db: DbLike, userId: string) {
  const [row] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId));
  return row ?? { id: userId, name: "" };
}

async function editedBeoId(db: Db, actor: Actor, eventId: string) {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const beo = await findBeo(db, eventId);
  if (!beo) throw notFound("Banquet event order");
  return beo.id;
}

export async function takeBeoEditLock(db: Db, actor: Actor, eventId: string, input: { takeOver: boolean }, now = new Date()): Promise<ProposalEditLock> {
  const beoId = await editedBeoId(db, actor, eventId);
  const result = await db.transaction(async (tx) => {
    // Two people can open it at the same moment with no lock yet: one insert
    // wins, and the other reads the winner's lock on the next pass.
    for (;;) {
      const [current] = await tx.select().from(beoEditLocks).where(eq(beoEditLocks.beoId, beoId)).for("update");
      if (!current) {
        const [taken] = await tx.insert(beoEditLocks)
          .values({ beoId, userId: actor.userId, startedAt: now, heartbeatAt: now, createdBy: actor.userId, updatedBy: actor.userId })
          .onConflictDoNothing({ target: beoEditLocks.beoId })
          .returning({ id: beoEditLocks.id });
        if (!taken) continue;
        return { mine: true, userId: actor.userId, since: now };
      }
      const active = fresh(current.heartbeatAt, now);
      if (current.userId !== actor.userId && active && !input.takeOver)
        return { mine: false, userId: current.userId, since: current.startedAt };
      const since = current.userId === actor.userId && active ? current.startedAt : now;
      await tx.update(beoEditLocks)
        .set({ userId: actor.userId, startedAt: since, heartbeatAt: now, updatedBy: actor.userId })
        .where(eq(beoEditLocks.id, current.id));
      return { mine: true, userId: actor.userId, since };
    }
  });
  return { mine: result.mine, holder: await holder(db, result.userId), since: result.since.toISOString() };
}

// Closing the editor frees the lock (only the holder's own).
export async function releaseBeoEditLock(db: Db, actor: Actor, eventId: string) {
  const beoId = await editedBeoId(db, actor, eventId);
  await db.delete(beoEditLocks).where(and(eq(beoEditLocks.beoId, beoId), eq(beoEditLocks.userId, actor.userId)));
  return { mine: false, holder: null, since: null } satisfies ProposalEditLock;
}

// Every save asks this first: whoever took the BEO over isn't saved over by the
// person who had it before.
export async function refuseWhileOthersEdit(tx: DbLike, actor: Actor, beoId: string, now = new Date()) {
  const [lock] = await tx.select().from(beoEditLocks).where(eq(beoEditLocks.beoId, beoId)).for("update");
  if (!lock || lock.userId === actor.userId || !fresh(lock.heartbeatAt, now)) return;
  const { name } = await holder(tx, lock.userId);
  throw new ApiError(409, "BEO_IN_USE", `${name || "Someone else"} is editing this BEO now, so your changes weren't saved.`);
}
