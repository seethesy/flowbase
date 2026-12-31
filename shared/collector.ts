import { z } from "zod";
import { leadIntakeSchema } from "./leads.ts";
import { counted } from "./plural.ts";

// What the lead collector (`collector/`) posts to the ingestion endpoint.
// Shared by the collector and the Worker so both validate the same shape.
// The collector runs this file directly under Node, so its imports name the .ts file.

// One lead, as POST /api/ingest/leads. sourceRecordId names this version of the
// lead (site, lead id and a hash of its details), so an updated lead is a new
// receipt while a re-posted unchanged one is ignored; createLead then updates the
// stored lead by source and source lead id.
export const collectedLeadSchema = leadIntakeSchema
  .omit({ channel: true, rawPayload: true })
  .extend({
    sourceRecordId: z.string().min(1).max(200),
    // The site module's name, e.g. "bark".
    site: z.string().min(1).max(50),
    // What the module read from the page, kept as the lead's raw payload.
    raw: z.record(z.string(), z.unknown()).default({}),
  });
export type CollectedLead = z.input<typeof collectedLeadSchema>;

export const collectorRunStatusSchema = z.enum([
  "ok",
  "needs_login",
  "blocked",
  "error",
]);
export type CollectorRunStatus = z.infer<typeof collectorRunStatusSchema>;

// One site's result for one run, as POST /api/ingest/collector-runs. Collector
// health and alerts read these.
export const collectorRunSchema = z.object({
  // `<runId>:<site>`: one record per site per run.
  sourceRecordId: z.string().min(1).max(200),
  runId: z.string().uuid(),
  site: z.string().min(1).max(50),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  leadsFound: z.number().int().min(0),
  status: collectorRunStatusSchema,
  // Why a site stopped; never contains client details.
  message: z.string().max(1000).default(""),
});
export type CollectorRun = z.input<typeof collectorRunSchema>;

// The email run's counts (Developer › Connections shows them).
export type EmailRunCounts = { read: number; imported: number; unrecognized: number };
// The lead collector's Gmail run (collector/src/email/run.ts) reports its
// counts in its message: "12 emails read, 3 leads, 2 not recognized (bark: 2)."
export function emailRunSummary(counts: { emails: number; leads: number; invalid: number }, unrecognized: Record<string, number>): string {
  const unrecognizedTotal = Object.values(unrecognized).reduce((sum, n) => sum + n, 0);
  return (
    `${counted(counts.emails, "email")} read, ${counted(counts.leads, "lead")}` +
    (unrecognizedTotal
      ? `, ${unrecognizedTotal} not recognized (${Object.entries(unrecognized)
          .map(([site, n]) => `${site}: ${n}`)
          .join(", ")})`
      : "") +
    (counts.invalid ? `, ${counts.invalid} invalid` : "") +
    "."
  );
}
// Those counts read back from a run's message; null when it holds none (a run
// that stopped before reading).
export function emailRunCounts(message: string): EmailRunCounts | null {
  const match = /(\d+) emails? read, (\d+) leads?(?:, (\d+) not recognized)?/.exec(message);
  if (!match) return null;
  return { read: Number(match[1]), imported: Number(match[2]), unrecognized: Number(match[3] ?? 0) };
}
