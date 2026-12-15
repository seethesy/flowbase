import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Lead } from "../../../shared/leads";

// Upgrading moves every existing lead onto the Events table. A
// converted lead merges into its event; any other lead becomes a record of its
// own under the same id. None is lost or duplicated, old lead ids still open,
// duplicates and the conversation log follow, and the leads table is kept
// read-only. Synthetic data only.
const ids = {
  client: "37500000-0000-4000-8000-000000000001",
  event: "37500000-0000-4000-8000-000000000002",
  converted: "37500000-0000-4000-8000-000000000003",
  open: "37500000-0000-4000-8000-000000000004",
  undated: "37500000-0000-4000-8000-000000000005",
  lost: "37500000-0000-4000-8000-000000000006",
  admin: "37500000-0000-4000-8000-000000000007",
};

it("moves every lead onto the Events table with nothing lost or duplicated", async () => {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must point to disposable CI Postgres.");
  const admin = postgres(url, { max: 1 });
  const database = `leads_upgrade_${crypto.randomUUID().replaceAll("-", "")}`;
  const folder = await mkdtemp(join(tmpdir(), "flowbase-leads-"));
  let client: ReturnType<typeof postgres> | undefined;
  let created = false;
  try {
    await admin.unsafe(`CREATE DATABASE "${database}"`);
    created = true;
    const upgradeUrl = new URL(url);
    upgradeUrl.pathname = `/${database}`;
    client = postgres(upgradeUrl.toString(), { max: 1, onnotice: () => undefined });
    const db = drizzle(client, { schema });
    const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
    const move = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith("_flow_375_leads_are_events"));
    expect(move).toBeGreaterThan(0);
    const before = journal.entries.slice(0, move);
    await mkdir(join(folder, "meta"));
    await writeFile(join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: before }));
    for (const entry of before) await copyFile(`drizzle/${entry.tag}.sql`, join(folder, `${entry.tag}.sql`));
    await migrate(db, { migrationsFolder: folder });

    // Before: a client and its event, the lead converted into them, an open
    // lead with a date, one without, a lost one, a duplicate pair and a call
    // logged on the open lead.
    await client`insert into users (id, email, name, role, mobile, status)
      values (${ids.admin}, 'admin@upgrade.example', 'Admin', 'admin', '2025550100', 'active')`;
    await client`insert into clients (id, name, kind) values (${ids.client}, 'Synthetic Org', 'organization')`;
    await client`insert into events (id, title, starts_at, client_id, status, created_at)
      values (${ids.event}, 'Synthetic Gala', '2027-05-22T22:00:00Z', ${ids.client}, 'closed', '2026-10-05T12:00:00Z')`;
    await client`insert into leads (id, received_at, channel, source, source_lead_id, name, email, phone, phone_digits,
        event_date, guest_count, event_type, status, converted_client_id, converted_event_id)
      values
        (${ids.converted}, '2026-10-01T14:00:00Z', 'webhook', 'Bark', 'bark-1', 'Synthetic Converted', 'one@example.test',
          '202-555-0101', '2025550101', '2027-05-22', 120, 'Gala', 'closed', ${ids.client}, ${ids.event}),
        (${ids.open}, '2026-10-02T14:00:00Z', 'manual', 'Referral', '', 'Synthetic Open', 'two@example.test',
          '', '', '2027-03-05', 40, 'Wedding', 'pitching', null, null),
        (${ids.undated}, '2026-10-03T14:00:00Z', 'collector', 'Thumbtack', 'tt-1', 'Synthetic Undated', 'two@example.test',
          '', '', null, null, '', 'inquiry', null, null)`;
    await client`insert into leads (id, received_at, channel, source, name, status, lost_reason)
      values (${ids.lost}, '2026-10-04T14:00:00Z', 'manual', 'Phone', 'Synthetic Lost', 'lost', 'Booked elsewhere')`;
    await client`insert into lead_duplicates (lead_id, matched_lead_id, reason) values (${ids.undated}, ${ids.open}, 'email')`;
    await client`insert into communications (lead_id, kind, occurred_at, summary)
      values (${ids.open}, 'call', '2026-10-06T15:00:00Z', 'Wants a tasting.')`;

    await migrate(db, { migrationsFolder: "drizzle" });

    // One record per lead, the converted one being its event.
    const rows = await client<{
      id: string; title: string; status: string; lead_id: string | null; contact_name: string; source: string;
      date_tbd: boolean; guest_count: number | null; lost_reason: string; client_id: string | null; ny_date: string;
    }[]>`select id, title, status, lead_id, contact_name, source, date_tbd, guest_count, lost_reason, client_id,
      to_char(starts_at at time zone 'America/New_York', 'YYYY-MM-DD') as ny_date from events order by id`;
    expect(rows.map((row) => row.id)).toEqual([ids.event, ids.open, ids.undated, ids.lost]);
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId[ids.event]).toMatchObject({
      title: "Synthetic Gala", status: "closed", lead_id: ids.converted, contact_name: "Synthetic Converted",
      source: "Bark", client_id: ids.client, date_tbd: false, ny_date: "2027-05-22",
    });
    expect(byId[ids.open]).toMatchObject({
      title: "Synthetic Open", status: "pitching", lead_id: ids.open, contact_name: "Synthetic Open",
      source: "Referral", date_tbd: false, guest_count: 40, ny_date: "2027-03-05", client_id: null,
    });
    expect(byId[ids.undated]).toMatchObject({ status: "inquiry", date_tbd: true, ny_date: "2026-10-03" });
    expect(byId[ids.lost]).toMatchObject({ status: "lost", lost_reason: "Booked elsewhere" });
    // Every new record starts its status history.
    const history = await client<{ event_id: string }[]>`select event_id from event_status_history`;
    for (const id of [ids.open, ids.undated, ids.lost]) expect(history.map((row) => row.event_id)).toContain(id);

    // Duplicates and the conversation log follow the records.
    expect(await client`select lead_id, matched_lead_id, reason from lead_duplicates`).toEqual([
      { lead_id: ids.undated, matched_lead_id: ids.open, reason: "email" },
    ]);
    expect(await client`select lead_id, event_id, summary from communications`).toEqual([
      { lead_id: null, event_id: ids.open, summary: "Wants a tasting." },
    ]);

    // The leads table is kept, read-only.
    expect(await client`select count(*)::int as n from leads`).toEqual([{ n: 4 }]);
    await expect(client`update leads set name = 'x'`).rejects.toThrow(/retired/);
    await expect(client`insert into leads (channel, source) values ('manual', 'x')`).rejects.toThrow(/retired/);

    // The lead API answers with the same shapes, and an old lead id opens its record.
    const withDb: RunWithDb = (_env, run) => run(db);
    const app = createApp({ withDb, resolveActor: async () => ({ userId: ids.admin, role: "admin" }) });
    const get = async (path: string) => {
      const response = await app.request(path, {}, { ASSETS: { fetch } });
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await get(`/api/leads/${ids.converted}`)).toMatchObject({
      id: ids.event, name: "Synthetic Converted", status: "closed", eventDate: "2027-05-22", convertedClientId: ids.client,
    });
    expect(await get(`/api/leads/${ids.undated}`)).toMatchObject({ id: ids.undated, eventDate: null, needsReview: true });
    const listed = (await get("/api/leads")) as Lead[];
    expect(listed.map((lead) => lead.id).sort()).toEqual([ids.event, ids.open, ids.undated, ids.lost].sort());
  } finally {
    await client?.end();
    if (created) await admin.unsafe(`DROP DATABASE "${database}"`);
    await admin.end();
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);
