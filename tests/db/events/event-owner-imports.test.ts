import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { asc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { events, importKeys, jobs, users, leads } from "../../../worker/db/schema";
import { leadOfEvent } from "../lead-of-event";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor } from "../../../shared/access";
import { eventOwnerImportFields, ownerChoiceKey } from "../../../shared/import-event-owners";
import {
  autoMap,
  headingIndex,
  mapRows,
  type ImportBatchResult,
  type ImportLog,
  type ImportRow,
  type ImportRowPlan,
} from "../../../shared/imports";
import { businessTimeToUtc } from "../../../shared/time";
import { parseCsv } from "../../../src/services/import-files";
import { eventOwnersCsv } from "../../fixtures/event-owners-export";

// The Event owners importer through the import framework, against the
// CI Postgres service, on a synthetic export (ADR-27). It sets only the Owner of
// existing events matched by title and date; Marketing users can own events.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const ids = {
  engineer: "d6860000-0000-4000-8000-000000000001",
  wrenna: "d6860000-0000-4000-8000-000000000002",
  orsolya: "d6860000-0000-4000-8000-000000000003",
  pell: "d6860000-0000-4000-8000-000000000004",
  tamsinA: "d6860000-0000-4000-8000-000000000005",
  tamsinB: "d6860000-0000-4000-8000-000000000006",
  gone: "d6860000-0000-4000-8000-000000000007",
};
const people: [keyof typeof ids, string, string, "active" | "deactivated"][] = [
  ["engineer", "Engineer Sample", "software_engineer", "active"],
  ["wrenna", "Wrenna Testowner", "salesperson", "active"],
  ["orsolya", "Orsolya Example", "marketing", "active"],
  ["pell", "Pell Sample", "sales_manager", "active"],
  ["tamsinA", "Tamsin One", "salesperson", "active"],
  ["tamsinB", "Tamsin Two", "sales_manager", "active"],
  // A deactivated user doesn't make a name ambiguous.
  ["gone", "Pell Former", "salesperson", "deactivated"],
];

const signedInAs = (actor: Actor) => {
  const app = createApp({ withDb, resolveActor: async () => actor });
  return async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await app.request(
      path,
      { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) },
      env,
    );
    const json = await response.json();
    expect(response.status, JSON.stringify(json)).toBe(status);
    return json as T;
  };
};
// Who runs imports.
const engineer = signedInAs({ userId: ids.engineer, role: "software_engineer" });

const sheetRows = (): ImportRow[] => {
  const sheet = parseCsv(eventOwnersCsv);
  return mapRows(sheet, autoMap(sheet[headingIndex(sheet)], eventOwnerImportFields)).map(({ rowNumber, values }) => ({ rowNumber, values }));
};
const dryRun = (rows: ImportRow[]) => engineer<ImportRowPlan[]>("POST", "/api/imports/dry-run", { module: "event-owners", rows });
async function runImport(rows: ImportRow[]) {
  const log = await engineer<ImportLog>("POST", "/api/imports", { module: "event-owners", fileName: "events-export.csv", rowCount: rows.length }, 201);
  const results = (await engineer<ImportBatchResult>("POST", `/api/imports/${log.id}/rows`, { rows })).results;
  return { log: await engineer<ImportLog>("POST", `/api/imports/${log.id}/complete`), results };
}
// The Decision for row 2, as the review sends it.
const decide = (rows: ImportRow[], userId: string) =>
  rows.map((row) => row.rowNumber === 2
    ? { ...row, values: { ...row.values, [`choice:${ownerChoiceKey({ title: "Sample Movie Night", date: "2026-12-05" })}`]: userId } }
    : row);

let event: Record<string, string>;
async function addEvent(title: string, date: string, time: string, values: Partial<typeof events.$inferInsert> = {}) {
  const [row] = await db.insert(events).values({
    title, startsAt: businessTimeToUtc(date, time), status: "preparation", contactName: "Sample Contact", guestCount: 40, ...values,
  }).returning({ id: events.id });
  return row.id;
}
const allEvents = () => db.select().from(events).orderBy(asc(events.id));
const ownerOf = async (id: string) =>
  (await db.select({ owner: events.assignedSalespersonId }).from(events).where(eq(events.id, id)))[0].owner;

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  await db.insert(users).values(people.map(([key, name, role, status], i) => ({
    id: ids[key], email: `${key}@owners.example`, name, role, mobile: `20255586${String(i).padStart(2, "0")}`, status,
  }))).onConflictDoNothing();
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, client_contacts, client_salespeople, clients, import_keys, import_logs, ingest_receipts, jobs`,
  );
  event = {
    movieDec5: await addEvent("Sample Movie Night", "2026-12-05", "19:00"),
    movieDec12: await addEvent("Sample Movie Night", "2026-12-12", "19:00"),
    // A signed event (Closed; there is no Preparation) with an owner already (overwrite).
    gala: await addEvent("Sample Gala Dinner", "2027-01-09", "18:30", { status: "preparation", assignedSalespersonId: ids.wrenna }),
    brunch: await addEvent("Sample Brunch", "2027-02-02", "11:00", { assignedSalespersonId: ids.wrenna }),
    brunchTwo: await addEvent("Sample Brunch Two", "2027-03-04", "17:00"),
    lunch: await addEvent("Sample Lunch", "2027-03-05", "12:00", { status: "pending" }),
    // Same title on the day after row 6's date: no match.
    missing: await addEvent("Sample Missing Party", "2027-02-04", "11:00"),
  };
});
afterAll(async () => {
  await client.end();
});

describe("Event owners importer", () => {
  it("the dry run lists each row as update, skip or error with current and new owner, and writes nothing", async () => {
    const before = await allEvents();
    const plans = await dryRun(sheetRows());
    expect(plans.map((plan) => [plan.rowNumber, plan.action])).toEqual([
      [2, "update"], [3, "update"], [4, "update"], [5, "skip"], [6, "error"], [7, "error"], [8, "error"],
    ]);
    const byRow = new Map(plans.map((plan) => [plan.rowNumber, plan]));
    expect(byRow.get(3)?.summary).toBe("Sample Movie Night · Dec 12, 2026 · Owner: no owner → Orsolya Example");
    expect(byRow.get(4)?.summary).toBe("Sample Gala Dinner · Jan 9, 2027 · Owner: Wrenna Testowner → Pell Sample");
    expect(byRow.get(2)?.choices).toEqual([{
      key: ownerChoiceKey({ title: "Sample Movie Night", date: "2026-12-05" }),
      label: "Owner of Sample Movie Night on Dec 5, 2026 (\"Wrenna, Orsolya\")",
      options: [{ value: ids.wrenna, label: "Wrenna Testowner" }, { value: ids.orsolya, label: "Orsolya Example" }],
      value: null,
    }]);
    expect(byRow.get(6)?.errors).toEqual(["No event named \"Sample Missing Party\" on Feb 3, 2027."]);
    expect(byRow.get(7)?.errors).toEqual(["No user named \"Nobodyhere\" can own events."]);
    expect(byRow.get(8)?.errors).toEqual(["More than one user is named \"Tamsin\": Tamsin One, Tamsin Two."]);
    expect(await allEvents()).toEqual(before);
  });

  it("Import sets only the owner, overwrites, creates nothing, and a re-run changes nothing", async () => {
    const before = await allEvents();
    const rows = decide(sheetRows(), ids.orsolya);
    const { log, results } = await runImport(rows);
    expect(log).toMatchObject({ created: 0, updated: 3, skipped: 1, failed: 3 });
    expect(results.find((result) => result.rowNumber === 7)?.error).toBe("No user named \"Nobodyhere\" can own events.");
    expect(await ownerOf(event.movieDec5)).toBe(ids.orsolya);
    expect(await ownerOf(event.movieDec12)).toBe(ids.orsolya);
    expect(await ownerOf(event.gala)).toBe(ids.pell);
    expect(await ownerOf(event.brunch)).toBe(ids.wrenna);
    expect(await ownerOf(event.lunch)).toBeNull();

    // Nothing but the owner (and who/when updated) changed, and no event was made.
    const after = await allEvents();
    const changeable = new Set(["assignedSalespersonId", "updatedAt", "updatedBy"]);
    const strip = (row: typeof after[number]) => Object.fromEntries(Object.entries(row).filter(([key]) => !changeable.has(key)));
    expect(after.map(strip)).toEqual(before.map(strip));
    expect(await db.select().from(importKeys)).toEqual([]);
    // Each reassignment notifies, as a reassignment does.
    const assigned = await db.select().from(jobs).where(eq(jobs.type, "event:event.updated"));
    expect(assigned.map((job) => (job.payload as { entityId: string }).entityId).sort())
      .toEqual([event.movieDec5, event.movieDec12, event.gala].sort());

    const again = await runImport(rows);
    expect(again.log).toMatchObject({ created: 0, updated: 0, skipped: 4, failed: 3 });
    expect((await dryRun(rows)).filter((plan) => plan.action !== "error").every((plan) => plan.action === "skip")).toBe(true);
  });

  it("writes the owner to the event's lead too, and tells them as an assignment does", async () => {
    const leadId = await leadOfEvent(db, event.gala);
    await runImport(decide(sheetRows(), ids.orsolya));
    expect(await ownerOf(event.gala)).toBe(ids.pell);
    expect((await db.select({ owner: leads.assignedSalespersonId }).from(leads).where(eq(leads.id, leadId)))[0].owner).toBe(ids.pell);
    expect((await db.select({ userId: schema.leadSalespeople.userId }).from(schema.leadSalespeople).where(eq(schema.leadSalespeople.leadId, leadId)))
      .map((row) => row.userId)).toEqual([ids.pell]);
    // The lead's history has the change, and only the event that has a lead notifies.
    const history = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, leadId));
    expect(history.some((row) => row.changes.assignedSalespersonId?.after === ids.pell)).toBe(true);
    const assigned = await db.select().from(jobs).where(eq(jobs.type, "event:lead.assigned"));
    expect(assigned.map((job) => job.payload)).toEqual([
      expect.objectContaining({ entityId: leadId, assignedSalespersonId: ids.pell, previousSalespersonId: ids.wrenna, salespeopleIds: [ids.pell] }),
    ]);
  });

  it("a two-name row with no choice is not imported, and the other choice imports that user", async () => {
    const row = sheetRows().filter((candidate) => candidate.rowNumber === 2);
    const { results } = await runImport(row);
    expect(results[0]).toMatchObject({ outcome: "failed", error: "Choose who owns \"Sample Movie Night\": Wrenna or Orsolya." });
    expect(await ownerOf(event.movieDec5)).toBeNull();
    await runImport(decide(row, ids.wrenna));
    expect(await ownerOf(event.movieDec5)).toBe(ids.wrenna);
  });

  it("Marketing users are lead owners and can be assigned", async () => {
    const owners = await engineer<{ id: string }[]>("GET", "/api/leads/owners");
    expect(owners.map((owner) => owner.id)).toEqual(expect.arrayContaining([ids.orsolya, ids.wrenna, ids.pell]));
    expect(owners.map((owner) => owner.id)).not.toContain(ids.gone);
    const leadId = await leadOfEvent(db, event.lunch);
    await engineer("POST", "/api/leads/assign", { leadIds: [leadId], assignedSalespersonId: ids.orsolya });
    expect((await db.select({ owner: leads.assignedSalespersonId }).from(leads).where(eq(leads.id, leadId)))[0].owner).toBe(ids.orsolya);
  });
});
