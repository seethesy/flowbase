import type { LeadStatus } from "../shared/leads";
import type { DbLike } from "../worker/db/client";
import * as s from "../worker/db/schema";

// A lead as the app leaves it: received on an instant and moved to each status on
// its own, with the history rows those moves write. `imported`: a past record an
// import made at its first status, which was never moved there.
let n = 0;
export type LeadMoves = readonly (readonly [to: LeadStatus, at: string])[];
export async function leadWithJourney(
  db: DbLike, receivedAt: string, moves: LeadMoves = [], values: Partial<typeof s.leads.$inferInsert> = {}, { imported = false } = {},
): Promise<string> {
  n += 1;
  const start = imported ? moves[0][0] : "inquiry";
  const steps = (imported ? moves.slice(1) : moves).map(([to, at], index, all) => ({ from: index ? all[index - 1][0] : start, to, at: new Date(at) }));
  const [lead] = await db.insert(s.leads).values({
    name: `Person ${n}`, eventName: `Synthetic lead ${n}`, eventType: "Wedding", channel: imported ? "import" : "manual",
    receivedAt: new Date(receivedAt), status: steps.at(-1)?.to ?? start,
    firstRespondedAt: steps.find(({ from, to }) => from === "inquiry" && to !== "lost")?.at ?? null, ...values,
  }).returning({ id: s.leads.id });
  await db.insert(s.leadStatusHistory).values([
    { leadId: lead.id, fromStatus: null, toStatus: start, createdAt: new Date(receivedAt) },
    ...steps.map(({ from, to, at }) => ({ leadId: lead.id, fromStatus: from, toStatus: to, createdAt: at })),
  ]);
  return lead.id;
}
