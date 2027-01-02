import { roles, employmentTypes } from "../../../shared/access";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { events, leads, venues } from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, EmploymentType, Role } from "../../../shared/access";
import type { Client, ClientInput } from "../../../shared/core-records";
import type { SearchResult } from "../../../shared/search";
import { insertItems } from "../../fixtures/inventory-tables";

// Global search against the CI Postgres service: typo tolerance, ranking,
// and the caller's record scoping and field visibility.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error(
    "DATABASE_URL must point to the disposable CI Postgres service.",
  );
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  sam: "a0000000-0000-4000-8000-000000000003",
  sue: "a0000000-0000-4000-8000-000000000004",
  staff: "a0000000-0000-4000-8000-000000000005",
};
const signedInAs = (
  userId: string,
  role: Role,
  employmentType: EmploymentType = "full_time",
) => {
  const actor: Actor = { userId, role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
  return {
    search: async (q: string) => {
      const response = await app.request(
        `/api/search?q=${encodeURIComponent(q)}`,
        {},
        env,
      );
      expect(response.status).toBe(200);
      return (await response.json()) as SearchResult[];
    },
    createClient: async (input: ClientInput) => {
      const response = await app.request(
        "/api/clients",
        {
          method: "POST",
          body: JSON.stringify(input),
          headers: { "Content-Type": "application/json" },
        },
        env,
      );
      expect(response.status).toBe(201);
      return (await response.json()) as Client;
    },
  };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const sam = signedInAs(people.sam, "salesperson");
const sue = signedInAs(people.sue, "salesperson");
const partTimeSam = signedInAs(people.sam, "salesperson", "part_time");
const staff = signedInAs(people.staff, "staff");

const titles = (results: SearchResult[]) => results.map((r) => r.title);
const ofType = (results: SearchResult[], type: SearchResult["type"]) =>
  titles(results.filter((r) => r.type === type));
const newClient = (
  name: string,
  email: string,
  phone: string,
): ClientInput => ({
  name,
  kind: "person",
  contacts: [{ name, role: "primary_poc", email, phone }],
});

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, recipe_lines, recipes, stock_count_lines, stock_counts, stock_movements, inventory_stock, inventory_cost_history, inventory_bar_details, inventory_consumable_details, inventory_service_details, inventory_rental_details, master_inventory_items, bar_inventory_items, kitchen_ingredients, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
});
afterAll(async () => {
  await client.end();
});

describe("global search", () => {
  it("finds a client whose name is misspelled by one letter", async () => {
    await admin.createClient(
      newClient("Katherine Gonzalez", "kg@example.com", "202-555-0111"),
    );
    await admin.createClient(
      newClient("Unrelated Person", "up@example.com", "202-555-0112"),
    );
    for (const typo of ["Katherine Gonzales", "Gonzlez", "Katharine"])
      expect(ofType(await admin.search(typo), "client")).toEqual([
        "Katherine Gonzalez",
      ]);
  });

  it("ranks an exact match above a fuzzy one", async () => {
    await admin.createClient(
      newClient("Maya Ortiz", "maya@example.com", "202-555-0121"),
    );
    await admin.createClient(
      newClient("Mayo Ortez", "mayo@example.com", "202-555-0122"),
    );
    const results = await admin.search("Maya Ortiz");
    expect(titles(results)[0]).toBe("Maya Ortiz");
    expect(results[0].score).toBeGreaterThan(results[1]?.score ?? 0);
  });

  it("finds leads, events, venues and items by name, email, phone and code", async () => {
    const owner = await admin.createClient(
      newClient("Juniper Hall", "events@juniper.example", "(202) 555-0131"),
    );
    await createLead(db, {
      channel: "webhook",
      source: "Bark",
      sourceLeadId: "bark-1",
      name: "Priya Raman",
      email: "priya@example.com",
      phone: "703-555-0199",
    });
    await db.insert(events).values({
      title: "Raman Anniversary Dinner",
      startsAt: new Date("2026-12-01T23:00:00Z"),
      clientId: owner.id,
    });
    await db.insert(venues).values({ name: "The Glasshouse", address: "Arlington, VA" });
    await insertItems(db, {
        kind: "rental",
        subtype: "tableware",
        name: "Gold Charger Plate",
        code: "CHG-01",
      });

    expect(ofType(await admin.search("Priya Raman"), "lead")).toEqual([
      "Priya Raman",
    ]);
    expect(ofType(await admin.search("priya@example"), "lead")).toEqual([
      "Priya Raman",
    ]);
    expect(ofType(await admin.search("555-0199"), "lead")).toEqual([
      "Priya Raman",
    ]);
    expect(ofType(await admin.search("events@juniper"), "client")).toEqual([
      "Juniper Hall",
    ]);
    expect(ofType(await admin.search("2025550131"), "client")).toEqual([
      "Juniper Hall",
    ]);
    expect(ofType(await admin.search("anniversary"), "event")).toEqual([
      "Raman Anniversary Dinner",
    ]);
    expect(ofType(await admin.search("glashouse"), "venue")).toEqual([
      "The Glasshouse",
    ]);
    expect(ofType(await admin.search("CHG-01"), "item")).toEqual([
      "Gold Charger Plate",
    ]);
    expect(ofType(await admin.search("charger"), "item")).toEqual([
      "Gold Charger Plate",
    ]);
    const [lead] = (await admin.search("Priya Raman")).filter(
      (r) => r.type === "lead",
    );
    // With no event yet, a lead opens its own page.
    expect(lead.path).toBe(`/leads/${lead.id}`);
  });

  it("opens a lead's event once it has one, a Canceled one too, but not a deleted one", async () => {
    const { id: leadId } = await createLead(db, { channel: "webhook", source: "Bark", sourceLeadId: "bark-9", name: "Priya Raman", eventName: "Raman supper" });
    const [event] = await db.insert(events).values({ title: "Raman supper", startsAt: new Date("2026-12-01T23:00:00Z"), leadId, status: "canceled" }).returning();
    await db.update(leads).set({ eventId: event.id }).where(eq(leads.id, leadId));
    const path = async () => (await admin.search("Priya Raman")).find((row) => row.type === "lead")?.path;
    expect(await path()).toBe(`/events/${event.id}`);
    await db.update(events).set({ archivedAt: new Date() }).where(eq(events.id, event.id));
    expect(await path()).toBe(`/leads/${leadId}`);
  });

  it("never shows a salesperson another salesperson's leads or clients", async () => {
    await sam.createClient(
      newClient("Harper Lane", "harper@example.com", "202-555-0141"),
    );
    await sue.createClient(
      newClient("Harper Lang", "lang@example.com", "202-555-0142"),
    );
    const samLead = await createLead(
      db,
      {
        channel: "webhook",
        source: "Bark",
        sourceLeadId: "b-1",
        name: "Harper Wedding",
      },
      { assignedSalespersonId: people.sam },
    );
    await createLead(
      db,
      {
        channel: "webhook",
        source: "Bark",
        sourceLeadId: "b-2",
        name: "Harper Gala",
      },
      { assignedSalespersonId: people.sue },
    );
    await createLead(db, {
      channel: "webhook",
      source: "Bark",
      sourceLeadId: "b-3",
      name: "Harper Unassigned",
    });

    const samResults = await sam.search("Harper");
    expect(ofType(samResults, "client")).toEqual(["Harper Lane"]);
    expect(ofType(samResults, "lead")).toEqual(["Harper Wedding"]);
    expect(samResults.find((r) => r.type === "lead")?.id).toBe(samLead.id);
    expect(ofType(await sue.search("Harper"), "client")).toEqual([
      "Harper Lang",
    ]);
    expect(ofType(await sue.search("Harper"), "lead")).toEqual(["Harper Gala"]);
    expect(ofType(await manager.search("Harper"), "lead").sort()).toEqual([
      "Harper Gala",
      "Harper Unassigned",
      "Harper Wedding",
    ]);
    // Staff have no access to leads or clients at all.
    expect(await staff.search("Harper")).toEqual([]);
  });

  it("matches contact email and phone only for users who may see them", async () => {
    await sam.createClient(
      newClient("Quinn Avery", "quinn@example.com", "202-555-0151"),
    );
    expect(ofType(await sam.search("quinn@example.com"), "client")).toEqual([
      "Quinn Avery",
    ]);
    expect(
      ofType(await partTimeSam.search("quinn@example.com"), "client"),
    ).toEqual([]);
    expect(ofType(await partTimeSam.search("2025550151"), "client")).toEqual(
      [],
    );
    // Part-time Staff don't find clients at all.
    expect(ofType(await partTimeSam.search("Quinn"), "client")).toEqual([]);
  });

  it("shows events only to the salesperson they are assigned to", async () => {
    const owner = await admin.createClient(
      newClient("Event Owner", "eo@example.com", "202-555-0161"),
    );
    await db.insert(events).values([
      {
        title: "Sam's Tasting",
        startsAt: new Date("2026-12-01T23:00:00Z"),
        clientId: owner.id,
        assignedSalespersonId: people.sam,
      },
      {
        title: "Sue's Tasting",
        startsAt: new Date("2026-12-02T23:00:00Z"),
        clientId: owner.id,
        assignedSalespersonId: people.sue,
      },
    ]);
    expect(ofType(await sam.search("tasting"), "event")).toEqual([
      "Sam's Tasting",
    ]);
    expect(ofType(await admin.search("tasting"), "event")).toHaveLength(2);
  });

  it("leaves out archived records and ignores one-letter queries", async () => {
    const archived = await admin.createClient(
      newClient("Archived Client", "ac@example.com", "202-555-0171"),
    );
    await db.execute(
      sql`update clients set archived_at = now() where id = ${archived.id}`,
    );
    expect(await admin.search("Archived Client")).toEqual([]);
    await admin.createClient(newClient("A", "a@example.com", "202-555-0172"));
    expect(await admin.search("A")).toEqual([]);
    expect(await admin.search("%")).toEqual([]);
  });
});

it("uses the field-group policy for search matching across every role and employment type", async () => {
  await sam.createClient(
    newClient("Visible client", "privateclient@secret.example", "2025550187"),
  );
  await createLead(
    db,
    {
      channel: "webhook",
      source: "Bark",
      sourceLeadId: "group-matrix",
      name: "Visible lead",
      email: "reachablelead@inquiry.example",
      phone: "7035550188",
    },
    { assignedSalespersonId: people.sam },
  );
  for (const role of roles)
    for (const employmentType of employmentTypes) {
      const who = signedInAs(people.sam, role, employmentType);
      // signedInAs makes any part-time user Part-time Staff.
      const actual = employmentType === "part_time" ? "part_time_staff" : role;
      const privileged = ["admin", "software_engineer", "technical", "sales_manager"].includes(actual);
      const seesRecords = privileged || actual === "salesperson";
      const seesClientContact = seesRecords;
      for (const query of ["privateclient@secret.example", "2025550187"])
        expect(ofType(await who.search(query), "client")).toEqual(
          seesClientContact ? ["Visible client"] : [],
        );
      for (const query of ["reachablelead@inquiry.example", "7035550188"])
        expect(ofType(await who.search(query), "lead")).toEqual(
          seesRecords ? ["Visible lead"] : [],
        );
    }
});

// Recipes join global search by dish name.
describe("recipes in global search", () => {
  const addRecipe = async (
    name: string,
    values: Partial<typeof schema.recipes.$inferInsert> = {},
  ) => {
    const [row] = await db
      .insert(schema.recipes)
      .values({ name, category: "Mains", ...values })
      .returning();
    return row;
  };

  it("finds a recipe whose name has a typo and links to its page", async () => {
    const recipe = await addRecipe("Tuscan Chicken");
    await addRecipe("Lemon Tart", { category: "Desserts" });
    const results = await staff.search("tuscan chiken");
    const found = results.filter((r) => r.type === "recipe");
    expect(found).toHaveLength(1);
    expect(found[0]).toEqual({
      type: "recipe",
      id: recipe.id,
      title: "Tuscan Chicken",
      subtitle: "Mains",
      path: `/recipes/${recipe.id}`,
      score: expect.any(Number),
    });
    expect(ofType(await admin.search("lemon tart"), "recipe")).toEqual(["Lemon Tart"]);
    expect(
      (await admin.search("lemon tart")).find((r) => r.type === "recipe")?.subtitle,
    ).toBe("Desserts");
  });

  it("leaves out archived and inactive recipes", async () => {
    await addRecipe("Tuscan Chicken", { archivedAt: new Date() });
    await addRecipe("Tuscan Chicken Soup", { active: false });
    expect(ofType(await admin.search("tuscan chicken"), "recipe")).toEqual([]);
    await addRecipe("Tuscan Chicken");
    expect(ofType(await admin.search("tuscan chicken"), "recipe")).toEqual([
      "Tuscan Chicken",
    ]);
  });

  it("shows recipes to every role and employment type that may read them", async () => {
    await addRecipe("Tuscan Chicken");
    for (const role of roles)
      for (const employmentType of employmentTypes)
        expect(
          ofType(await signedInAs(people.staff, role, employmentType).search("tuscan chiken"), "recipe"),
          `${role} ${employmentType}`,
        ).toEqual(["Tuscan Chicken"]);
  });

  it("finds an order list by its title, for those who may see order lists", async () => {
    const list = (values: Partial<typeof schema.orderLists.$inferInsert>) => ({ fromDate: "2026-12-30", toDate: "2027-01-13", ...values });
    const made = await db.insert(schema.orderLists).values([list({ title: "Holiday Restock" }), list({}),
      list({ title: "Holiday Restock", archivedAt: new Date() })]).returning();
    try {
      const found = (await admin.search("holliday restock")).filter((r) => r.type === "order_list");
      expect(found).toEqual([{ type: "order_list", id: made[0].id, title: "Holiday Restock", subtitle: "Dec 30 – Jan 13",
        path: `/inventory/orders/${made[0].id}`, score: expect.any(Number) }]);
      expect(ofType(await staff.search("holiday restock"), "order_list")).toEqual([]);
    } finally {
      await db.delete(schema.orderLists).where(inArray(schema.orderLists.id, made.map((row) => row.id)));
    }
  });
});
