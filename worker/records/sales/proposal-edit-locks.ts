import { and, eq } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import { EDIT_LOCK_SECONDS, uploadableProposalStages, type ProposalEditLock, type ProposalStage } from "../../../shared/proposals";
import type { Db } from "../../db/client";
import { proposalEditLocks, users } from "../../db/schema";
import { ApiError } from "../../hono";
import { findVisibleProposal } from "./proposals";

// One editor at a time per proposal. Opening the editor takes the lock
// (or renews it while the editor is open); someone else then sees who is editing
// and can open read-only or take over after confirming. A lock not renewed for
// EDIT_LOCK_SECONDS (a closed tab, a crash) is free. Saving still goes through
// the normal version upload; the lock only tells people apart.

const fresh = (heartbeatAt: Date, now: Date) => now.getTime() - heartbeatAt.getTime() < EDIT_LOCK_SECONDS * 1000;

async function holder(db: Db, userId: string) {
  const [row] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, userId));
  return row ?? { id: userId, name: "" };
}

export async function takeProposalEditLock(db: Db, actor: Actor, id: string, input: { takeOver: boolean }, now = new Date()): Promise<ProposalEditLock> {
  const proposal = await findVisibleProposal(db, actor, id);
  if (!(uploadableProposalStages as readonly ProposalStage[]).includes(proposal.stage))
    throw new ApiError(409, "INVALID_TRANSITION", "This proposal takes no new versions, so it can't be edited.");
  const result = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(proposalEditLocks).where(eq(proposalEditLocks.proposalId, id)).for("update");
    if (current && current.userId !== actor.userId && fresh(current.heartbeatAt, now) && !input.takeOver)
      return { mine: false, userId: current.userId, since: current.startedAt };
    const keep = current?.userId === actor.userId && fresh(current.heartbeatAt, now);
    const since = keep ? current.startedAt : now;
    if (current)
      await tx.update(proposalEditLocks)
        .set({ userId: actor.userId, startedAt: since, heartbeatAt: now, updatedBy: actor.userId })
        .where(eq(proposalEditLocks.id, current.id));
    else
      await tx.insert(proposalEditLocks).values({ proposalId: id, userId: actor.userId, startedAt: since, heartbeatAt: now,
        createdBy: actor.userId, updatedBy: actor.userId });
    return { mine: true, userId: actor.userId, since };
  });
  return { mine: result.mine, holder: await holder(db, result.userId), since: result.since.toISOString() };
}

// Closing the editor, or saving, frees the lock (only the holder's own).
export async function releaseProposalEditLock(db: Db, actor: Actor, id: string) {
  await findVisibleProposal(db, actor, id);
  await db.delete(proposalEditLocks).where(and(eq(proposalEditLocks.proposalId, id), eq(proposalEditLocks.userId, actor.userId)));
  return { mine: false, holder: null, since: null } satisfies ProposalEditLock;
}
