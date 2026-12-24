import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as s from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { Actor, Role } from "../../../shared/access";
import { pricingBaselineSchema, simulatorProposalSchema } from "../../../shared/pricing-simulator";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import { defaultMatrix, setPolicyMatrix } from "../../../shared/role-permissions";
import { structuredDocumentSchema, type StructuredDocument, type StructuredDocumentInput } from "../../../shared/structured-document";
import type { RunWithDb } from "../../../worker/hono";
import { pricingBaseline, simulatorProposals } from "../../../worker/records/analytics/pricing-baseline";
import { leadOfEvent } from "../lead-of-event";

// What the Pricing Simulator starts from, through the real API and database:
// each number of an event or a proposal with where it comes from, or why it
// isn't known, who may ask, and that asking changes nothing.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema: s });
const withDb: RunWithDb = (_env, run) => run(db);
const people = {
  admin: "c1160000-0000-4000-8000-000000000001",
  manager: "c1160000-0000-4000-8000-000000000002",
  sam: "c1160000-0000-4000-8000-000000000003",
  kit: "c1160000-0000-4000-8000-000000000004",
};
type Person = keyof typeof people;
const roleOf: Record<Person, Role> = { admin: "admin", manager: "sales_manager", sam: "salesperson", kit: "kitchen_staff" };
const actor = (who: Person): Actor => ({ userId: people[who], role: roleOf[who] });
const call = (path: string, who: Person = "admin") =>
  createApp({ withDb, resolveActor: async () => actor(who) }).request(`/api/analytics/pricing-simulator/${path}`, {}, { ASSETS: { fetch } });
const read = async (path: string, who?: Person) => {
  const response = await call(path, who);
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json();
};
const baseline = async (query: string, who?: Person) => pricingBaselineSchema.parse(await read(`baseline?${query}`, who));
const picker = async (search = "") => simulatorProposalSchema.array().parse(await read(`proposals?search=${encodeURIComponent(search)}`));

const tables = sql`truncate table kitchen_menu_lines, kitchen_menus, recipe_lines, recipes, invoices, event_cost_lines, event_financials, proposal_mappings, proposal_versions, proposals, leads, events, clients, users, audit_log cascade`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(s.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@simulator.example`, name, role: roleOf[name as Person], mobile: `20255512${i}`, status: "active" as const,
  })));
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

type EventValues = Partial<typeof s.events.$inferInsert>;
async function eventOf(values: EventValues = {}, money: { revenueCents?: number; complete?: boolean; costs?: [string, number][] } = {}) {
  const [event] = await db.insert(s.events).values({
    title: "Garden Gala", startsAt: new Date("2026-06-13T00:30:00Z"), status: "preparation", eventType: "Gala", guestCount: 100, ...values,
  }).returning();
  if (money.revenueCents !== undefined || money.complete)
    await db.insert(s.eventFinancials).values({ eventId: event.id, revenueCents: money.revenueCents, costsComplete: money.complete ?? false });
  for (const [category, amountCents] of money.costs ?? []) await db.insert(s.eventCostLines).values({ eventId: event.id, category, amountCents });
  return event.id;
}
// A dish bought ready to serve, with its cost each; null when nobody has typed one.
async function menuItem(name: string, costEachCents: number | null) {
  const [dish] = await db.insert(s.recipes).values({ kind: "menu_item", name, category: "Mains", costEachCents }).returning();
  return dish.id;
}
// A dish cooked here: a batch of ten servings whose lines have these costs.
async function recipe(name: string, lineCents: (number | null)[]) {
  const [dish] = await db.insert(s.recipes).values({ name, category: "Mains", yieldServings: 10 }).returning();
  for (const enteredCostCents of lineCents) await db.insert(s.recipeLines).values({ recipeId: dish.id, itemId: randomUUID(), enteredCostCents });
  return dish.id;
}
async function kitchenMenu(eventId: string, dishes: [recipeId: string, servings: number | null][]) {
  const [menu] = await db.insert(s.kitchenMenus).values({ eventId }).returning();
  for (const [recipeId, plannedQuantity] of dishes) await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId, course: "Mains", plannedQuantity });
  return menu.id;
}
type LeadValues = Partial<typeof s.leads.$inferInsert>;
const leadOf = async (values: LeadValues = {}) => {
  const [lead] = await db.insert(s.leads).values({ name: "Pat Example", eventName: "Harvest Dinner", eventType: "Dinner", eventDate: "2026-09-19", status: "pitching", guestCount: 50, ...values }).returning();
  return lead.id;
};
// What a proposal made in the app stores, with this catering in it.
const documentOf = (catering: StructuredDocumentInput["catering"]) =>
  structuredDocumentSchema.parse({ templateId: randomUUID(), templateVersionId: randomUUID(), templateVersion: 1, catering });
// A proposal with this total, made in the app (`document`) or read from a file and
// reviewed with these menu lines, each matched to its dish or to none. With
// neither, nobody has reviewed it.
async function proposalOf(leadId: string, totalCents: number | null, dishes: (string | null)[] | null = null, values: Partial<typeof s.proposals.$inferInsert> = {}, document: StructuredDocument | null = null) {
  const [proposal] = await db.insert(s.proposals).values({ leadId, title: "Seated dinner", active: true, ...values }).returning();
  const [version] = await db.insert(s.proposalVersions).values({
    proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date("2026-03-01T12:00:00Z"),
    pdf: { key: `p/${proposal.id}.pdf`, fileName: "p.pdf", contentType: "application/pdf", size: 1 },
    pricing: totalCents === null ? null : { lines: [], percentRows: [], subtotalCents: totalCents, totalCents },
    document,
  }).returning();
  await db.update(s.proposals).set({ currentVersionId: version.id }).where(eq(s.proposals.id, proposal.id));
  if (dishes) {
    const data: ProposalMapping = {
      versionId: version.id, totalCents: null, fields: {}, staffing: [], timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
      lines: [
        ...dishes.map((catalogId, i) => ({ id: `L${i}`, kind: "menu" as const, section: "Mains", name: `Dish ${i}`, notes: "", quantity: null, sourceBlockId: null, catalogId, notTracked: false })),
        { id: "R", kind: "rental" as const, section: "", name: "Gold chair", notes: "", quantity: 50, sourceBlockId: null, catalogId: null, notTracked: false },
      ],
    };
    await db.insert(s.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data });
  }
  return proposal.id;
}

describe("an event", () => {
  it("whose costs are complete fills all four from its revenue, guests and cost lines", async () => {
    const id = await eventOf({}, { revenueCents: 500_000, complete: true, costs: [["Food", 150_000], ["drinks", 50_000], ["Staff", 40_000], ["", 10_000]] });
    await db.insert(s.eventCostLines).values({ eventId: id, category: "Rentals", amountCents: 900_000, archivedAt: new Date() });
    // Recipe costs give way to what was spent.
    await kitchenMenu(id, [[await menuItem("Braised Fennel", 100), 100]]);
    expect(await baseline(`event=${id}`)).toEqual({
      // 8:30 PM the evening before, in New York.
      kind: "event", id, name: "Garden Gala", date: "2026-06-12",
      inputs: {
        price: { value: 5_000, from: "event_revenue" }, guests: { value: 100, from: "event_guests" },
        variable: { value: 2_000, from: "recorded_costs" }, fixed: { value: 50_000, from: "recorded_costs" },
      },
    });
  });

  it("whose costs aren't marked complete takes its food from the recipes and leaves the fixed cost unknown, whatever was entered", async () => {
    const id = await eventOf({}, { revenueCents: 500_000, costs: [["Food", 150_000], ["Staff", 40_000]] });
    // $12 for each guest, and $8 a serving for half of them.
    await kitchenMenu(id, [[await menuItem("Braised Fennel", 1_200), 100], [await recipe("Lemon Tart", [6_000, 2_000]), 50]]);
    const { inputs } = await baseline(`event=${id}`);
    expect(inputs.variable).toEqual({ value: 1_600, from: "recipe_costs" });
    expect(inputs.fixed).toEqual({ value: null, missing: "costs_not_recorded" });
  });

  it("never guesses a cost: one dish without one, or with no servings planned, leaves the variable cost unknown", async () => {
    const costed = await menuItem("Braised Fennel", 1_200);
    const variable = async (dishes: [string, number | null][]) => {
      const id = await eventOf();
      if (dishes.length) await kitchenMenu(id, dishes);
      return (await baseline(`event=${id}`)).inputs.variable;
    };
    expect(await variable([])).toEqual({ value: null, missing: "no_dishes" });
    expect(await variable([[costed, 100], [await menuItem("Lemon Tart", null), 100]])).toEqual({ value: null, missing: "dish_not_costed" });
    expect(await variable([[costed, 100], [await recipe("Bean Stew", [6_000, null]), 100]])).toEqual({ value: null, missing: "dish_not_costed" });
    expect(await variable([[costed, 100], [await recipe("Plum Cake", []), 100]])).toEqual({ value: null, missing: "dish_not_costed" });
    expect(await variable([[costed, null]])).toEqual({ value: null, missing: "servings_not_planned" });
    expect(await variable([[costed, 100]])).toEqual({ value: 1_200, from: "recipe_costs" });
  });

  it("says when it has no total or no guests, and doesn't read an unpriced proposal as a $0 price", async () => {
    const unpriced = await eventOf();
    expect((await baseline(`event=${unpriced}`)).inputs.price).toEqual({ value: null, missing: "no_total" });
    await proposalOf(await leadOfEvent(db, unpriced), 0);
    expect((await baseline(`event=${unpriced}`)).inputs.price).toEqual({ value: null, missing: "no_total" });
    const free = await eventOf({}, { revenueCents: 0 });
    expect((await baseline(`event=${free}`)).inputs.price).toEqual({ value: 0, from: "event_revenue" });
    const uncounted = await eventOf({ guestCount: null }, { revenueCents: 500_000, complete: true, costs: [["Food", 150_000], ["Staff", 40_000]] });
    expect((await baseline(`event=${uncounted}`)).inputs).toEqual({
      price: { value: null, missing: "no_guests" }, guests: { value: null, missing: "no_guests" },
      variable: { value: null, missing: "no_guests" }, fixed: { value: 40_000, from: "recorded_costs" },
    });
  });
});

describe("a proposal", () => {
  it("fills its price from its total and its lead's guests, and its food from the recipes", async () => {
    const id = await proposalOf(await leadOf(), 600_000, [await menuItem("Braised Fennel", 1_200), await recipe("Lemon Tart", [8_000])]);
    expect(await baseline(`proposal=${id}`)).toEqual({
      kind: "proposal", id, name: "Harvest Dinner", date: "2026-09-19",
      inputs: {
        price: { value: 12_000, from: "proposal_total" }, guests: { value: 50, from: "lead_guests" },
        variable: { value: 2_000, from: "recipe_costs" }, fixed: { value: null, missing: "costs_not_recorded" },
      },
    });
  });

  it("with a menu line matched to no dish, or no total, leaves that number unknown", async () => {
    const id = await proposalOf(await leadOf(), null, [await menuItem("Braised Fennel", 1_200), null]);
    const { inputs } = await baseline(`proposal=${id}`);
    expect(inputs.price).toEqual({ value: null, missing: "no_total" });
    expect(inputs.variable).toEqual({ value: null, missing: "dish_not_costed" });
  });

  it("made in the app takes its food from the dishes and packages picked in it, a dish in both once", async () => {
    const [fennel, tart] = [await menuItem("Braised Fennel", 1_200), await recipe("Lemon Tart", [8_000])];
    const variable = async (catering: StructuredDocumentInput["catering"]) =>
      (await baseline(`proposal=${await proposalOf(await leadOf(), 600_000, null, {}, documentOf(catering))}`)).inputs.variable;
    const pack = { id: randomUUID(), name: "Harvest Table", clientDescription: "", mode: "per_guest" as const, priceCents: 4_000 };
    const dish = (recipeId: string | null, name: string) => ({ id: randomUUID(), recipeId, name, group: "Mains" });
    expect(await variable({ menuItems: [dish(fennel, "Braised Fennel")], packages: [{ ...pack, menuItems: [{ recipeId: fennel, name: "Braised Fennel" }, { recipeId: tart, name: "Lemon Tart" }] }] }))
      .toEqual({ value: 2_000, from: "recipe_costs" });
    expect(await variable({ menuItems: [dish(fennel, "Braised Fennel"), dish(null, "Chef's choice")] })).toEqual({ value: null, missing: "dish_not_costed" });
    expect(await variable({ menuItems: [dish(fennel, "Braised Fennel")], customItems: [{ id: "C1", name: "Oyster bar", priceCents: 90_000, details: "" }] })).toEqual({ value: null, missing: "dish_not_costed" });
    expect(await variable({ perGuestCents: 5_000 })).toEqual({ value: null, missing: "no_dishes" });
  });

  it("read from a file says that its menu hasn't been reviewed, not that it has no dishes, until someone reviews it", async () => {
    const variable = async (dishes: string[] | null) => (await baseline(`proposal=${await proposalOf(await leadOf(), 600_000, dishes)}`)).inputs.variable;
    expect(await variable(null)).toEqual({ value: null, missing: "menu_not_reviewed" });
    expect(await variable([])).toEqual({ value: null, missing: "no_dishes" });
  });

  it("whose event has complete costs takes them, but only the proposal the event was made from", async () => {
    const eventId = await eventOf({}, { complete: true, costs: [["Food", 200_000], ["Staff", 50_000]] });
    const leadId = await leadOfEvent(db, eventId);
    const chosen = await proposalOf(leadId, 500_000);
    const other = await proposalOf(leadId, 700_000, [], { title: "Stations", active: false });
    expect((await baseline(`proposal=${chosen}`)).inputs).toEqual({
      price: { value: 5_000, from: "proposal_total" }, guests: { value: 100, from: "event_guests" },
      variable: { value: 2_000, from: "recorded_costs" }, fixed: { value: 50_000, from: "recorded_costs" },
    });
    expect((await baseline(`proposal=${other}`)).inputs).toMatchObject({
      price: { value: 7_000 }, variable: { missing: "no_dishes" }, fixed: { missing: "costs_not_recorded" },
    });
  });

  it("is found by its lead, title or client, newest first, without Lost or archived ones", async () => {
    const [{ id: clientId }] = await db.insert(s.clients).values({ name: "Example Client", kind: "organization" }).returning();
    const older = await proposalOf(await leadOf({ clientId }), 600_000, [], { createdAt: new Date("2026-02-01T12:00:00Z") });
    const newer = await proposalOf(await leadOf({ eventName: "Spring Tea" }), null, [], { title: "Tea for forty", createdAt: new Date("2026-03-01T12:00:00Z") });
    await proposalOf(await leadOf({ status: "lost" }), 100_000);
    await proposalOf(await leadOf({ archivedAt: new Date() }), 100_000);
    await proposalOf(await leadOf(), 100_000, [], { archivedAt: new Date() });
    expect(await picker()).toEqual([
      { id: newer, name: "Spring Tea", contact: "Pat Example", title: "Tea for forty", client: null, date: "2026-09-19", totalCents: null },
      { id: older, name: "Harvest Dinner", contact: "Pat Example", title: "Seated dinner", client: "Example Client", date: "2026-09-19", totalCents: 600_000 },
    ]);
    for (const [search, found] of [["harvest", older], ["FOR FORTY", newer], ["example client", older]])
      expect((await picker(search)).map(({ id }) => id), search).toEqual([found]);
    expect(await picker("nothing like it")).toEqual([]);
  });
});

it("writes nothing, for an event, a proposal or the list", async () => {
  const eventId = await eventOf({}, { revenueCents: 500_000 });
  const dish = await menuItem("Braised Fennel", 1_200);
  await kitchenMenu(eventId, [[dish, 100]]);
  const proposalId = await proposalOf(await leadOfEvent(db, eventId), 500_000, [dish]);
  // Postgres refuses any write in a read-only transaction.
  await db.transaction(async (tx) => {
    expect((await pricingBaseline(tx, actor("admin"), { event: eventId })).id).toBe(eventId);
    expect((await pricingBaseline(tx, actor("admin"), { proposal: proposalId })).id).toBe(proposalId);
    expect(await simulatorProposals(tx, actor("admin"), "")).toHaveLength(1);
  }, { accessMode: "read only" });
  for (const path of [`baseline?event=${eventId}`, `baseline?proposal=${proposalId}`, "proposals"]) await read(path);
  expect(await db.select().from(s.auditLog)).toEqual([]);
});

describe("who may ask", () => {
  const paths = async () => {
    const eventId = await eventOf({ assignedSalespersonId: people.sam });
    const proposalId = await proposalOf(await leadOfEvent(db, eventId), 500_000, [], { assignedSalespersonId: people.sam });
    return [`baseline?event=${eventId}`, `baseline?proposal=${proposalId}`, "proposals"];
  };

  it("answers an Admin and a Sales Manager, and refuses a salesperson, even for their own event, and Kitchen staff", async () => {
    for (const path of await paths()) {
      for (const who of ["admin", "manager"] as const) expect((await call(path, who)).status, `${who} ${path}`).toBe(200);
      for (const who of ["sam", "kit"] as const) expect((await call(path, who)).status, `${who} ${path}`).toBe(403);
    }
  });

  it("refuses someone who reads Analytics but may not see costs", async () => {
    const all = await paths();
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, costs: "none" } });
    try {
      // The policy is set in this process, so ask the records, not the API that loads its own.
      const [event, proposal] = all.map((path) => path.split("=")[1]);
      await expect(pricingBaseline(db, actor("manager"), { event })).rejects.toMatchObject({ status: 403 });
      await expect(pricingBaseline(db, actor("manager"), { proposal })).rejects.toMatchObject({ status: 403 });
      await expect(simulatorProposals(db, actor("manager"), "")).rejects.toMatchObject({ status: 403 });
    } finally {
      setPolicyMatrix(null);
    }
  });

  it("answers 404 for a record that isn't there or is archived, and 400 for a request that names none, both or no id", async () => {
    const archived = await eventOf({ archivedAt: new Date() });
    for (const query of [`event=${randomUUID()}`, `proposal=${randomUUID()}`, `event=${archived}`]) expect((await call(`baseline?${query}`)).status, query).toBe(404);
    for (const query of ["", "event=garden", `event=${archived}&proposal=${archived}`]) {
      const response = await call(`baseline?${query}`);
      expect(response.status, query).toBe(400);
      expect(await response.json()).toMatchObject({ error: { message: "Choose one event or one proposal." } });
    }
  });
});
