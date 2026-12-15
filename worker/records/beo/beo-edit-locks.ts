import { and, eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { EDIT_LOCK_SECONDS, type ProposalEditLock } from "../../../shared/proposals";
import type { Db } from "../../db/client";
import { beoEditLocks, users } from "../../db/schema";
import { ApiError, forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { findVisibleEvent } from "../events/events";
import { findBeo } from "./beo";

// One editor at a time per structured BEO, like the proposal
// editor's lock. Opening the BEO editor takes the lock (or renews it
// while the editor is open); someone else then sees who is editing, reads the
// BEO read-only and can take over. A lock not renewed for EDIT_LOCK_SECONDS (a
// closed tab, a crash) is free. Saving still goes through the normal save; the
// lock only tells people apart.

const fresh = (heartbeatAt: Date, now: Date) => now.getTime() - heartbeatAt.getTime() < EDIT_LOCK_SECONDS * 1000;

async function holder(db: Db, userId: string) {
  const [row] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId));
  return row ?? { id: userId, name: "" };
}

async function structuredBeoId(db: Db, actor: Actor, eventId: string) {
  if (!can(actor, "events.write")) throw forbidden();
  await findVisibleEvent(db, actor, eventId);
  const beo = await findBeo(db, eventId);
  if (!beo) throw notFound("Banquet event order");
  if (!beo.document) throw new ApiError(409, "NOT_STRUCTURED", "This BEO wasn't built from a structured proposal. It opens on the BEO page.");
  return beo.id;
}

export async function takeBeoEditLock(db: Db, actor: Actor, eventId: string, input: { takeOver: boolean }, now = new Date()): Promise<ProposalEditLock> {
  const beoId = await structuredBeoId(db, actor, eventId);
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(beoEditLocks).where(eq(beoEditLocks.beoId, beoId)).for("update");
    if (current && current.userId !== actor.userId && fresh(current.heartbeatAt, now) && !input.takeOver)
      return { mine: false, userId: current.userId, since: current.startedAt };
    const keep = current?.userId === actor.userId && fresh(current.heartbeatAt, now);
    const since = keep ? current.startedAt : now;
    if (current)
      await tx.update(beoEditLocks)
        .set({ userId: actor.userId, startedAt: since, heartbeatAt: now, updatedBy: actor.userId })
        .where(eq(beoEditLocks.id, current.id));
    else
      await tx.insert(beoEditLocks).values({ beoId, userId: actor.userId, startedAt: since, heartbeatAt: now,
        createdBy: actor.userId, updatedBy: actor.userId });
    return { mine: true, userId: actor.userId, since };
  });
  return { mine: result.mine, holder: await holder(db, result.userId), since: result.since.toISOString() };
}

// Closing the editor frees the lock (only the holder's own).
export async function releaseBeoEditLock(db: Db, actor: Actor, eventId: string) {
  const beoId = await structuredBeoId(db, actor, eventId);
  await db.delete(beoEditLocks).where(and(eq(beoEditLocks.beoId, beoId), eq(beoEditLocks.userId, actor.userId)));
  return { mine: false, holder: null, since: null } satisfies ProposalEditLock;
}
