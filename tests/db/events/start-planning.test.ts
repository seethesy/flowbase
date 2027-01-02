import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { JOB_MAX_ATTEMPTS, RUN_STOPPED, runDueJobs } from "../../../worker/jobs/queue";
import type { Actor, Role } from "../../../shared/access";
import type { KitchenMenu } from "../../../shared/kitchen-menu";
import type { PlanningProgress, RegeneratePreview } from "../../../shared/planning";
import type { PullLine, PullList } from "../../../shared/pull-list";
import type { ProposalMapping } from "../../../shared/proposal-mapping";
import type { FlowEvent } from "../../../shared/core-records";
import type { TruckLog } from "../../../shared/trucks";
import type { BeoView } from "../../../shared/beo";
import type { TaskSuggestions } from "../../../shared/tasks";
import { insertItems, deleteItems } from "../../fixtures/inventory-tables";
import { leadOfEvent } from "../lead-of-event";
import { whileRefusing } from "../refused-write";
import { neverAnswers } from "../stopped-run";

// An event's preparation steps (they run when it reaches
// Closed), the pull list and the kitchen menu against the
// real database.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c0000000-0000-4000-8000-000000000001",
  sam: "c0000000-0000-4000-8000-000000000003",
  sue: "c0000000-0000-4000-8000-000000000004",
  kitchen: "c0000000-0000-4000-8000-000000000006",
  manager: "c0000000-0000-4000-8000-000000000002",
  crew: "c0000000-0000-4000-8000-000000000007",
};
const as = (userId: string, role: Role, employmentType: Actor["employmentType"] = "full_time") => {
  const actor: Actor = { userId, role: employmentType === "part_time" ? "part_time_staff" : role, employmentType };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(
      path,
      {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
      },
      env,
    );
  return {
    call,
    send: async <T>(method: string, path: string, body?: unknown, status = 200) => {
      const response = await call(method, path, body);
      expect(response.status).toBe(status);
      return (await response.json()) as T;
    },
  };
};
const admin = as(people.admin, "admin");
const sam = as(people.sam, "salesperson");

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  // Pullers are active team members.
  await db.insert(schema.users).values(Object.entries(people).map(([name, id]) => ({
    id, email: `${name}.${id}@example.test`, name: `Synthetic ${name}`, role: "staff" as const, mobile: "", status: "active" as const,
  }))).onConflictDoUpdate({ target: schema.users.id, set: { status: "active", archivedAt: null } });
});
// Catalog rows this file creates. They are removed by id, so seeded defaults (list
// values, sections) that other test files rely on stay in place.
const made = { items: [] as string[], recipes: [] as string[], vendors: [] as string[] };
const clean = async () => {
  await db.execute(
    sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, notifications, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.delete(schema.taskAssignees);
  // Task managers reference tasks.
  await db.delete(schema.taskManagers);
  await db.delete(schema.tasks);
  await db.delete(schema.taskTemplateItems);
  await db.delete(schema.taskTemplates);
  if (made.recipes.length) await db.delete(schema.recipeLines).where(inArray(schema.recipeLines.recipeId, made.recipes));
  if (made.items.length) {
    await db.delete(schema.inventoryRentalDetails).where(inArray(schema.inventoryRentalDetails.itemId, made.items));
    await db.delete(schema.inventoryConsumableDetails).where(inArray(schema.inventoryConsumableDetails.itemId, made.items));
    await db.delete(schema.inventoryServiceDetails).where(inArray(schema.inventoryServiceDetails.itemId, made.items));
    await deleteItems(db, made.items);
  }
  if (made.recipes.length) await db.delete(schema.recipes).where(inArray(schema.recipes.id, made.recipes));
  if (made.vendors.length) await db.delete(schema.vendors).where(inArray(schema.vendors.id, made.vendors));
  made.items = [];
  made.recipes = [];
  made.vendors = [];
};
beforeEach(clean);
afterAll(async () => {
  await clean();
  await client.end();
});

const rental = async (name: string, subtype: string, components: { itemId: string; quantity: number }[] = []) => {
  const [item] = await insertItems(db, { kind: "rental", subtype, name });
  await db.insert(schema.inventoryRentalDetails).values({ itemId: item.id, components });
  made.items.push(item.id);
  return item;
};

async function seed(status: "preparation" | "pending" = "preparation") {
  const [owner] = await db.insert(schema.clients).values({ name: "Juniper & Co.", kind: "organization" }).returning();
  const [event] = await db
    .insert(schema.events)
    .values({
      clientId: owner.id,
      title: "Juniper holiday party",
      guestCount: 80,
      status,
      assignedSalespersonId: people.sam,
      startsAt: new Date("2026-12-12T23:00:00.000Z"),
    })
    .returning();
  const chair = await rental("Gold chair", "furniture");
  const glass = await rental("Coupe glass", "glassware");
  const kit = await rental("Cocktail set", "tableware", [{ itemId: glass.id, quantity: 3 }]);
  const vase = await rental("Vase", "decor");
  const [dish] = await db.insert(schema.recipes).values({ name: "Short rib", category: "Mains" }).returning();
  made.recipes.push(dish.id);
  const [proposal] = await db
    .insert(schema.proposals)
    .values({ leadId: await leadOfEvent(db, event.id), clientId: owner.id, title: "Holiday" })
    .returning();
  const [version] = await db
    .insert(schema.proposalVersions)
    .values({
      proposalId: proposal.id,
      number: 1,
      status: "ready",
      completedAt: new Date(),
      docx: { key: "k", fileName: "p.docx", contentType: "application/octet-stream", size: 1 },
    })
    .returning();
  await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
  const line = (id: string, kind: ProposalMapping["lines"][number]["kind"], name: string, extra: Partial<ProposalMapping["lines"][number]> = {}) => ({
    id,
    kind,
    section: "",
    name,
    notes: "",
    quantity: null,
    sourceBlockId: null,
    catalogId: null,
    notTracked: false,
    ...extra,
  });
  const lines = [
    line("L1", "rental", "Gold chair", { quantity: 10, catalogId: chair.id }),
    line("L2", "rental", "Cocktail set", { quantity: 2, catalogId: kit.id }),
    line("L3", "decor", "Vase", { catalogId: vase.id }),
    line("L4", "supply", "Cocktail napkins", { quantity: 100, notTracked: true }),
    line("L5", "menu", "Short rib", { quantity: 50, section: "Mains", catalogId: dish.id }),
  ];
  const data: ProposalMapping = {
    versionId: version.id,
    totalCents: null,
    fields: {},
    lines,
    staffing: [],
    timeline: [],
    charges: [],
    paymentSchedule: [],
    unextractedBlockIds: [],
  };
  await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id, data });
  return { event, proposal, data, chair, glass, vase, dish };
}

const runJobs = async () => {
  const registry = createJobRegistry();
  await runDueJobs(db, registry, { maxAttempts: 1 });
  await runDueJobs(db, registry, { maxAttempts: 1 });
};
// The salesperson moves the event to Closed (booked), which queues its
// preparation steps.
const close = async (eventId: string, who = sam) => {
  await db.update(schema.events).set({ status: "pending" }).where(eq(schema.events.id, eventId));
  await who.send("POST", `/api/events/${eventId}/status`, { status: "preparation" });
};
const planned = async () => {
  const world = await seed();
  await close(world.event.id);
  await runJobs();
  return world;
};
// A Staff user who works the event (sees it) but doesn't edit pull lists.
const crew = as(people.crew, "staff");
const staffOn = async (eventId: string, userId: string) => {
  const [shift] = await db.insert(schema.eventShifts).values({ eventId, kind: "event_day",
    startsAt: new Date("2026-12-12T21:00:00.000Z"), endsAt: new Date("2026-12-13T04:00:00.000Z") }).returning();
  await db.insert(schema.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: userId });
};
const pullList = (eventId: string) => admin.send<PullList>("GET", `/api/events/${eventId}/pull-list`);
const kitchen = (eventId: string) => admin.send<KitchenMenu>("GET", `/api/events/${eventId}/kitchen-menu`);
// A non-Admin works only on the lists they pull.
const setPullers = (eventId: string, list: "rental" | "bar" | "misc", userIds: string[]) =>
  admin.send<PullList>("PUT", `/api/events/${eventId}/pull-list/pullers`, { list, userIds });
const names = (list: PullList) => list.lists.flatMap((each) => each.lines.map((line) => `${each.list}:${line.name}:${line.quantity}`)).sort();

describe("truck scheduling", () => {
  it("warns, records an acknowledged conflict, and audits pull-list moves", async () => {
    const first = await planned();
    const second = await seed();
    const [truck] = await db.select().from(schema.trucks).where(eq(schema.trucks.name, "Truck A"));
    const assignment = (departsAt: string, returnsAt: string, acknowledgeConflict = false) => ({
      truckId: truck.id, departsAt, returnsAt, driverId: null, loaderIds: [], acknowledgeConflict,
    });
    const firstLog = await admin.send<TruckLog>("POST", `/api/events/${first.event.id}/trucks/assignments`,
      assignment("2026-12-12T18:00:00.000Z", "2026-12-12T22:00:00.000Z"), 201);
    expect(firstLog.missingDriverWarning).toBe("Who is loading the truck going to the event?");
    const response = await admin.call("POST", `/api/events/${second.event.id}/trucks/assignments`,
      assignment("2026-12-12T20:00:00.000Z", "2026-12-13T00:00:00.000Z"));
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toContain("Possible conflict: Truck A is already assigned to Juniper holiday party");
    const acknowledged = await admin.send<TruckLog>("POST", `/api/events/${second.event.id}/trucks/assignments`,
      assignment("2026-12-12T20:00:00.000Z", "2026-12-13T00:00:00.000Z", true), 201);
    expect(acknowledged.assignments[0].conflictAcknowledgedAt).not.toBeNull();
    const line = (await pullList(first.event.id)).lists.flatMap((group) => group.lines)[0];
    await admin.send("PUT", `/api/events/${first.event.id}/trucks/lines/${line.id}`, { truckId: truck.id });
    expect((await pullList(first.event.id)).lists.flatMap((group) => group.lines).find((row) => row.id === line.id)?.truckId).toBe(truck.id);
    const audit = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityType, "pull_list_line"), eq(schema.auditLog.entityId, line.id)));
    expect(audit.some((row) => row.changes.truckId?.after === truck.id)).toBe(true);
  });
});

describe("change propagation", () => {
  it("marks changed planning outputs stale and clears a regenerated pull list idempotently", async () => {
    const { event } = await planned();
    const current = await admin.send<FlowEvent>("GET", `/api/events/${event.id}`);
    await admin.send("PUT", `/api/events/${event.id}`, {
      title: current.title, date: current.date, startTime: current.startTime,
      endTime: current.endTime, clientId: current.client!.id, pocContactId: current.pocContactId,
      venueId: current.venue?.id ?? null, address: current.address, guestCount: 120,
      servingsCount: current.servingsCount, eventType: current.eventType, serviceType: current.serviceType,
      foodServiceStyle: current.foodServiceStyle, dressCode: current.dressCode,
      updatedAt: current.updatedAt,
    });
    const stale = () => db.select().from(schema.eventPlanningOutputs)
      .where(and(eq(schema.eventPlanningOutputs.eventId, event.id), isNull(schema.eventPlanningOutputs.archivedAt)));
    const outputs = await stale();
    expect(outputs.map((output) => output.kind)).toEqual(expect.arrayContaining(["pull_list", "requirements", "beo"]));
    expect(outputs.every((output) => output.cause.includes("Guest count changed"))).toBe(true);
    // Nobody is notified to review them any more.
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:event.details_changed"))).toHaveLength(0);
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, {});
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, {});
    expect((await stale()).some((output) => output.kind === "pull_list")).toBe(false);
    expect((await admin.send<RegeneratePreview>("POST", `/api/events/${event.id}/pull-list/regenerate/preview`, {})).upToDate).toBe(true);
    const requirements = outputs.find((output) => output.kind === "requirements")!;
    const preview = await admin.send<RegeneratePreview>("POST", `/api/events/${event.id}/planning/outputs/requirements/preview`, {});
    expect(Array.isArray(preview.changes)).toBe(true);
    await admin.send("POST", `/api/events/${event.id}/planning/outputs/requirements/regenerate`, { expectedStaleAt: requirements.staleAt.toISOString() });
    expect((await admin.send<RegeneratePreview>("POST", `/api/events/${event.id}/planning/outputs/requirements/preview`, {})).upToDate).toBe(true);
  });
});

describe("production schedules", () => {
  it("suggests service-offering tasks once the event is booked, with event-relative dates, and creates none", async () => {
    const { event, proposal, data } = await seed();
    const [offering] = await insertItems(db, { kind: "service", name: "Large Balloon Arch" });
    made.items.push(offering.id);
    await db.insert(schema.inventoryServiceDetails).values({ itemId: offering.id, includes: [] });
    await db.update(schema.proposalMappings).set({ data: { ...data, lines: [...data.lines, {
      id: "L6", kind: "service", section: "", name: "Large Balloon Arch", notes: "", quantity: 1,
      sourceBlockId: null, catalogId: offering.id, notTracked: false,
    }] } }).where(eq(schema.proposalMappings.proposalId, proposal.id));
    await admin.send("POST", "/api/tasks/templates", {
      name: "Large Balloon Arch build", matchCatalogId: offering.id, autoAdd: "all",
      items: [{ title: "Build balloon arch", type: "production", offsetDays: -2, time: "09:00" }],
    }, 201);
    await close(event.id);
    await runJobs();
    expect(await db.select().from(schema.tasks).where(and(eq(schema.tasks.eventId, event.id), eq(schema.tasks.type, "production")))).toEqual([]);
    const suggested = await admin.send<TaskSuggestions>("GET", `/api/tasks/suggestions?eventId=${event.id}`);
    const [suggestion] = suggested.groups.flatMap((group) => group.suggestions);
    expect(suggestion.title).toBe("Build balloon arch");
    expect(suggestion.dueAt).toBe("2026-12-10T14:00:00.000Z");
  });
});

describe("preparation steps", () => {
  it("queues one job per runnable step when the event reaches Closed, and leaves the status there", async () => {
    const { event } = await seed("pending");
    const before = await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(before).toMatchObject({ started: false, steps: [] });
    await close(event.id);
    const progress = await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(progress).toMatchObject({ started: true, startedBy: people.sam, canRetry: true });
    expect(progress.steps.map((step) => [step.step, step.status])).toEqual([
      ["holds", "pending"],
      ["pull_list", "pending"],
      ["requirements", "pending"],
      ["kitchen_menu", "pending"],
      ["beo_draft", "pending"],
      ["calendar", "pending"],
    ]);
    const [row] = await db.select().from(schema.events).where(eq(schema.events.id, event.id));
    expect(row.status).toBe("preparation");
    const queued = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "planning.step"));
    expect(queued).toHaveLength(6);
    // Start planning is gone.
    expect((await sam.call("POST", `/api/events/${event.id}/planning/start`)).status).toBe(404);
  });

  it("makes no second set when the event is reopened and closed again, and Finished starts nothing", async () => {
    const { event } = await seed("pending");
    await close(event.id);
    await runJobs();
    await sam.send("POST", `/api/events/${event.id}/status`, { status: "pending" });
    await sam.send("POST", `/api/events/${event.id}/status`, { status: "preparation" });
    await runJobs();
    expect(await db.select().from(schema.jobs).where(eq(schema.jobs.type, "planning.step"))).toHaveLength(6);
    expect((await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id)))).toHaveLength(1);
    expect((await db.select().from(schema.eventPlanningSteps).where(eq(schema.eventPlanningSteps.eventId, event.id)))).toHaveLength(6);
    expect(names(await pullList(event.id))).toHaveLength(4);

    // Choosing Finished on an event that never reached Closed starts nothing.
    const other = await seed("pending");
    await sam.send("POST", `/api/events/${other.event.id}/status`, { status: "finished" });
    expect((await admin.send<PlanningProgress>("GET", `/api/events/${other.event.id}/planning`)).started).toBe(false);
  });

  it("runs the steps once for an event created Closed from New event", async () => {
    const created = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Sample garden lunch", date: "2027-04-16", startTime: "11:30", status: "preparation",
    }, 201);
    expect(created.status).toBe("preparation");
    const progress = await admin.send<PlanningProgress>("GET", `/api/events/${created.id}/planning`);
    expect(progress).toMatchObject({ started: true, startedBy: people.sam });
    expect(progress.steps).toHaveLength(6);
  });

  it("lets the Admin retry a step that failed, and nobody else", async () => {
    const { event } = await planned();
    const where = and(eq(schema.eventPlanningSteps.eventId, event.id), eq(schema.eventPlanningSteps.step, "pull_list"));
    await db.update(schema.eventPlanningSteps).set({ status: "failed", detail: "Synthetic failure." }).where(where);
    const failed = await sam.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(failed.canRetry).toBe(false);
    expect(failed.steps.find((step) => step.step === "pull_list")).toMatchObject({ status: "failed", detail: "Synthetic failure." });
    expect((await sam.call("POST", `/api/events/${event.id}/planning/steps/pull_list/retry`)).status).toBe(403);
    expect((await admin.call("POST", `/api/events/${event.id}/planning/steps/holds/retry`)).status).toBe(409);
    expect((await admin.call("POST", `/api/events/${event.id}/planning/steps/nope/retry`)).status).toBe(404);
    const retried = await admin.send<PlanningProgress>("POST", `/api/events/${event.id}/planning/steps/pull_list/retry`);
    expect(retried.steps.find((step) => step.step === "pull_list")?.status).toBe("pending");
    await runJobs();
    const done = await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(done.steps.find((step) => step.step === "pull_list")?.status).toBe("done");
  });

  it("shows a step whose job stops its run every time as failed, and Retry starts it again", async () => {
    const { event } = await seed("pending");
    await close(event.id);
    const only = sql`${schema.jobs.type} = 'planning.step' and ${schema.jobs.payload}->>'step' = 'pull_list'`;
    await db.update(schema.jobs).set({ status: "succeeded" }).where(sql`not (${only})`);
    // The step's own work never answers; every other statement does.
    const { work, stop } = neverAnswers();
    const stopping = new Proxy(db, {
      get: (target, key) => {
        if (key === "transaction") return work;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const registry = createJobRegistry();
    let clock = new Date(Date.now() + 1000);
    const options = { now: () => clock };
    const step = async () =>
      (await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`)).steps.find((row) => row.step === "pull_list");
    for (let attempt = 1; attempt <= JOB_MAX_ATTEMPTS; attempt += 1) {
      await stop(() => runDueJobs(stopping, registry, options));
      expect((await step())?.status).toBe("running");
      clock = new Date(clock.getTime() + 11 * 60_000);
      await runDueJobs(db, registry, options);
      expect(await step()).toMatchObject({ status: "failed", detail: RUN_STOPPED });
      const [job] = await db.select().from(schema.jobs).where(only);
      expect(job).toMatchObject({ attempts: attempt, lastError: RUN_STOPPED, status: attempt === JOB_MAX_ATTEMPTS ? "failed" : "pending" });
      clock = job.runAt > clock ? job.runAt : clock;
    }
    await admin.send("POST", `/api/events/${event.id}/planning/steps/pull_list/retry`);
    await runJobs();
    expect((await step())?.status).toBe("done");
  });

  it("says in plain words that something unexpected stopped a step, and keeps what the database said for its job", async () => {
    const { event } = await seed("pending");
    await close(event.id);
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await whileRefusing(db, "beos", "fixture_no_beo", "false", runJobs);
      expect(logged.mock.calls.flat().join("\n")).toContain('"table":"beos"');
    } finally {
      logged.mockRestore();
    }
    const progress = await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(progress.steps.find((step) => step.step === "beo_draft")).toMatchObject({ status: "failed", detail: "Something unexpected stopped this step." });
    const [job] = await db.select().from(schema.jobs).where(sql`${schema.jobs.payload}->>'step' = 'beo_draft'`);
    expect(job).toMatchObject({ status: "failed", lastError: "Database error 23514 (table beos, constraint fixture_no_beo)" });
  });

  it("generates the pull list and the kitchen menu from the mapped proposal and finishes every step", async () => {
    const { event } = await planned();
    const progress = await admin.send<PlanningProgress>("GET", `/api/events/${event.id}/planning`);
    expect(progress.steps.every((step) => step.status === "done" || step.status === "skipped")).toBe(true);
    expect(progress.complete).toBe(true);
    const list = await pullList(event.id);
    expect(names(list)).toEqual([
      "misc:Cocktail napkins:100",
      "misc:Vase:null",
      "rental:Coupe glass:6",
      "rental:Gold chair:10",
    ]);
    expect(list.tbdCount).toBe(1);
    expect(list.missingSchedule).toBe(true);
    const menu = await kitchen(event.id);
    expect(menu.courses).toHaveLength(1);
    expect(menu.courses[0]).toMatchObject({ course: "Mains" });
    expect(menu.courses[0].lines[0]).toMatchObject({ name: "Short rib", plannedQuantity: 80 });
    expect((await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id)))).toHaveLength(1);
    expect(progress.steps.every((step) => step.status === "done")).toBe(true);
    await admin.send("POST", `/api/events/${event.id}/beo`, {}, 201);
    expect((await db.select().from(schema.beos).where(eq(schema.beos.eventId, event.id)))).toHaveLength(1);
    await admin.send("PUT", `/api/events/${event.id}/kitchen-menu/times`, { leavesKitchenTime: "14:30" });
    const beo = await admin.send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.foodSetup.leavesKitchenTime).toBe("14:30");
  });

  it("is safe to repeat: regenerating an unchanged proposal changes nothing", async () => {
    const { event } = await planned();
    const preview = await admin.send<RegeneratePreview>("POST", `/api/events/${event.id}/pull-list/regenerate/preview`, {});
    expect(preview.upToDate).toBe(true);
    const before = await pullList(event.id);
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, {});
    expect(names(await pullList(event.id))).toEqual(names(before));
    expect(await db.select().from(schema.pullListLines)).toHaveLength(4);
  });

  it("previews a proposal change, keeps hand edits, and discards them on request", async () => {
    const { event, proposal, data } = await planned();
    const chairLine = (await pullList(event.id)).lists.flatMap((g) => g.lines).find((l) => l.name === "Gold chair")!;
    await admin.send("PATCH", `/api/events/${event.id}/pull-list/lines/${chairLine.id}`, { quantity: 12 });
    // The proposal now says 14 chairs and drops the vase.
    const lines = data.lines.filter((l) => l.id !== "L3").map((l) => (l.id === "L1" ? { ...l, quantity: 14 } : l));
    await db.update(schema.proposalMappings).set({ data: { ...data, lines } }).where(eq(schema.proposalMappings.proposalId, proposal.id));

    const keep = await admin.send<RegeneratePreview>("POST", `/api/events/${event.id}/pull-list/regenerate/preview`, {});
    expect(keep.changes.map((c) => [c.kind, c.label])).toEqual(expect.arrayContaining([["removed", "Vase"], ["kept", "Gold chair"]]));
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, {});
    let list = await pullList(event.id);
    expect(names(list)).toContain("rental:Gold chair:12");
    expect(names(list).some((n) => n.includes("Vase"))).toBe(false);

    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: true });
    list = await pullList(event.id);
    expect(names(list)).toContain("rental:Gold chair:14");
  });

  it("does not bring back a generated line someone removed, unless edits are discarded", async () => {
    const { event } = await planned();
    const vase = (await pullList(event.id)).lists.flatMap((g) => g.lines).find((l) => l.name === "Vase")!;
    await admin.send("POST", `/api/events/${event.id}/pull-list/lines/${vase.id}/archive`, {});
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, {});
    expect(names(await pullList(event.id)).some((n) => n.includes("Vase"))).toBe(false);
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: true });
    expect(names(await pullList(event.id)).some((n) => n.includes("Vase"))).toBe(true);
  });
});

// Salespeople add and remove dishes and pull list lines; Regenerate (the
// Event page's, restoreRemoved) brings removed generated ones back and keeps hand
// edits and hand-added lines.
describe("event menu and pull list edits", () => {
  const manager = as(people.manager, "sales_manager");
  const lineNamed = (list: PullList, name: string) => list.lists.flatMap((g) => g.lines).find((l) => l.name === name);
  const regenerate = { restoreRemoved: true };

  it("lets a Salesperson remove a generated pull line that Regenerate brings back", async () => {
    const { event } = await planned();
    const path = `/api/events/${event.id}/pull-list`;
    const glass = lineNamed(await sam.send<PullList>("GET", path), "Coupe glass")!;
    expect(glass).toMatchObject({ canRemove: true, generated: true, addedBy: null });
    let list = await sam.send<PullList>("POST", `${path}/lines/${glass.id}/archive`, {});
    expect(lineNamed(list, "Coupe glass")).toBeUndefined();
    const preview = await sam.send<RegeneratePreview>("POST", `${path}/regenerate/preview`, regenerate);
    expect(preview.changes.map((c) => [c.kind, c.label])).toContainEqual(["changed", "Coupe glass"]);
    list = await sam.send<PullList>("POST", `${path}/regenerate`, regenerate);
    expect(lineNamed(list, "Coupe glass")).toMatchObject({ quantity: 6, generated: true });
  });

  it("keeps a line a Salesperson added by hand, shows who added it, and updates automatic quantities", async () => {
    const { event, proposal, data } = await planned();
    const path = `/api/events/${event.id}/pull-list`;
    const games = await rental("Lawn games set", "decor");
    let list = await sam.send<PullList>("POST", `${path}/lines`, { list: "rental", itemId: games.id, quantity: 1 }, 201);
    expect(lineNamed(list, "Lawn games set")).toMatchObject({ generated: false, addedBy: "Synthetic sam", canRemove: true });
    const lines = data.lines.map((l) => (l.id === "L1" ? { ...l, quantity: 14 } : l));
    await db.update(schema.proposalMappings).set({ data: { ...data, lines } }).where(eq(schema.proposalMappings.proposalId, proposal.id));
    list = await manager.send<PullList>("POST", `${path}/regenerate`, regenerate);
    expect(lineNamed(list, "Lawn games set")).toMatchObject({ quantity: 1, generated: false });
    expect(lineNamed(list, "Gold chair")?.quantity).toBe(14);
  });

  it("adds a dish from the recipe book that shows Added and survives Regenerate, and restores a removed one", async () => {
    const { event, dish } = await planned();
    const [sliders] = await db.insert(schema.recipes).values({ name: "Late-night sliders", category: "Late night", dietaryTags: ["Halal"] }).returning();
    made.recipes.push(sliders.id);
    const path = `/api/events/${event.id}/kitchen-menu`;
    let menu = await sam.send<KitchenMenu>("POST", `${path}/lines`, { recipeId: sliders.id, plannedQuantity: 80 }, 201);
    const all = () => menu.courses.flatMap((course) => course.lines);
    expect(all().find((line) => line.name === "Late-night sliders")).toMatchObject({ generated: false, addedBy: "Synthetic sam", dietaryTags: ["Halal"] });
    expect(menu).toMatchObject({ proposalVersion: 1, canEdit: true });
    const rib = all().find((line) => line.recipeId === dish.id)!;
    menu = await sam.send<KitchenMenu>("POST", `${path}/lines/${rib.id}/archive`, {});
    expect(all().some((line) => line.recipeId === dish.id)).toBe(false);
    menu = await sam.send<KitchenMenu>("POST", `${path}/regenerate`, regenerate);
    expect(all().map((line) => line.name).sort()).toEqual(["Late-night sliders", "Short rib"]);
  });

  it("gives a Staff user on the event no add, remove or Regenerate, enforced by the API", async () => {
    const { event } = await planned();
    await staffOn(event.id, people.crew);
    await setPullers(event.id, "rental", [people.crew]);
    const path = `/api/events/${event.id}/pull-list`;
    const view = await crew.send<PullList>("GET", path);
    expect(view.can).toEqual({ manage: false, edit: false, add: false, check: true });
    expect(view.lists.map((each) => each.list)).toEqual(["rental"]);
    const chair = lineNamed(view, "Gold chair")!;
    expect(chair.canRemove).toBe(false);
    const refused: [string, string, unknown][] = [
      ["POST", `${path}/lines`, { list: "rental", name: "Synthetic rug" }],
      ["POST", `${path}/lines/${chair.id}/archive`, {}],
      ["POST", `${path}/regenerate`, regenerate],
      ["POST", `${path}/regenerate/preview`, regenerate],
    ];
    for (const [method, url, body] of refused)
      expect((await crew.call(method, url, body)).status, `${method} ${url}`).toBe(403);
    // Pullers keep checking lines off.
    // The check answers with that line.
    const checked = await crew.send<PullLine>("POST", `${path}/lines/${chair.id}/status`, { status: "pulled" });
    expect(checked).toMatchObject({ name: "Gold chair", status: "pulled" });
    const menu = await crew.send<KitchenMenu>("GET", `/api/events/${event.id}/kitchen-menu`);
    expect(menu.canEdit).toBe(false);
    expect((await crew.call("POST", `/api/events/${event.id}/kitchen-menu/regenerate`, regenerate)).status).toBe(403);
  });
});

describe("pull list", () => {
  it("records who moved a line along and when, for anyone on the event", async () => {
    const { event } = await planned();
    const line = (await pullList(event.id)).lists.flatMap((g) => g.lines)[0];
    await setPullers(event.id, line.list, [people.sam]);
    // The answer is the checked line, not the whole list.
    const moved = await sam.send<PullLine>("POST", `/api/events/${event.id}/pull-list/lines/${line.id}/status`, { status: "pulled" });
    expect(moved).toMatchObject({ id: line.id, status: "pulled", statusBy: "Synthetic sam" });
    expect(moved.statusAt).not.toBeNull();
    expect((moved as unknown as { lists?: unknown }).lists).toBeUndefined();
    // So is an edit's; notes alone leave the event's supply needs alone.
    const noted = await admin.send<PullLine>("PATCH", `/api/events/${event.id}/pull-list/lines/${line.id}`, { notes: "Top shelf" }, 200);
    expect(noted).toMatchObject({ id: line.id, notes: "Top shelf", status: "pulled" });
    const [row] = await db.select().from(schema.pullListLines).where(eq(schema.pullListLines.id, line.id));
    expect(row.statusBy).toBe(people.sam);
  });

  it("lets only event editors change lines and the schedule", async () => {
    const { event } = await planned();
    const line = (await pullList(event.id)).lists.flatMap((g) => g.lines)[0];
    const kitchenLead = as(people.kitchen, "kitchen_lead", "part_time");
    expect((await kitchenLead.call("PATCH", `/api/events/${event.id}/pull-list/lines/${line.id}`, { quantity: 1 })).status).toBe(403);
    expect((await kitchenLead.call("PUT", `/api/events/${event.id}/pull-list/schedule`, { date: null, time: null })).status).toBe(403);
  });

  // One schedule for the event; pullers per list.
  it("stores the pull time in New York time and flags a list with no date, time or pullers", async () => {
    const { event } = await planned();
    const set = await admin.send<PullList>("PUT", `/api/events/${event.id}/pull-list/schedule`, { date: "2026-12-10", time: "09:30" });
    expect(set).toMatchObject({ scheduledDate: "2026-12-10", scheduledTime: "09:30", missingSchedule: true });
    expect(set.scheduledAt).toBe("2026-12-10T14:30:00.000Z");
    const [puller] = await db.insert(schema.users).values({ id: randomUUID(), email: `${randomUUID()}@example.test`,
      name: "Puller", role: "staff", mobile: "", status: "active" }).returning();
    // All three lists show by default, so each needs a puller.
    const rentalOnly = await admin.send<PullList>("PUT", `/api/events/${event.id}/pull-list/pullers`, { list: "rental", userIds: [puller.id] });
    expect(rentalOnly.missingSchedule).toBe(true);
    await admin.send<PullList>("PUT", `/api/events/${event.id}/pull-list/pullers`, { list: "bar", userIds: [puller.id] });
    const ready = await admin.send<PullList>("PUT", `/api/events/${event.id}/pull-list/pullers`, { list: "misc", userIds: [puller.id] });
    expect(ready.missingSchedule).toBe(false);
    expect(ready.lists.find((each) => each.list === "rental")?.pullers).toEqual([{ id: puller.id, name: "Puller" }]);
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityType, "pull_list"));
    expect(audit.some((row) => JSON.stringify(row.changes).includes(puller.id))).toBe(true);
    const cleared = await admin.send<PullList>("PUT", `/api/events/${event.id}/pull-list/schedule`, { date: null, time: null });
    expect(cleared).toMatchObject({ scheduledAt: null, missingSchedule: true });
    expect((await admin.call("PUT", `/api/events/${event.id}/pull-list/schedule`, { date: "2026-12-10", time: null })).status).toBe(400);
    expect((await admin.call("PUT", `/api/events/${event.id}/pull-list/pullers`, { list: "rental", userIds: [randomUUID()] })).status).toBe(400);
  });

  it("adds a hand-made line that regeneration never touches", async () => {
    const { event } = await planned();
    const candles = await rental("Candles", "decor");
    await admin.send("POST", `/api/events/${event.id}/pull-list/lines`, { list: "misc", itemId: candles.id, quantity: 24 }, 201);
    await admin.send("POST", `/api/events/${event.id}/pull-list/regenerate`, { discardEdits: true });
    expect(names(await pullList(event.id))).toContain("misc:Candles:24");
  });

  // A line is a current Inventory List item or a free-text name.
  it("adds a free-text line, refuses a line with neither, and refuses an archived item", async () => {
    const { event } = await planned();
    const path = `/api/events/${event.id}/pull-list/lines`;
    await admin.send("POST", path, { list: "misc", name: "Mystery bowls", quantity: 3 }, 201);
    expect(names(await pullList(event.id))).toContain("misc:Mystery bowls:3");
    expect((await admin.call("POST", path, { list: "misc", itemId: null, name: "" })).status).toBe(400);
    const old = await rental("Old urn", "decor");
    await db.update(schema.masterInventoryItems).set({ archivedAt: new Date() }).where(eq(schema.masterInventoryItems.id, old.id));
    expect((await admin.call("POST", path, { list: "misc", itemId: old.id })).status).toBe(400);
    expect(names(await pullList(event.id)).some((name) => name.includes("Old urn"))).toBe(false);
  });
});

// Only the Admin builds the pull list (schedule, pullers, line details).
// The Sales Manager and Salesperson add, remove and regenerate too.
describe("pull list access", () => {
  const manager = as(people.manager, "sales_manager");
  const lineNamed = (list: PullList, name: string) => list.lists.flatMap((g) => g.lines).find((l) => l.name === name)!;

  it("gives the Admin every tool and a Sales Manager the edit tools on every list", async () => {
    const { event } = await planned();
    const own = await pullList(event.id);
    expect(own.can).toEqual({ manage: true, edit: true, add: true, check: true });
    expect(own.lists.flatMap((g) => g.lines).every((l) => l.canRemove)).toBe(true);
    const view = await manager.send<PullList>("GET", `/api/events/${event.id}/pull-list`);
    expect(view.can).toEqual({ manage: false, edit: true, add: true, check: true });
    expect(view.lists.map((each) => each.list)).toEqual(["rental", "bar", "misc"]);
    expect(view.lists.flatMap((g) => g.lines).every((l) => l.canRemove)).toBe(true);
  });

  it("refuses a Sales Manager the Admin's actions (403) and changes nothing", async () => {
    const { event } = await planned();
    await setPullers(event.id, "rental", [people.manager]);
    await setPullers(event.id, "misc", [people.manager]);
    const path = `/api/events/${event.id}/pull-list`;
    const before = await pullList(event.id);
    const chair = lineNamed(before, "Gold chair");
    await admin.send<PullList>("POST", `${path}/lines`, { list: "misc", name: "Synthetic urn" }, 201);
    const refused: [string, string, unknown][] = [
      ["PUT", `${path}/pullers`, { list: "rental", userIds: [people.manager] }],
      ["PUT", `${path}/schedule`, { date: "2026-12-10", time: "09:30" }],
      ["PATCH", `${path}/lines/${chair.id}`, { quantity: 99 }],
      ["PATCH", `${path}/lines/${chair.id}`, { notes: "changed" }],
      ["PATCH", `${path}/lines/${chair.id}`, { list: "misc" }],
      ["POST", `${path}/lines`, { list: "misc", name: "Rug", unload: "Bar" }],
      ["POST", `${path}/lines`, { list: "misc", name: "Rug", setupDay: true }],
    ];
    for (const [method, url, body] of refused)
      expect((await manager.call(method, url, body)).status, `${method} ${url} ${JSON.stringify(body)}`).toBe(403);
    const after = await pullList(event.id);
    expect(lineNamed(after, "Gold chair")).toMatchObject({ quantity: chair.quantity, notes: chair.notes, list: chair.list });
    expect(after.lists.map((each) => each.pullers)).toEqual(before.lists.map((each) => each.pullers));
    expect(after.scheduledAt).toBeNull();
    expect(names(after).some((name) => name.includes("Rug"))).toBe(false);
    expect(names(after)).toContain("misc:Synthetic urn:null");
  });
});

// Anyone else sees and works on only the lists they pull; the Admin
// (and, the Sales Manager and Salesperson) on every list.
describe("pull list pullers' access", () => {
  const manager = as(people.manager, "sales_manager");
  const lists = (list: PullList) => list.lists.map((each) => each.list);

  it("sends a puller only the lists they pull, and editors all three", async () => {
    const { event } = await planned();
    await staffOn(event.id, people.crew);
    const path = `/api/events/${event.id}/pull-list`;
    expect(lists(await crew.send<PullList>("GET", path))).toEqual([]);
    await setPullers(event.id, "bar", [people.crew]);
    const view = await crew.send<PullList>("GET", path);
    expect(lists(view)).toEqual(["bar"]);
    expect(view.tbdCount).toBe(0);
    expect(lists(await sam.send<PullList>("GET", path))).toEqual(["rental", "bar", "misc"]);
    expect(lists(await manager.send<PullList>("GET", path))).toEqual(["rental", "bar", "misc"]);
    expect(lists(await pullList(event.id))).toEqual(["rental", "bar", "misc"]);
  });

  it("refuses a non-puller's check (403) and lets the puller check off lines on their own list", async () => {
    const { event } = await planned();
    await staffOn(event.id, people.crew);
    const path = `/api/events/${event.id}/pull-list`;
    const chair = (await pullList(event.id)).lists.flatMap((g) => g.lines).find((l) => l.name === "Gold chair")!;
    expect(chair.list).toBe("rental");
    await setPullers(event.id, "bar", [people.crew]);
    expect((await crew.call("POST", `${path}/lines/${chair.id}/status`, { status: "pulled" })).status).toBe(403);
    const [row] = await db.select().from(schema.pullListLines).where(eq(schema.pullListLines.id, chair.id));
    expect(row.status).toBe("to_pull");
    const added = await admin.send<PullList>("POST", `${path}/lines`, { list: "bar", name: "Synthetic ice bins", quantity: 2 }, 201);
    const bins = added.lists.flatMap((g) => g.lines).find((l) => l.name === "Synthetic ice bins")!;
    const checked = await crew.send<PullLine>("POST", `${path}/lines/${bins.id}/status`, { status: "pulled" });
    expect(checked).toMatchObject({ id: bins.id, status: "pulled" });
    // The Admin and the Salesperson work on every list without being pullers.
    await admin.send("POST", `${path}/lines/${chair.id}/status`, { status: "pulled" });
    await sam.send("POST", `${path}/lines/${chair.id}/status`, { status: "to_pull" });
  });

  it("shows pull entries in Production only to the Admin and that list's pullers", async () => {
    const { event } = await planned();
    await admin.send("PUT", `/api/events/${event.id}/pull-list/schedule`, { date: "2026-12-10", time: "09:30" });
    await setPullers(event.id, "rental", [people.manager]);
    const pulls = async (who: ReturnType<typeof as>) => {
      const response = await who.call("GET", `/api/production/events/${event.id}`);
      if (response.status !== 200) return [];
      return ((await response.json()) as { items: { type: string }[] }).items.filter((item) => item.type === "pull");
    };
    expect((await pulls(admin)).length).toBeGreaterThan(0);
    expect((await pulls(manager)).length).toBeGreaterThan(0);
    await setPullers(event.id, "rental", []);
    expect(await pulls(manager)).toEqual([]);
  });
});

// The Rental, Bar and Misc Pull Lists. Lines move between lists; a
// list the event doesn't have is left off the BEO; Bar takes Bar Inventory items.
describe("pull lists", () => {
  const lineNamed = (list: PullList, name: string) => list.lists.flatMap((g) => g.lines).find((l) => l.name === name)!;

  it("moves a line to another list, keeps it there on regenerate, and leaves a removed list off the BEO", async () => {
    const { event } = await planned();
    const path = `/api/events/${event.id}/pull-list`;
    const list = await pullList(event.id);
    expect(list.lists.map((each) => [each.list, each.label, each.hidden])).toEqual([
      ["rental", "Rental Pull List", false], ["bar", "Bar Pull List", false], ["misc", "Misc Pull List", false],
    ]);
    const glass = lineNamed(list, "Coupe glass");
    // The edit answers with that line.
    expect((await admin.send<PullLine>("PATCH", `${path}/lines/${glass.id}`, { list: "bar" })).list).toBe("bar");
    expect(lineNamed(await pullList(event.id), "Coupe glass").list).toBe("bar");
    await admin.send("POST", `${path}/regenerate`, {});
    expect(lineNamed(await pullList(event.id), "Coupe glass").list).toBe("bar");

    // An event has all three lists by default; removed from this event, Bar and Misc leave the BEO.
    for (const tab of ["bar", "misc"]) await admin.send("PUT", `/api/events/${event.id}/tabs/${tab}`, { on: false });
    let beo = await admin.send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.equipment.groups.map((g) => g.label)).toEqual(["Rental Pull List"]);
    expect((beo.content.pullLists ?? []).flatMap((p) => p.lines).some((l) => l.name === "Coupe glass")).toBe(false);
    // Back on this event, the Bar Pull List is on the BEO.
    await admin.send("PUT", `/api/events/${event.id}/tabs/bar`, { on: true });
    beo = await admin.send<BeoView>("GET", `/api/events/${event.id}/beo`);
    expect(beo.content.equipment.groups.map((g) => g.label)).toEqual(["Rental Pull List", "Bar Pull List"]);
    expect((beo.content.pullLists ?? []).flatMap((p) => p.lines).some((l) => l.name === "Coupe glass")).toBe(true);
  });

  it("takes Bar Inventory items on the Bar Pull List only, and keeps them there", async () => {
    const { event } = await planned();
    const path = `/api/events/${event.id}/pull-list`;
    const [vodka] = await insertItems(db, { kind: "consumable", subtype: "bar", name: "Synthetic vodka", unit: "bottle" });
    expect((await admin.call("POST", `${path}/lines`, { list: "rental", itemId: vodka.id, quantity: 2 })).status).toBe(400);
    const list = await admin.send<PullList>("POST", `${path}/lines`, { list: "bar", itemId: vodka.id, quantity: 2 }, 201);
    const line = lineNamed(list, "Synthetic vodka");
    expect(line).toMatchObject({ list: "bar", itemId: vodka.id, quantity: 2 });
    expect((await admin.call("PATCH", `${path}/lines/${line.id}`, { list: "misc" })).status).toBe(400);
    expect((await admin.call("POST", `${path}/lines`, { list: "nope", name: "Thing" })).status).toBe(400);
  });
});

describe("kitchen menu", () => {
  it("edits quantities, sets when food leaves the kitchen, and lists kitchen tasks", async () => {
    const { event } = await planned();
    const line = (await kitchen(event.id)).courses[0].lines[0];
    const edited = await admin.send<KitchenMenu>("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { plannedQuantity: 60 });
    expect(edited.courses[0].lines[0]).toMatchObject({ plannedQuantity: 60, edited: true });
    const timed = await admin.send<KitchenMenu>("PUT", `/api/events/${event.id}/kitchen-menu/times`, { leavesKitchenTime: "16:00" });
    expect(timed.leavesKitchenTime).toBe("16:00");
    const [task] = await db.insert(schema.tasks).values({ title: "Braise short rib", type: "kitchen", eventId: event.id }).returning();
    await db.insert(schema.taskAssignees).values({ taskId: task.id, userId: people.admin });
    const menu = await kitchen(event.id);
    expect(menu.tasks).toHaveLength(1);
    expect(menu.tasks[0]).toMatchObject({ title: "Braise short rib" });
    expect(menu.canAssign).toBe(true);
  });

  it("names the dish in its Production row", async () => {
    const { event } = await planned();
    const list = await admin.send<{ items: { id: string; title: string }[] }>("GET", `/api/production/events/${event.id}`);
    const dishes = list.items.filter((item) => item.id.startsWith("dish:"));
    expect(dishes.length).toBeGreaterThan(0);
    expect(dishes.map((item) => item.title)).toContain("Set quantity: Short rib");
    expect(list.items.some((item) => item.title === "Set dish quantity")).toBe(false);
  });

  it("keeps an edited quantity when regenerating, and restores it on request", async () => {
    const { event } = await planned();
    const line = (await kitchen(event.id)).courses[0].lines[0];
    await admin.send("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { plannedQuantity: 60 });
    await admin.send("POST", `/api/events/${event.id}/kitchen-menu/regenerate`, {});
    expect((await kitchen(event.id)).courses[0].lines[0].plannedQuantity).toBe(60);
    await admin.send("POST", `/api/events/${event.id}/kitchen-menu/regenerate`, { discardEdits: true });
    expect((await kitchen(event.id)).courses[0].lines[0].plannedQuantity).toBe(80);
  });
});

describe("event ingredient requirements", () => {
  it("scales 120 servings to 12 chicken breasts and recomputes after an edit", async () => {
    const { event, dish } = await seed();
    await db.update(schema.events).set({ guestCount: 120 }).where(eq(schema.events.id, event.id));
    await db.update(schema.recipes).set({ yieldServings: 10 }).where(eq(schema.recipes.id, dish.id));
    const [chicken] = await insertItems(db, { kind: "consumable", subtype: "ingredient", name: "Chicken breast", unit: "each" });
    made.items.push(chicken.id);
    await db.insert(schema.inventoryConsumableDetails).values({ itemId: chicken.id, purchaseUnit: "each" });
    await db.insert(schema.recipeLines).values({ recipeId: dish.id, itemId: chicken.id, quantity: 1, unit: "each" });
    await close(event.id);
    await runJobs();
    const line = (await kitchen(event.id)).courses[0].lines[0];
    expect(line.plannedQuantity).toBe(120);
    const menu = async () => db.select().from(schema.eventRequirements).where(and(eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "menu"), isNull(schema.eventRequirements.archivedAt)));
    expect((await menu())[0].quantity).toBe(12);
    await admin.send("PUT", `/api/events/${event.id}/requirements`, { lines: [{ itemId: chicken.id, quantity: 2 }] });
    await admin.send("PATCH", `/api/events/${event.id}/kitchen-menu/lines/${line.id}`, { plannedQuantity: 60 });
    expect((await menu())[0].quantity).toBe(6);
    const manual = await db.select().from(schema.eventRequirements).where(and(eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "manual"), isNull(schema.eventRequirements.archivedAt)));
    expect(manual[0].quantity).toBe(2);
    await runJobs();
    const [allocation] = await db.select().from(schema.consumableAllocations).where(and(eq(schema.consumableAllocations.eventId, event.id), eq(schema.consumableAllocations.itemId, chicken.id)));
    expect(allocation.required).toBe(8);
    expect(allocation.shortage).toBe(8);
    await admin.send("PUT", `/api/events/${event.id}/requirements`, { lines: [] });
    expect((await menu())[0].quantity).toBe(6);
    const remainingManual = await db.select().from(schema.eventRequirements).where(and(
      eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "manual"),
      isNull(schema.eventRequirements.archivedAt),
    ));
    expect(remainingManual).toHaveLength(0);
    await runJobs();
    const [after] = await db.select().from(schema.consumableAllocations).where(and(eq(schema.consumableAllocations.eventId, event.id), eq(schema.consumableAllocations.itemId, chicken.id)));
    expect(after.required).toBe(6);
  });

  it("flags a dish without a yield and leaves it out of requirements", async () => {
    const { event } = await planned();
    expect((await kitchen(event.id)).courses[0].lines[0].scalable).toBe(false);
    const rows = await db.select().from(schema.eventRequirements).where(and(eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "menu")));
    expect(rows).toHaveLength(0);
  });
});

describe("event supply requirements", () => {
  it("turns a per-guest service include into 120 of each supply", async () => {
    const { event, proposal, data } = await seed();
    await db.update(schema.events).set({ guestCount: 120 }).where(eq(schema.events.id, event.id));
    const [fork, spoon, service, napkin] = await insertItems(db, [
      { kind: "consumable", subtype: "supply", name: "Plastic fork" },
      { kind: "consumable", subtype: "supply", name: "Plastic spoon" },
      { kind: "service", name: "Full Plasticware Package" },
      { kind: "consumable", subtype: "supply", name: "Napkin", ratioQuantity: 2, ratioBasis: "per_guest" },
    ]);
    made.items.push(fork.id, spoon.id, service.id, napkin.id);
    await db.insert(schema.inventoryConsumableDetails).values([
      { itemId: fork.id, purchaseUnit: "each" }, { itemId: spoon.id, purchaseUnit: "each" },
      { itemId: napkin.id, purchaseUnit: "each" },
    ]);
    await db.insert(schema.inventoryServiceDetails).values({ itemId: service.id,
      includes: [{ itemId: fork.id, quantity: 1, basis: "per_guest" }, { itemId: spoon.id, quantity: 1, basis: "per_guest" }] });
    await db.update(schema.proposalMappings).set({ data: { ...data, lines: [...data.lines, {
      id: "L6", kind: "service", section: "Service", name: service.name, notes: "", quantity: 1,
      sourceBlockId: null, catalogId: service.id, notTracked: false,
    }, {
      id: "L7", kind: "supply", section: "Supplies", name: napkin.name, notes: "", quantity: null,
      sourceBlockId: null, catalogId: napkin.id, notTracked: false,
    }] } }).where(eq(schema.proposalMappings.proposalId, proposal.id));
    await close(event.id);
    await runJobs();
    const rows = await db.select().from(schema.eventRequirements).where(and(
      eq(schema.eventRequirements.eventId, event.id), eq(schema.eventRequirements.source, "supply"),
      isNull(schema.eventRequirements.archivedAt),
    ));
    expect(rows.map((row) => row.quantity).sort((a, b) => a - b)).toEqual([120, 120, 240]);
    const pull = await pullList(event.id);
    expect(pull.lists.flatMap((group) => group.lines).find((line) => line.name === "Napkin"))
      .toMatchObject({ quantity: 240, list: "misc" });
  });
});

describe("vendor rental requests", () => {
  it("groups vendor holds and stores status and delivery details without pricing", async () => {
    const { event, chair, glass } = await seed();
    const [vendor] = await db.insert(schema.vendors).values({ name: "Atlas Rentals", type: "rental_vendor" }).returning();
    made.vendors.push(vendor.id);
    await db.update(schema.inventoryRentalDetails).set({ vendorId: vendor.id })
      .where(inArray(schema.inventoryRentalDetails.itemId, [chair.id, glass.id]));
    await admin.send("POST", `/api/events/${event.id}/reservations`, { itemId: chair.id, quantity: 20 }, 201);
    await admin.send("POST", `/api/events/${event.id}/reservations`, { itemId: glass.id, quantity: 40 }, 201);
    const path = `/api/events/${event.id}/rental-requests`;
    const initial = await admin.send<{ vendorId: string; lines: { name: string }[]; status: string }[]>("GET", path);
    expect(initial).toHaveLength(1);
    expect(initial[0].lines.map((line) => line.name).sort()).toEqual(["Coupe glass", "Gold chair"]);
    const saved = await admin.send<{ status: string; details: string }[]>("PUT", `${path}/${vendor.id}`,
      { status: "sent", method: "delivery", details: "Dock at 9 am" });
    expect(saved[0]).toMatchObject({ status: "sent", details: "Dock at 9 am" });
    expect(JSON.stringify(saved)).not.toMatch(/priceCents|vendorCostCents/);
  });
});
