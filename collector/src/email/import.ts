/// <reference types="node" />
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Ingest } from "../ingest.ts";
import type { Mailbox } from "./gmail.ts";
import { defaultGmailQuery } from "./parse.ts";
import { emptyTally, readLeads } from "./run.ts";

// The one-time import of past lead emails. Started by hand from the ops
// collector workflow with a start date (COLLECTOR_GMAIL_IMPORT=on and
// COLLECTOR_GMAIL_IMPORT_SINCE, default two years back). It walks the mailbox a
// few days at a time from the start date forward, posts each window's leads
// oldest first, and saves where it got to after every window. A stopped run (time
// budget, job cancelled, an error) is continued by the next one from the last
// finished window; anything posted twice has the same record id as before, so the
// Worker skips it and the run counts it as a duplicate. Leads are posted with
// pastImport, so the Worker files one whose event date has passed as Lost ("past
// date, imported"). The scheduled run (run.ts) is not changed by any of this.

export type ImportCursor = {
  // The start date the import was asked for; a different one starts over.
  since: string;
  // The first day not yet imported, YYYY-MM-DD.
  next: string;
};

export type CursorStore = {
  load: () => Promise<ImportCursor | null>;
  save: (cursor: ImportCursor) => Promise<void>;
};

// Plain JSON beside the browser sessions (the workflow caches that folder between
// runs). Holds two dates and nothing else, so it needs no encryption.
export function fileCursorStore(directory: string): CursorStore {
  const path = join(directory, "gmail-import.json");
  return {
    load: async () => {
      const text = await readFile(path, "utf8").catch(() => "");
      try {
        const value = JSON.parse(text) as Partial<ImportCursor>;
        return typeof value.since === "string" && typeof value.next === "string"
          ? { since: value.since, next: value.next }
          : null;
      } catch {
        return null;
      }
    },
    save: async (cursor) => {
      await mkdir(directory, { recursive: true });
      await writeFile(path, JSON.stringify(cursor));
    },
  };
}

export type ImportOptions = {
  mailbox: Mailbox;
  ingest: Ingest;
  cursor: CursorStore;
  // First day to import, YYYY-MM-DD.
  since: string;
  query?: string;
  // Days per Gmail search.
  windowDays?: number;
  // Most emails one window may hold; a fuller window is split in half.
  windowLimit?: number;
  // Stops starting new windows after this long; the next run continues.
  budgetMs?: number;
  now?: () => Date;
  log?: (event: Record<string, unknown>) => void;
};

export type ImportResult = {
  status: "complete" | "partial" | "error";
  // Dates covered: since → the first day not yet imported.
  since: string;
  next: string;
  read: number;
  imported: number;
  duplicates: number;
  unrecognized: Record<string, number>;
  ignored: number;
  invalid: number;
  message: string;
};

const DEFAULT_WINDOW_DAYS = 14;
const DEFAULT_WINDOW_LIMIT = 500;
const DAY = 24 * 60 * 60_000;

const addDays = (date: string, days: number) =>
  new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) =>
  Math.round((new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / DAY);
// Gmail's after:/before: take YYYY/MM/DD; after: is inclusive and before: is
// exclusive, so back-to-back windows neither overlap nor leave a gap.
const gmailDate = (date: string) => date.replaceAll("-", "/");

export async function runEmailImport(options: ImportOptions): Promise<ImportResult> {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((event) => console.log(JSON.stringify(event)));
  const started = now().getTime();
  const budgetMs = options.budgetMs ?? 45 * 60_000;
  const windowLimit = options.windowLimit ?? DEFAULT_WINDOW_LIMIT;
  const base = options.query || defaultGmailQuery;
  // Through today: the window ending tomorrow (exclusive) includes today's mail.
  const end = addDays(now().toISOString().slice(0, 10), 1);

  const saved = await options.cursor.load();
  let next = saved && saved.since === options.since ? saved.next : options.since;
  if (saved?.since === options.since && next > options.since)
    log({ event: "collector_import_resumed", since: options.since, next });

  const tally = emptyTally();
  let duplicates = 0;
  let imported = 0;
  let status: ImportResult["status"] = "complete";
  let message = "";
  try {
    let windowDays = options.windowDays ?? DEFAULT_WINDOW_DAYS;
    while (next < end) {
      if (now().getTime() - started > budgetMs) {
        status = "partial";
        message = "Stopped at the time limit; run the import again with the same start date to continue.";
        break;
      }
      const until = addDays(next, Math.min(windowDays, daysBetween(next, end)));
      const ids = await options.mailbox.search(
        `(${base}) after:${gmailDate(next)} before:${gmailDate(until)}`,
        windowLimit + 1,
      );
      if (ids.length > windowLimit && daysBetween(next, until) > 1) {
        // Too many emails for one search: try half the days.
        windowDays = Math.max(1, Math.floor(daysBetween(next, until) / 2));
        continue;
      }
      const leads = await readLeads(options.mailbox, ids.slice(0, windowLimit), tally, log);
      for (const lead of leads) {
        // pastImport after the record id was made, so the id matches the scheduled run's.
        const answer = await options.ingest.postLeads([{ ...lead, pastImport: true }]);
        if (answer && answer.duplicates > 0) duplicates += 1;
        else imported += 1;
      }
      next = until;
      await options.cursor.save({ since: options.since, next });
      log({ event: "collector_import_window", until: next, emails: ids.length, leads: leads.length });
      windowDays = options.windowDays ?? DEFAULT_WINDOW_DAYS;
    }
  } catch (error) {
    status = "error";
    message = error instanceof Error ? error.message : "The mailbox could not be read.";
  }
  const result: ImportResult = {
    status,
    since: options.since,
    next,
    read: tally.counts.emails,
    imported,
    duplicates,
    unrecognized: tally.unrecognized,
    ignored: tally.counts.ignored,
    invalid: tally.counts.invalid,
    message,
  };
  log({ event: "collector_import", ...result });
  return result;
}

// The run's summary for the workflow log and the Actions job summary.
export function importSummary(result: ImportResult): string {
  const unrecognized = Object.values(result.unrecognized).reduce((sum, n) => sum + n, 0);
  const sites = Object.entries(result.unrecognized)
    .map(([site, n]) => `${site}: ${n}`)
    .join(", ");
  const state =
    result.status === "complete"
      ? `Imported lead emails from ${result.since} to today.`
      : result.status === "partial"
        ? `Imported lead emails from ${result.since} up to ${result.next} (not included); run again to continue.`
        : `Stopped with an error before ${result.next}; run again to continue. ${result.message}`;
  return [
    `### Past lead email import`,
    state,
    "",
    `| Read | Imported | Skipped as duplicates | Not recognized |`,
    `| ---: | ---: | ---: | ---: |`,
    `| ${result.read} | ${result.imported} | ${result.duplicates} | ${unrecognized}${sites ? ` (${sites})` : ""} |`,
  ].join("\n");
}
