import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { clientContacts, clients, eventStatusHistory, events, importKeys } from "../../../worker/db/schema";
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
// Who runs imports.
const engineer = signedInAs({ userId: "c3000000-0000-4000-8000-000000000001", role: "software_engineer" });

const sheetRows = (csv = eventsCsv): ImportRow[] => {
  const sheet = parseCsv(csv);
  return mapRows(sheet, autoMap(sheet[headingIndex(sheet)], eventImportFields)).map(({ rowNumber, values }) => ({ rowNumber, values }));
};
const goodRows = () => sheetRows().filter((row) => row.rowNumber !== 7);
const dryRun = (rows: ImportRow[]) => engineer<ImportRowPlan[]>("POST", "/api/imports/dry-run", { module: "events", rows });
async function runImport(rows: ImportRow[], fileName = "Events - Sheet1.csv") {
  const log = await engineer<ImportLog>("POST", "/api/imports", { module: "events", fileName, rowCount: rows.length }, 201);
  const results = (await engineer<ImportBatchResult>("POST", `/api/imports/${log.id}/rows`, { rows })).results;
  return { log: await engineer<ImportLog>("POST", `/api/imports/${log.id}/complete`), results };
}
const eventNamed = async (title: string) => {
  const [event] = await db.select().from(events).where(eq(events.title, title));
  expect(event, title).toBeDefined();
  return event;
};
// The lead a row made, by its event name, and that lead's event (null before
// Closing).
const leadOf = async (title: string) => {
  const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.eventName, title));
  expect(lead, title).toBeDefined();
  const [event] = await db.select().from(events).where(eq(events.leadId, lead.id));
  return { lead, event: event ?? null };
};
// The note a row's notes text made for its record.
const firstNote = async (kind: "event" | "lead", id: string) => {
  const [note] = await db.select({ title: schema.notesDocs.title, content: schema.notesDocs.content })
    .from(schema.notesDocs).where(eq(schema.notesDocs.source, `${kind}:${id}`));
  return note ?? null;
};
const noLead = async (title: string) =>
  expect(await db.select().from(schema.leads).where(eq(schema.leads.eventName, title))).toEqual([]);
const snapshot = async () => ({
  events: await db.select().from(events),
  leads: await db.select().from(schema.leads),
  clients: await db.select().from(clients),
  history: await db.select().from(eventStatusHistory),
  notes: await db.select().from(schema.notesDocs),
});

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table notes_docs cascade`);
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, client_contacts, client_salespeople, clients, import_keys, import_logs, ingest_receipts, jobs`,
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
      "Sample Gala · May 22, 2027, 6:00 PM · Closing · Sample Org · 1200 guests · lead, event and client (unless one matches)",
    );
    expect(plans.find((plan) => plan.rowNumber === 4)?.notes).toEqual(["No start time; set to 12:00 PM."]);
    expect(await db.select().from(events)).toEqual([]);
    expect(await db.select().from(schema.leads)).toEqual([]);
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

  it("makes a lead per row at a lead status, with its event and client from Closing on, and an event with no lead per row at an event status", async () => {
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
      startTime: "18:30",
      guestCount: 80,
      location: "Sample Hall",
      eventType: "Social",
      clientId: null,
    });
    // Before Closing a lead has no event; the sheet's notes are the lead's.
    expect(social.event).toBeNull();
    expect(await firstNote("lead", social.lead.id)).toEqual({ title: "Lead notes", content: paragraphsDoc("Wants a taco bar") });

    // At Closing the lead has its event, Pending, and the row's client with it.
    const gala = await leadOf("Sample Gala");
    expect(gala.lead).toMatchObject({ status: "closing", channel: "import", source: "Events import", eventId: gala.event!.id });
    expect(gala.event).toMatchObject({ status: "pending", guestCount: 1200, address: "Sample Ballroom", eventType: "Gala", clientId: gala.lead.clientId });
    const [galaClient] = await db.select().from(clients).where(eq(clients.id, gala.lead.clientId!));
    expect(galaClient).toMatchObject({ name: "Sample Org", kind: "organization" });

    const wedding = await leadOf("Sample Wedding");
    expect(wedding.lead.status).toBe("closed");
    expect(wedding.event).toMatchObject({ status: "preparation", clientId: wedding.lead.clientId });
    expect(wedding.lead.clientId).not.toBeNull();
    expect(utcToBusinessTime(wedding.event!.startsAt).time).toBe("12:00");

    // An event status makes an event with no lead: Confirmed with no client, Finished with the row's.
    await noLead("Sample Retreat");
    expect(await eventNamed("Sample Retreat")).toMatchObject({ status: "preparation", leadId: null, clientId: null, channel: "import" });
    await noLead("Sample Reunion");
    const reunion = await eventNamed("Sample Reunion");
    expect(reunion).toMatchObject({ status: "finished", leadId: null });
    const [org] = await db.select().from(clients).where(eq(clients.id, reunion.clientId!));
    expect(org).toMatchObject({ name: "Sample Org Two", kind: "organization" });
    expect(await db.select({ name: clientContacts.name, email: clientContacts.email, role: clientContacts.role }).from(clientContacts).where(eq(clientContacts.clientId, org.id)))
      .toEqual([{ name: "Sample Person Seven", email: "seven@example.com", role: "primary_poc" }]);

    const picnic = await leadOf("Sample Picnic");
    expect(picnic.lead).toMatchObject({ status: "lost", lostReason: "Imported as Lost.", clientId: null });
    expect(picnic.event).toBeNull();
    expect((await leadOf("Sample Lunch")).lead.status).toBe("inquiry");
    expect(await db.select().from(clients)).toHaveLength(3);
    expect(await db.select().from(importKeys)).toHaveLength(7);
  });

  it("makes the event, with its client and no lead, for a row at Closed that names only its client", async () => {
    const rows = sheetRows([
      eventsCsv.split("\r\n")[0],
      "Sample Banquet,2027-11-06,6:00 PM,Closed,Sample Org Three,,,,90,Sample Hall,Banquet,Sample load-in at 4",
    ].join("\r\n"));
    expect((await dryRun(rows))[0].summary).toMatch(/· Closed · Sample Org Three · 90 guests · event and client \(unless one matches\)$/);
    const { log } = await runImport(rows);
    expect(log).toMatchObject({ created: 1, updated: 0, failed: 0 });
    await noLead("Sample Banquet");
    const banquet = await eventNamed("Sample Banquet");
    expect(banquet).toMatchObject({
      status: "preparation", leadId: null, channel: "import", guestCount: 90, address: "Sample Hall", eventType: "Banquet",
    });
    expect(await firstNote("event", banquet.id)).toEqual({ title: "Event notes", content: paragraphsDoc("Sample load-in at 4") });
    expect(utcToBusinessTime(banquet.startsAt)).toMatchObject({ date: "2027-11-06", time: "18:00" });
    const [made] = await db.select().from(clients).where(eq(clients.id, banquet.clientId!));
    expect(made.name).toBe("Sample Org Three");
    // A row at Closing the same way is Pending; running the file again changes nothing.
    const closing = sheetRows([eventsCsv.split("\r\n")[0], "Sample Brunch,2027-11-07,10:00 AM,Closing,Sample Org Three,,,,40,,,"].join("\r\n"));
    await runImport(closing);
    await noLead("Sample Brunch");
    const brunch = await eventNamed("Sample Brunch");
    expect(brunch).toMatchObject({ status: "pending", leadId: null });
    expect(brunch.clientId).not.toBeNull();
    expect((await dryRun([...rows, ...closing.map((row) => ({ ...row, rowNumber: 3 }))])).map((plan) => plan.action)).toEqual(["skip", "skip"]);
  });

  it("links a row to the client its contact matches, at any status", async () => {
    const [existing] = await db.insert(clients).values({ name: "Known Org", kind: "organization" }).returning({ id: clients.id });
    await db.insert(clientContacts).values({ clientId: existing.id, name: "Sample Person Two", role: "primary_poc", email: "TWO@example.com", phoneDigits: "" });
    await runImport(goodRows());
    const gala = await leadOf("Sample Gala");
    expect(gala.lead.clientId).toBe(existing.id);
    expect(gala.event!.clientId).toBe(existing.id);
    // The matched client, the Closed row's own and the Finished row's own.
    expect(await db.select().from(clients)).toHaveLength(3);
  });

  it("gives a lead with no client, and its event, the client a changed row brings", async () => {
    const rows = goodRows().filter((row) => row.rowNumber === 3);
    await runImport(rows);
    const { event } = await leadOf("Sample Gala");
    // Someone took the client off both, and its record has no contact to match.
    await db.update(events).set({ clientId: null, pocContactId: null });
    await db.update(schema.leads).set({ clientId: null, pocContactId: null });
    await db.delete(clientContacts);
    await runImport(rows.map((row) => ({ ...row, values: { ...row.values, guests: "95" } })));
    const after = await leadOf("Sample Gala");
    expect(after.lead.clientId).not.toBeNull();
    expect(after.event).toMatchObject({ id: event!.id, guestCount: 95, clientId: after.lead.clientId });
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

  it("writes changed notes text to the record's first note, and leaves notes alone when the row has none", async () => {
    const rows = goodRows().filter((row) => row.rowNumber === 2);
    await runImport(rows);
    const { lead } = await leadOf("Sample Spring Social");
    const withNotes = (notes: string) => rows.map((row) => ({ ...row, values: { ...row.values, notes } }));
    expect((await runImport(withNotes("Wants two taco bars"))).log).toMatchObject({ updated: 1 });
    expect(await firstNote("lead", lead.id)).toEqual({ title: "Lead notes", content: paragraphsDoc("Wants two taco bars") });
    await runImport(withNotes(""));
    expect((await firstNote("lead", lead.id))!.content).toEqual(paragraphsDoc("Wants two taco bars"));
  });

  it("updates the same lead when a row changes, and gives it its event and client once the row says Finished", async () => {
    const rows = goodRows();
    await runImport(rows);
    const { lead, event } = await leadOf("Sample Spring Social");
    expect(event).toBeNull();
    const changed = rows.map((row) =>
      row.rowNumber === 2 ? { ...row, values: { ...row.values, status: "Finished", guests: "95", start_time: "7pm" } } : row,
    );
    const { log } = await runImport(changed);
    expect(log).toMatchObject({ created: 0, updated: 1, skipped: 6 });
    const after = await leadOf("Sample Spring Social");
    expect(after.lead.id).toBe(lead.id);
    // A lead whose row says Finished is Closed, with its event Finished.
    expect(after.lead).toMatchObject({ status: "closed", guestCount: 95, startTime: "19:00" });
    expect(after.event).toMatchObject({ status: "finished", guestCount: 95, clientId: after.lead.clientId });
    expect(utcToBusinessTime(after.event!.startsAt).time).toBe("19:00");
    expect(after.lead.clientId).not.toBeNull();
    expect(await db.select().from(clients)).toHaveLength(4);
    expect((await dryRun(changed)).every((plan) => plan.action === "skip")).toBe(true);
  });

  it("reads a key that points at a lead's event as the lead: the row updates the lead and, through it, the event", async () => {
    const rows = goodRows().filter((row) => row.rowNumber === 3);
    await runImport(rows);
    const { lead, event } = await leadOf("Sample Gala");
    await db.update(importKeys).set({ recordId: event!.id }).where(eq(importKeys.recordId, lead.id));
    // Unchanged, the row changes neither.
    expect((await dryRun(rows)).map((plan) => plan.action)).toEqual(["skip"]);
    expect((await runImport(rows)).log).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect((await leadOf("Sample Gala")).event).toEqual(event);

    const changed = rows.map((row) => ({ ...row, values: { ...row.values, status: "Closed", guests: "900", start_time: "7pm", venue: "Sample Terrace" } }));
    const { log } = await runImport(changed);
    expect(log).toMatchObject({ created: 0, updated: 1, skipped: 0, failed: 0 });
    const after = await leadOf("Sample Gala");
    expect(after.lead).toMatchObject({ id: lead.id, status: "closed", guestCount: 900, startTime: "19:00", location: "Sample Terrace" });
    // The same event, moved by its lead, with what the row changed.
    expect(after.event).toMatchObject({ id: event!.id, status: "preparation", guestCount: 900, address: "Sample Terrace" });
    expect(utcToBusinessTime(after.event!.startsAt).time).toBe("19:00");
    expect(await db.select().from(events)).toHaveLength(1);
    const moves = await db.select().from(eventStatusHistory).where(eq(eventStatusHistory.eventId, event!.id));
    expect(moves.find((row) => row.toStatus === "preparation")).toMatchObject({ reason: "Lead moved to Closed", manual: false });
    expect((await dryRun(changed)).map((plan) => plan.action)).toEqual(["skip"]);
  });

  it("brings a lead's canceled event back with what the row changed when the row moves the lead from Lost to Closed", async () => {
    const rows = goodRows().filter((row) => row.rowNumber === 3);
    await runImport(rows);
    const { lead, event } = await leadOf("Sample Gala");
    // Lost: the lead's event is Canceled.
    await runImport(rows.map((row) => ({ ...row, values: { ...row.values, status: "Lost" } })));
    expect((await leadOf("Sample Gala")).event).toMatchObject({ id: event!.id, status: "canceled" });

    const back = rows.map((row) => ({ ...row, values: { ...row.values, status: "Closed", start_time: "7:30 PM", venue: "Sample Terrace", guests: "900" } }));
    const { log } = await runImport(back);
    expect(log).toMatchObject({ created: 0, updated: 1, failed: 0 });
    const after = await leadOf("Sample Gala");
    expect(after.lead).toMatchObject({ id: lead.id, status: "closed", startTime: "19:30", location: "Sample Terrace", guestCount: 900 });
    // The same event, back at Confirmed with the row's start time, venue and guests.
    expect(after.event).toMatchObject({ id: event!.id, status: "preparation", address: "Sample Terrace", guestCount: 900 });
    expect(utcToBusinessTime(after.event!.startsAt)).toMatchObject({ date: "2027-05-22", time: "19:30" });
    expect(await db.select().from(events)).toHaveLength(1);
    expect((await dryRun(back)).map((plan) => plan.action)).toEqual(["skip"]);
  });

  it("reports a Canceled row whose record is a lead, and cancels an event with no lead as its row says", async () => {
    const rows = goodRows().filter((row) => row.rowNumber === 3 || row.rowNumber === 9);
    await runImport(rows);
    const canceled = rows.map((row) => ({ ...row, values: { ...row.values, status: "Canceled" } }));
    const reason = "This row's record is a lead, and a lead's event follows it: to cancel the event, give the row a lead status (Lost, or one before Closing).";
    const plans = await dryRun(canceled);
    expect(plans.map((plan) => [plan.rowNumber, plan.action])).toEqual([[3, "error"], [9, "update"]]);
    expect(plans[0].errors).toEqual([reason]);
    const { log, results } = await runImport(canceled);
    expect(log).toMatchObject({ created: 0, updated: 1, failed: 1 });
    expect(results.find((result) => result.rowNumber === 3)).toMatchObject({ outcome: "failed", error: reason });
    const gala = await leadOf("Sample Gala");
    expect(gala.lead.status).toBe("closing");
    expect(gala.event!.status).toBe("pending");
    expect((await eventNamed("Sample Retreat")).status).toBe("canceled");
  });
});
