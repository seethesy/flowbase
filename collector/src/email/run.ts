import { randomUUID } from "node:crypto";
import {
  collectedLeadSchema,
  type CollectedLead,
  type CollectorRun,
  type CollectorRunStatus,
  emailRunSummary,
} from "../../../shared/collector.ts";
import { leadRecordId, type Ingest } from "../ingest.ts";
import { GmailAuthError, type Mailbox } from "./gmail.ts";
import { defaultGmailQuery, parseNotification } from "./parse.ts";

// One pass over the lead mailbox: find recent notification emails from
// the lead sites, turn each into a lead and post it, then post one CollectorRun with
// site "gmail". Re-reading an email gives the same record id, which the Worker
// ignores, so every run can simply look back a few days.
export type EmailRunOptions = {
  mailbox: Mailbox;
  ingest: Ingest;
  // Gmail search; the look-back window is added to it.
  query?: string;
  lookbackDays?: number;
  // Most emails read in one run.
  limit?: number;
  now?: () => Date;
  log?: (event: Record<string, unknown>) => void;
};

export const EMAIL_SITE = "gmail";
const DEFAULT_LOOKBACK_DAYS = 3;
const DEFAULT_LIMIT = 300;

export async function runEmailCollector(options: EmailRunOptions): Promise<CollectorRun> {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((event) => console.log(JSON.stringify(event)));
  const runId = randomUUID();
  const startedAt = now();
  const lookback = options.lookbackDays ?? DEFAULT_LOOKBACK_DAYS;
  const query = `(${options.query || defaultGmailQuery}) newer_than:${lookback}d`;

  let status: CollectorRunStatus = "ok";
  let message = "";
  let posted = 0;
  const tally = emptyTally();
  try {
    const ids = await options.mailbox.search(query, options.limit ?? DEFAULT_LIMIT);
    const leads = await readLeads(options.mailbox, ids, tally, log);
    // Oldest first, so a later message from the same client is the newest version.
    for (const lead of leads) {
      await options.ingest.postLeads([lead]);
      posted += 1;
    }
  } catch (error) {
    status = error instanceof GmailAuthError ? "needs_login" : "error";
    message = error instanceof Error ? error.message : "The mailbox could not be read.";
  }
  const { counts, unrecognized } = tally;
  const unrecognizedTotal = Object.values(unrecognized).reduce((sum, n) => sum + n, 0);
  const summary = emailRunSummary(counts, unrecognized);
  if (unrecognizedTotal) log({ event: "collector_email_unrecognized", ...unrecognized });
  const run: CollectorRun = {
    sourceRecordId: `${runId}:${EMAIL_SITE}`,
    runId,
    site: EMAIL_SITE,
    startedAt: startedAt.toISOString(),
    finishedAt: now().toISOString(),
    leadsFound: posted,
    status,
    message: (message ? `${message} ${summary}` : summary).slice(0, 1000),
  };
  log({ event: "collector_site", ...run });
  await options.ingest
    .postRun(run)
    .catch((error: Error) => log({ event: "collector_run_post_failed", error: error.message }));
  return run;
}

// What reading a batch of emails found; shared with the past-email import.
export type EmailTally = {
  counts: { emails: number; leads: number; ignored: number; other: number; invalid: number };
  unrecognized: Record<string, number>;
};

export const emptyTally = (): EmailTally => ({
  counts: { emails: 0, leads: 0, ignored: 0, other: 0, invalid: 0 },
  unrecognized: {},
});

// Reads and parses each email; returns its leads oldest first. The record id is
// computed from the lead's details alone, so the scheduled run and the past-email
// import give the same email the same id, and the Worker keeps one.
export async function readLeads(
  mailbox: Mailbox,
  ids: string[],
  tally: EmailTally,
  log: (event: Record<string, unknown>) => void,
): Promise<CollectedLead[]> {
  const leads: CollectedLead[] = [];
  for (const id of ids) {
    const email = await mailbox.read(id);
    tally.counts.emails += 1;
    const parsed = parseNotification(email);
    if (parsed.kind === "other") tally.counts.other += 1;
    else if (parsed.kind === "ignored") tally.counts.ignored += 1;
    else if (parsed.kind === "unrecognized")
      tally.unrecognized[parsed.site] = (tally.unrecognized[parsed.site] ?? 0) + 1;
    else {
      const { site, ...details } = parsed.lead;
      const result = collectedLeadSchema.safeParse({
        ...details,
        site,
        sourceRecordId: leadRecordId(site, details.sourceLeadId ?? id, details),
      });
      if (result.success) leads.push(result.data);
      else {
        tally.counts.invalid += 1;
        // Field names only; never the values.
        log({
          event: "collector_email_invalid",
          site,
          fields: result.error.issues.map((issue) => issue.path.join(".")),
        });
      }
    }
  }
  tally.counts.leads += leads.length;
  return leads.sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)));
}
