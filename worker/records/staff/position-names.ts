import { sql } from "drizzle-orm";
import type { DbLike } from "../../db/client";
import { positionPay } from "../../db/schema";

// A schedule and a row of hours keep a position by its name, and pay follows the
// position: its earlier names are kept, so a schedule written before a rename
// still finds the rate, the color and who approves.
export async function keepPositionName(tx: DbLike, actor: { userId: string }, positionId: string, name: string) {
  await tx.insert(positionPay)
    .values({ positionId, formerNames: [name], createdBy: actor.userId, updatedBy: actor.userId })
    .onConflictDoUpdate({
      target: positionPay.positionId,
      set: {
        formerNames: sql`case when ${positionPay.formerNames} @> ${JSON.stringify([name])}::jsonb then ${positionPay.formerNames}
          else ${positionPay.formerNames} || ${JSON.stringify([name])}::jsonb end`,
        updatedBy: actor.userId,
      },
    });
}
