import { and, desc, eq, isNull } from "drizzle-orm";
import { emailRunCounts } from "../../../shared/collector";
import { connectionWebhookSources, type ConnectionActivity, type ConnectionActivityInput } from "../../../shared/connections";
import type { Db } from "../../db/client";
import { collectorRuns } from "../../db/schema";
import { listReceipts } from "../../ingest/receipts";

// The lead collector's Gmail run's site (collector/src/email/run.ts EMAIL_SITE).
const MAILBOX_SITE = "gmail";
const runResults: Record<string, string> = { ok: "Finished", needs_login: "Needs login", blocked: "Blocked", error: "Failed" };

// Company settings › Connections: each webhook source's latest receipt and
// the lead mailbox's latest run. Statuses come from shared/connections.ts.
export async function readConnectionActivity(db: Db): Promise<ConnectionActivityInput> {
  const webhooks: ConnectionActivityInput["webhooks"] = {};
  for (const source of new Set(Object.values(connectionWebhookSources))) {
    const [receipt] = await listReceipts(db, { source }, 1);
    if (!receipt) continue;
    const failed = receipt.jobStatus === "failed";
    webhooks[source] = {
      at: receipt.createdAt,
      ok: !failed,
      result: failed ? "Failed" : receipt.processedAt ? "Processed" : "Waiting",
      counts: null,
    };
  }
  const [run] = await db.select().from(collectorRuns)
    .where(and(eq(collectorRuns.site, MAILBOX_SITE), isNull(collectorRuns.archivedAt)))
    .orderBy(desc(collectorRuns.finishedAt)).limit(1);
  const mailbox: ConnectionActivity | null = run
    ? { at: run.finishedAt.toISOString(), ok: run.status === "ok", result: runResults[run.status] ?? run.status, counts: emailRunCounts(run.message) }
    : null;
  return { webhooks, mailbox };
}
