import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clientContacts, clients, eventStatusHistory, events, importKeys } from "../../../worker/db/schema";
import { selectLeads } from "../../../worker/records/leads/lead-columns";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import { eventImportFields } from "../../../shared/import-events";
import {
  autoMap,
  headingIndex,
  mapRows,
  type ImportBatchResult,
  type ImportLog,
  type ImportRow,
  type ImportRowPlan,
} from "../../../shared/imports";
import { utcToBusinessTime } from "../../../shared/time";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import { parseCsv } from "../../../src/services/import-files";
import { eventsCsv } from "../../fixtures/events-sheet";

// The Events importer through the import framework, against the CI
// Postgres service, on a synthetic sheet (ADR-27): a lead at the row's
// status plus its event; a matching client is linked, and only a
// Finished row creates one.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const signedInAs = (actor: Actor) => {
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      {
        method,
        ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      },
      env,
    );
    const json = await response.json();
    expect(response.status, JSON.stringify(json)).toBe(status);
    return json as T;
  };
};
const admin = signedInAs({ userId: "c3000000-0000-4000-8000-000000000001", role: "admin" });

const sheetRows = (csv = eventsCsv): ImportRow[] => {
  const sheet = parseCsv(csv);
  return mapRows(sheet, autoMap(sheet[headingIndex(sheet)], eventImportFields)).map(({ rowNumber, values }) => ({ rowNumber, values }));
};
const goodRows = () => sheetRows().filter((row) => row.rowNumber !== 7);
const dryRun = (rows: ImportRow[]) => admin<ImportRowPlan[]>("POST", "/api/imports/dry-run", { module: "events", rows });
async function runImport(rows: ImportRow[], fileName = "Events - Sheet1.csv") {
  const log = await admin<ImportLog>("POST", "/api/imports", { module: "events", fileName, rowCount: rows.length }, 201);
  const results = (await admin<ImportBatchResult>("POST", `/api/imports/${log.id}/rows`, { rows })).results;
  return { log: await admin<ImportLog>("POST", `/api/imports/${log.id}/complete`), results };
}
const eventNamed = async (title: string) => {
  const [event] = await db.select().from(events).where(eq(events.title, title));
  expect(event, title).toBeDefined();
  return event;
};
// A lead and its event are one Events record: the lead is that
// record under the lead's field names.
const leadOf = async (title: string) => {
  const event = await eventNamed(title);
  const [lead] = await selectLeads(db).where(eq(events.id, event.id));
  return { event, lead };
};
const snapshot = async () => ({
  events: await db.select().from(events),
  clients: await db.select().from(clients),
  history: await db.select().from(eventStatusHistory),
});

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, client_contacts, client_salespeople, clients, import_keys, import_logs, ingest_receipts, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("Events importer", () => {
  it("a dry run reports every row as created or flagged, without writing", async () => {
    const rows = sheetRows();
    const plans = await dryRun(rows);
    expect(plans.map((plan) => [plan.rowNumber, plan.action])).toEqual([
      [2, "create"], [3, "create"], [4, "create"], [5, "create"], [6, "create"], [7, "error"], [8, "create"], [9, "create"],
    ]);
    expect(plans.find((plan) => plan.rowNumber === 3)?.summary).toBe(
      "Sample Gala · May 22, 2027, 6:00 PM · Closing · Sample Org · 1200 guests · event",
    );
    expect(plans.find((plan) => plan.rowNumber === 4)?.notes).toEqual(["No start time; set to 12:00 PM."]);
    expect(await db.select().from(events)).toEqual([]);
  });

  it("a row repeated in the file merges into the first, and a same-day event of that name is a possible duplicate", async () => {
    const rows = goodRows();
    await runImport(rows.filter((row) => row.rowNumber === 2));
    const again = [...rows, { ...rows[1], rowNumber: 10 }];
    const plans = await dryRun(again);
    expect(plans.find((plan) => plan.rowNumber === 2)?.action).toBe("skip");
    expect(plans.filter((plan) => plan.externalKey === plans[1].externalKey).map((plan) => plan.rowNumber)).toEqual([3, 10]);
    const renamed = { ...rows[0], values: { ...rows[0].values, contact: "Sample Someone Else" } };
    expect((await dryRun([renamed]))[0].duplicates.map((match) => match.label)).toEqual(["Sample Spring Social on Apr 10, 2027"]);
  });

  it("creates one record per row at the row's status, with the lead's source and channel; only Finished creates a client", async () => {
    const { log } = await runImport(sheetRows());
    expect(log).toMatchObject({ created: 7, updated: 0, skipped: 0, failed: 1 });

    const social = await leadOf("Sample Spring Social");
    expect(social.lead).toMatchObject({
      channel: "import",
      source: "Events import",
      status: "pitching",
      name: "Sample Person One",
      email: "one@example.com",
      eventDate: "2027-04-10",
      guestCount: 80,
      clientId: null,
    });
    expect(social.event).toMatchObject({ status: "pitching", guestCount: 80, address: "Sample Hall", eventType: "Social", clientId: null });
    // The sheet's notes land in the event's Notes as paragraphs.
    expect(social.event.eventNotes).toEqual(paragraphsDoc("Wants a taco bar"));
    expect(utcToBusinessTime(social.event.startsAt)).toEqual({ date: "2027-04-10", time: "18:30" });

    const gala = await leadOf("Sample Gala");
    expect(gala.lead).toMatchObject({ status: "closing", channel: "import", source: "Events import", clientId: null });
    expect(gala.lead.id).toBe(gala.event.id);

    const wedding = await leadOf("Sample Wedding");
    expect(wedding.lead).toMatchObject({ status: "closed", clientId: null });
    expect(utcToBusinessTime(wedding.event.startsAt).time).toBe("12:00");
    // A sheet's "Preparation" imports as Closed.
    expect((await leadOf("Sample Retreat")).lead).toMatchObject({ status: "closed", clientId: null });

    const reunion = await leadOf("Sample Reunion");
    expect(reunion.lead.status).toBe("finished");
    const [org] = await db.select().from(clients).where(eq(clients.id, reunion.event.clientId!));
    expect(org).toMatchObject({ name: "Sample Org Two", kind: "organization" });
    expect(await db.select({ name: clientContacts.name, email: clientContacts.email, role: clientContacts.role }).from(clientContacts).where(eq(clientContacts.clientId, org.id)))
      .toEqual([{ name: "Sample Person Seven", email: "seven@example.com", role: "primary_poc" }]);

    const picnic = await leadOf("Sample Picnic");
    expect(picnic.lead).toMatchObject({ status: "lost", lostReason: "Imported as Lost.", clientId: null });
    expect((await leadOf("Sample Lunch")).lead.status).toBe("inquiry");
    expect(await db.select().from(clients)).toHaveLength(1);
    expect(await db.select().from(importKeys)).toHaveLength(7);
  });

  it("links a row to the client its contact matches, at any status", async () => {
    const [existing] = await db.insert(clients).values({ name: "Known Org", kind: "organization" }).returning({ id: clients.id });
    await db.insert(clientContacts).values({ clientId: existing.id, name: "Sample Person Two", role: "primary_poc", email: "TWO@example.com", phoneDigits: "" });
    await runImport(goodRows());
    expect((await leadOf("Sample Gala")).event.clientId).toBe(existing.id);
    expect(await db.select().from(clients)).toHaveLength(2);
  });

  it("re-running the import changes nothing", async () => {
    const rows = sheetRows();
    await runImport(rows);
    const before = await snapshot();
    expect((await dryRun(rows)).map((plan) => plan.action)).toEqual(["skip", "skip", "skip", "skip", "skip", "error", "skip", "skip"]);
    const { log } = await runImport(rows);
    expect(log).toMatchObject({ created: 0, updated: 0, skipped: 7, failed: 1 });
    expect(await snapshot()).toEqual(before);
  });

  it("updates the same record when a row changes, and adds the client once it reaches Finished", async () => {
    const rows = goodRows();
    await runImport(rows);
    const { lead, event } = await leadOf("Sample Spring Social");
    const changed = rows.map((row) =>
      row.rowNumber === 2 ? { ...row, values: { ...row.values, status: "Finished", guests: "95", start_time: "7pm" } } : row,
    );
    const { log } = await runImport(changed);
    expect(log).toMatchObject({ created: 0, updated: 1, skipped: 6 });
    const after = await leadOf("Sample Spring Social");
    expect(after.lead.id).toBe(lead.id);
    expect(after.event.id).toBe(event.id);
    expect(after.lead).toMatchObject({ status: "finished", guestCount: 95 });
    expect(after.event).toMatchObject({ status: "finished", guestCount: 95 });
    expect(utcToBusinessTime(after.event.startsAt).time).toBe("19:00");
    expect(after.event.clientId).not.toBeNull();
    expect(await db.select().from(clients)).toHaveLength(2);
    expect((await dryRun(changed)).every((plan) => plan.action === "skip")).toBe(true);
  });
});
