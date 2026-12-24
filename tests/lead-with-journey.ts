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

// A proposal of the lead with these versions, oldest first: each finished on an
// instant at a total, or with none (null).
export async function quoteLead(db: DbLike, leadId: string, versions: readonly (readonly [totalCents: number | null, at: string])[]): Promise<void> {
  const [proposal] = await db.insert(s.proposals).values({ leadId, title: "Synthetic proposal" }).returning({ id: s.proposals.id });
  await db.insert(s.proposalVersions).values(versions.map(([totalCents, at], index) => ({
    proposalId: proposal.id, number: index + 1, status: "ready" as const, completedAt: new Date(at),
    docx: { key: `p/${proposal.id}-${index}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    pricing: totalCents === null ? null : { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
  })));
}
