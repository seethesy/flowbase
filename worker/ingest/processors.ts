import { scanSystemHealth } from "../records/settings/system-health";
import { collectedLeadSchema, collectorRunSchema } from "../../shared/collector";
import { backupRuns, collectorRuns } from "../db/schema";
import { backupRunSchema } from "../../shared/backup-runs";
import { createLead } from "../records/leads/leads";
import { registerCollectorSite, scanCollectorHealth } from "../records/home/collector-health";
import type { IngestProcessor, ReceiptRow } from "./receipts";
import type { JobContext } from "../jobs/queue";
import type { LeadIntake } from "../../shared/leads";
import { acknowledgeInquiry } from "../records/leads/inquiry-acknowledgment";
import { sendNow } from "../records/sales/client-emails";
import { thumbtackLead } from "./thumbtack";
import { websiteInquirySchema } from "../../shared/website-inquiry";
import { z } from "zod";
import { recordGithubUsage } from "../records/settings/usage";
import { connectMessageSchema, statusOfEvent } from "../../shared/signatures";
import { applyEnvelopeStatus } from "../records/sales/signatures";
import { applySquareCancellation, applySquarePayment } from "../records/sales/invoice-delivery";
import { squareInvoiceChange } from "../payments/square-webhook";

// A lead from a machine source. A new one is acknowledged to the client by
// email where the company has switched that on, in the transaction that made
// the lead, so a receipt processed again never acknowledges twice. A past lead
// that is being imported is not acknowledged.
async function receiveLead(receipt: ReceiptRow, { db, env }: JobContext, lead: LeadIntake) {
  const queued = await db.transaction(async (tx) => {
    const made = await createLead(tx, lead);
    return made.created && !lead.pastImport ? acknowledgeInquiry(tx, env ?? {}, { leadId: made.id, receipt }) : null;
  });
  if (queued) await sendNow(db, env ?? {}, queued);
}

// Turns stored receipts into records, by ingest source. A receipt that
// doesn't parse fails its job, so it shows in the admin receipts list for replay.
export const ingestProcessors = new Map<string, IngestProcessor>([
  [
    "actions-usage",
    async (receipt, { db }) => {
      const report = z.object({ sourceRecordId: z.string(),
        period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        minutes: z.number().finite().nonnegative() }).parse(JSON.parse(receipt.body));
      await recordGithubUsage(db, report.period, report.minutes);
    },
  ],
  // Lead collector: one lead per receipt, channel "collector".
  [
    "leads",
    async (receipt, context) => {
      const { site, raw, sourceRecordId, ...lead } = collectedLeadSchema.parse(
        JSON.parse(receipt.body),
      );
      await receiveLead(receipt, context, {
        ...lead,
        channel: "collector",
        rawPayload: { site, sourceRecordId, ...raw },
      });
    },
  ],
  // Thumbtack lead webhooks, channel "webhook". A status update for a
  // lead already stored updates that lead (createLead, by source lead id).
  [
    "thumbtack",
    async (receipt, context) => {
      const lead = thumbtackLead(JSON.parse(receipt.body));
      if (!lead) throw new Error("The Thumbtack payload has no negotiationID.");
      await receiveLead(receipt, context, lead);
    },
  ],
  // DocuSign Connect: where a proposal's envelope is. Other events, and
  // envelopes Flowbase didn't send, change nothing.
  [
    "docusign",
    async (receipt, { db, env }) => {
      const message = connectMessageSchema.parse(JSON.parse(receipt.body));
      const status = statusOfEvent(message.event);
      const generated = Date.parse(message.generatedDateTime ?? "");
      if (status)
        await applyEnvelopeStatus(db, env ?? {}, {
          envelopeId: message.data.envelopeId.toLowerCase(), status,
          at: Number.isNaN(generated) ? receipt.createdAt : new Date(generated),
        });
    },
  ],
  // Square: payments on an invoice, and invoices canceled there. Other events,
  // and invoices Flowbase didn't make, change nothing.
  [
    "square",
    async (receipt, { db, env }) => {
      const change = squareInvoiceChange(JSON.parse(receipt.body), receipt.createdAt);
      if (change?.kind === "paid") await applySquarePayment(db, env ?? {}, change);
      else if (change?.kind === "canceled") await applySquareCancellation(db, env ?? {}, change.squareInvoiceId);
    },
  ],
  // Website inquiry form, channel "webhook", source Website. The same
  // submission id again updates the same lead (createLead, by source lead id).
  [
    "website",
    async (receipt, context) => {
      const inquiry = websiteInquirySchema.parse(JSON.parse(receipt.body));
      const { submissionId, eventDate, ...details } = inquiry;
      await receiveLead(receipt, context, {
        ...details,
        channel: "webhook",
        source: "Website",
        sourceLeadId: submissionId,
        eventDate: eventDate || null,
        receivedAt: receipt.createdAt.toISOString(),
        rawPayload: inquiry,
      });
    },
  ],
  // Nightly backup results: one row per run; the same run again is ignored.
  [
    "backup-runs",
    async (receipt, { db }) => {
      const { runId, startedAt, finishedAt, ...run } = backupRunSchema.parse(JSON.parse(receipt.body));
      await db
        .insert(backupRuns)
        .values({ runId, startedAt: new Date(startedAt), finishedAt: new Date(finishedAt), ...run })
        .onConflictDoNothing();
      await scanSystemHealth(db);
    },
  ],
  [
    "collector-runs",
    async (receipt, { db }) => {
      const run = collectorRunSchema.parse(JSON.parse(receipt.body));
      await db
        .insert(collectorRuns)
        .values({
          runId: run.runId,
          site: run.site,
          startedAt: new Date(run.startedAt),
          finishedAt: new Date(run.finishedAt),
          leadsFound: run.leadsFound,
          status: run.status,
          message: run.message,
        })
        .onConflictDoNothing();
      await registerCollectorSite(db, run.site);
      await scanCollectorHealth(db, new Date(run.finishedAt));
    },
  ],
]);
