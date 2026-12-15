// @vitest-environment node
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readCollectorConfig } from "../../collector/src/config.ts";
import {
  fileCursorStore,
  importSummary,
  runEmailImport,
  type CursorStore,
  type ImportCursor,
} from "../../collector/src/email/import.ts";
import type { NotificationEmail } from "../../collector/src/email/parse.ts";
import { runEmailCollector } from "../../collector/src/email/run.ts";
import type { Ingest } from "../../collector/src/ingest.ts";
import type { CollectedLead } from "../../shared/collector.ts";

// The one-time import of past lead emails. Invented emails only (ADR-27).
const fixture = (name: string) =>
  readFileSync(new URL(`../../collector/fixtures/email/${name}`, import.meta.url), "utf8");

// A Perfect Venue request received on `day`, for an event on `eventDate`.
const request = (id: string, day: string, eventDate: string): NotificationEmail => ({
  id,
  threadId: `t-${id}`,
  from: `"Perfect Venue" <events-by-example-caterer-${id.padStart(10, "0")}@reply.perfectvenue.com>`,
  subject: "New Booking Request from Robin Example",
  receivedAt: `${day}T15:00:00.000Z`,
  text: fixture("perfect-venue-booking.txt").replace("Saturday, June 12, 2027", eventDate),
});

// A mailbox that answers Gmail's after:/before: searches over the given emails.
function fakeMailbox(emails: NotificationEmail[], fail?: { afterSearches: number }) {
  const searches: string[] = [];
  return {
    searches,
    search: async (query: string, limit: number) => {
      if (fail && searches.length >= fail.afterSearches) throw new Error("Gmail answered 500.");
      searches.push(query);
      const [, after, before] = query.match(/after:(\S+) before:(\S+)/)!;
      const from = after.replaceAll("/", "-");
      const to = before.replaceAll("/", "-");
      return emails
        .filter((email) => email.receivedAt.slice(0, 10) >= from && email.receivedAt.slice(0, 10) < to)
        // Gmail answers newest first.
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
        .map((email) => email.id)
        .slice(0, limit);
    },
    read: async (id: string) => emails.find((email) => email.id === id)!,
  };
}

// The Worker's ingestion endpoint: a record id it already has is a duplicate.
function fakeWorker() {
  const stored = new Map<string, CollectedLead>();
  const posted: CollectedLead[] = [];
  const ingest: Ingest = {
    postLeads: async (leads) => {
      let duplicates = 0;
      for (const lead of leads) {
        posted.push(lead);
        if (stored.has(lead.sourceRecordId)) duplicates += 1;
        else stored.set(lead.sourceRecordId, lead);
      }
      return { duplicates };
    },
    postRun: async () => undefined,
  };
  return { ingest, stored, posted };
}

const memoryCursor = (): CursorStore & { value: ImportCursor | null } => {
  const store = {
    value: null as ImportCursor | null,
    load: async () => store.value,
    save: async (cursor: ImportCursor) => {
      store.value = cursor;
    },
  };
  return store;
};

const now = () => new Date("2026-12-07T12:00:00Z");
const emails = [
  request("1", "2025-01-10", "March 1, 2025"),
  request("2", "2025-01-03", "April 5, 2025"),
  request("3", "2026-11-20", "June 12, 2027"),
  request("4", "2026-12-07", "July 4, 2027"),
];

describe("past lead email import", () => {
  it("imports from the start date, oldest first, marked as past imports", async () => {
    const mailbox = fakeMailbox(emails);
    const worker = fakeWorker();
    const cursor = memoryCursor();
    const result = await runEmailImport({ mailbox, ingest: worker.ingest, cursor, since: "2024-12-07", now, log: () => undefined });
    expect(result).toMatchObject({ status: "complete", read: 4, imported: 4, duplicates: 0, next: "2026-12-08" });
    expect(worker.posted.map((lead) => lead.receivedAt)).toEqual([
      "2025-01-03T15:00:00.000Z",
      "2025-01-10T15:00:00.000Z",
      "2026-11-20T15:00:00.000Z",
      "2026-12-07T15:00:00.000Z",
    ]);
    expect(worker.posted.every((lead) => lead.pastImport === true)).toBe(true);
    // Back-to-back windows: each starts where the last ended, through today.
    expect(mailbox.searches[0]).toContain("after:2024/12/07 before:2024/12/21");
    expect(mailbox.searches.at(-1)).toContain("before:2026/12/08");
    expect(cursor.value).toEqual({ since: "2024-12-07", next: "2026-12-08" });
  });

  it("imports nothing new when run again and reports the duplicates", async () => {
    const worker = fakeWorker();
    await runEmailImport({ mailbox: fakeMailbox(emails), ingest: worker.ingest, cursor: memoryCursor(), since: "2024-12-07", now, log: () => undefined });
    const again = await runEmailImport({ mailbox: fakeMailbox(emails), ingest: worker.ingest, cursor: memoryCursor(), since: "2024-12-07", now, log: () => undefined });
    expect(again).toMatchObject({ imported: 0, duplicates: 4, read: 4 });
    expect(worker.stored.size).toBe(4);
    expect(importSummary(again)).toContain("| 4 | 0 | 4 | 0 |");
  });

  it("uses the scheduled run's record id, so an email it already posted is a duplicate", async () => {
    const worker = fakeWorker();
    const recent = [emails[3]];
    await runEmailCollector({ mailbox: { search: async () => ["4"], read: async () => recent[0] }, ingest: worker.ingest, log: () => undefined });
    const result = await runEmailImport({ mailbox: fakeMailbox(recent), ingest: worker.ingest, cursor: memoryCursor(), since: "2026-12-01", now, log: () => undefined });
    expect(result).toMatchObject({ imported: 0, duplicates: 1 });
  });

  it("continues a stopped run where it left off, without duplicates", async () => {
    const worker = fakeWorker();
    const cursor = memoryCursor();
    const stopped = await runEmailImport({
      mailbox: fakeMailbox(emails, { afterSearches: 3 }),
      ingest: worker.ingest,
      cursor,
      since: "2024-12-07",
      now,
      log: () => undefined,
    });
    expect(stopped).toMatchObject({ status: "error", imported: 2, next: "2025-01-18" });
    expect(cursor.value).toEqual({ since: "2024-12-07", next: "2025-01-18" });

    const mailbox = fakeMailbox(emails);
    const resumed = await runEmailImport({ mailbox, ingest: worker.ingest, cursor, since: "2024-12-07", now, log: () => undefined });
    expect(resumed).toMatchObject({ status: "complete", imported: 2, duplicates: 0 });
    expect(mailbox.searches[0]).toContain("after:2025/01/18");
    expect(worker.stored.size).toBe(4);
    expect(worker.posted).toHaveLength(4);
  });

  it("stops at the time limit and says to run again", async () => {
    let clock = Date.parse("2026-12-07T12:00:00Z");
    const result = await runEmailImport({
      mailbox: fakeMailbox(emails),
      ingest: fakeWorker().ingest,
      cursor: memoryCursor(),
      since: "2024-12-07",
      budgetMs: 60_000,
      now: () => new Date((clock += 20_000)),
      log: () => undefined,
    });
    expect(result.status).toBe("partial");
    expect(importSummary(result)).toContain("run again to continue");
  });

  it("starts over when asked for a different start date, and splits a window that is too full", async () => {
    const cursor = memoryCursor();
    cursor.value = { since: "2025-06-01", next: "2026-01-01" };
    const mailbox = fakeMailbox(emails);
    const result = await runEmailImport({ mailbox, ingest: fakeWorker().ingest, cursor, since: "2024-12-07", windowLimit: 1, now, log: () => undefined });
    expect(mailbox.searches[0]).toContain("after:2024/12/07");
    expect(result).toMatchObject({ status: "complete", imported: 4 });
  });

  it("saves its place in a file the workflow caches", async () => {
    const store = fileCursorStore(join(mkdtempSync(join(tmpdir(), "import-")), "state"));
    expect(await store.load()).toBeNull();
    await store.save({ since: "2024-12-07", next: "2025-02-01" });
    expect(await store.load()).toEqual({ since: "2024-12-07", next: "2025-02-01" });
  });
});

describe("import configuration", () => {
  const gmail = {
    INGEST_TOKEN_LEADS: "x",
    COLLECTOR_GMAIL_CLIENT_ID: "id",
    COLLECTOR_GMAIL_CLIENT_SECRET: "secret",
    COLLECTOR_GMAIL_REFRESH_TOKEN: "token",
  };

  it("defaults to two years back and leaves the scheduled run alone", () => {
    const at = new Date("2026-12-07T12:00:00Z");
    expect(readCollectorConfig(gmail, [], at).email).toMatchObject({ importSince: null, lookbackDays: 3 });
    expect(readCollectorConfig({ ...gmail, COLLECTOR_GMAIL_IMPORT: "on" }, [], at).email?.importSince).toBe("2024-12-07");
    expect(
      readCollectorConfig({ ...gmail, COLLECTOR_GMAIL_IMPORT: "on", COLLECTOR_GMAIL_IMPORT_SINCE: "2025-03-01" }, [], at).email
        ?.importSince,
    ).toBe("2025-03-01");
    expect(() =>
      readCollectorConfig({ ...gmail, COLLECTOR_GMAIL_IMPORT: "on", COLLECTOR_GMAIL_IMPORT_SINCE: "2027-01-01" }, [], at),
    ).toThrow(/COLLECTOR_GMAIL_IMPORT_SINCE/);
    // The normal run's look-back keeps its 1–365 range.
    expect(() => readCollectorConfig({ ...gmail, COLLECTOR_GMAIL_LOOKBACK_DAYS: "730" }, [], at)).toThrow(/1 to 365/);
  });
});
