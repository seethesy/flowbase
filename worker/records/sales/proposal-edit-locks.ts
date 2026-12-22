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
    // Two people can open it at the same moment with no lock yet: one insert
    // wins, and the other reads the winner's lock on the next pass.
    for (;;) {
      const [current] = await tx.select().from(proposalEditLocks).where(eq(proposalEditLocks.proposalId, id)).for("update");
      if (!current) {
        const [taken] = await tx.insert(proposalEditLocks)
          .values({ proposalId: id, userId: actor.userId, startedAt: now, heartbeatAt: now, createdBy: actor.userId, updatedBy: actor.userId })
          .onConflictDoNothing({ target: proposalEditLocks.proposalId })
          .returning({ id: proposalEditLocks.id });
        if (!taken) continue;
        return { mine: true, userId: actor.userId, since: now };
      }
      const active = fresh(current.heartbeatAt, now);
      if (current.userId !== actor.userId && active && !input.takeOver)
        return { mine: false, userId: current.userId, since: current.startedAt };
      const since = current.userId === actor.userId && active ? current.startedAt : now;
      await tx.update(proposalEditLocks)
        .set({ userId: actor.userId, startedAt: since, heartbeatAt: now, updatedBy: actor.userId })
        .where(eq(proposalEditLocks.id, current.id));
      return { mine: true, userId: actor.userId, since };
    }
  });
  return { mine: result.mine, holder: await holder(db, result.userId), since: result.since.toISOString() };
}

// Closing the editor, or saving, frees the lock (only the holder's own).
export async function releaseProposalEditLock(db: Db, actor: Actor, id: string) {
  await findVisibleProposal(db, actor, id);
  await db.delete(proposalEditLocks).where(and(eq(proposalEditLocks.proposalId, id), eq(proposalEditLocks.userId, actor.userId)));
  return { mine: false, holder: null, since: null } satisfies ProposalEditLock;
}
