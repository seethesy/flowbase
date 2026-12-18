import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { TaskTemplate, TemplateBackfill } from "../../../shared/tasks";
import { addLocalDays, businessToday } from "../../../shared/time";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import { createLead } from "../../../worker/records/leads/leads";

// Automatic tasks: task templates that add themselves to booked events by event
// type, each task going to its item's assignee, and the back-fill to upcoming
// booked events, through the real API, jobs and database.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;

const people = {
  admin: "c8750000-0000-4000-8000-000000000001",
  sam: "c8750000-0000-4000-8000-000000000002",
  rae: "c8750000-0000-4000-8000-000000000003",
  casey: "c8750000-0000-4000-8000-000000000004",
};
const roles: Record<keyof typeof people, Role> = { admin: "admin", sam: "salesperson", rae: "salesperson", casey: "staff" };
const signedInAs = (who: keyof typeof people) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId: people[who], role: roles[who], employmentType: "full_time" }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = method === "POST" ? 201 : 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (response.status === 204 ? null : await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const casey = signedInAs("casey");

let registry: JobRegistry;
// Runs the queued preparation steps (the production_tasks step adds the tasks).
const drain = async () => {
  for (let i = 0; i < 30; i += 1)
    if (!(await runDueJobs(db, registry, { env })).claimed) return;
};

const tables = sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, task_views, task_template_items, task_templates, task_comments, task_checklist_items, task_assignees, task_managers, tasks, sop_versions, sops, notifications, notification_preferences, settings, event_staff_slots, event_shifts, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(Object.entries(people).map(([name, id], i) => ({
    id, email: `${name}@automatic-tasks.example`, name: `Synthetic ${name}`, role: roles[name as keyof typeof people],
    mobile: `20255594${i}`, status: "active" as const,
  })));
  registry = createJobRegistry({ emailProvider: () => undefined });
  clientId = "";
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

// Dated a month ahead, so the back-fill counts it as upcoming.
const ahead = (days = 30) => addLocalDays(businessToday(), days);
let clientId = "";
const clientEvent = async (body: Record<string, unknown> = {}) => {
  if (!clientId)
    clientId = (await admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] })).id;
  return admin.send<FlowEvent>("POST", "/api/events", {
    title: "Garden party", date: ahead(), startTime: "18:00", endTime: "23:00", clientId, eventType: "Corporate", ...body,
  });
};
// Booked from New event: created in Preparation, its preparation steps run.
const booked = async (body: Record<string, unknown> = {}) => {
  const event = await clientEvent({ status: "preparation", ...body });
  await drain();
  return event;
};
// Created with no status: an internal event starts Scheduled (stored Preparation).
const internalEvent = async () => {
  const event = await admin.send<FlowEvent>("POST", "/api/events", {
    title: "Staff training", date: ahead(), startTime: "09:00", eventType: "Internal",
  });
  await drain();
  return event;
};
// The Edit save: the event's own fields with the changes.
const save = async (id: string, changes: Record<string, unknown>) => {
  const event = await admin.send<FlowEvent>("GET", `/api/events/${id}`);
  return admin.send<FlowEvent>("PUT", `/api/events/${id}`, {
    title: event.title, date: event.date, startTime: event.startTime, endTime: event.endTime,
    clientId: event.client?.id ?? null, pocContactId: event.pocContactId, eventType: event.eventType,
    ...changes, updatedAt: event.updatedAt,
  });
};

const item = (title: string, extra: Record<string, unknown> = {}) => ({ title, offsetDays: -2, time: "10:00", ...extra });
const newTemplate = (name: string, body: Record<string, unknown>) =>
  admin.send<TaskTemplate>("POST", "/api/tasks/templates", { name, items: [item(`${name} task`)], ...body });
const taskTitles = async (eventId: string) =>
  (await db.select({ title: schema.tasks.title }).from(schema.tasks)
    .where(eq(schema.tasks.eventId, eventId)).orderBy(asc(schema.tasks.title))).map((row) => row.title);
const assigneesOf = async (eventId: string, title: string) => {
  const [task] = await db.select({ id: schema.tasks.id }).from(schema.tasks)
    .where(and(eq(schema.tasks.eventId, eventId), eq(schema.tasks.title, title)));
  return (await db.select({ userId: schema.taskAssignees.userId }).from(schema.taskAssignees)
    .where(eq(schema.taskAssignees.taskId, task.id))).map((row) => row.userId).sort();
};

describe("which events a template adds itself to", () => {
  it("adds an All events template to a client event when it is booked, and not to an internal event", async () => {
    await newTemplate("Confirm details", { autoAdd: "all" });
    const party = await booked();
    expect(await taskTitles(party.id)).toEqual(["Confirm details task"]);
    const training = await internalEvent();
    expect(training).toMatchObject({ internal: true, status: "preparation" });
    expect(await taskTitles(training.id)).toEqual([]);
  });

  it("adds a template listing Internal to an internal event when it is created", async () => {
    await newTemplate("Book the room", { autoAdd: "types", autoEventTypes: ["Internal"] });
    const training = await internalEvent();
    expect(await taskTitles(training.id)).toEqual(["Book the room task"]);
    expect(await taskTitles((await booked()).id)).toEqual([]);
  });

  it("adds a Wedding template once when a booked event becomes a Wedding, and takes nothing away after", async () => {
    await newTemplate("Wedding prep", { autoAdd: "types", autoEventTypes: ["Wedding"] });
    await newTemplate("Every event", { autoAdd: "all" });
    const party = await booked({ eventType: "Corporate" });
    expect(await taskTitles(party.id)).toEqual(["Every event task"]);
    await save(party.id, { eventType: "Wedding" });
    expect(await taskTitles(party.id)).toEqual(["Every event task", "Wedding prep task"]);
    await save(party.id, { eventType: "Corporate" });
    expect(await taskTitles(party.id)).toEqual(["Every event task", "Wedding prep task"]);
    await save(party.id, { eventType: "Wedding" });
    expect(await taskTitles(party.id)).toEqual(["Every event task", "Wedding prep task"]);
  });

  it("keeps an Off template for adding by hand", async () => {
    await newTemplate("By hand", { autoAdd: "off" });
    expect(await taskTitles((await booked()).id)).toEqual([]);
  });

  it("never adds automatic tasks to a lead", async () => {
    await newTemplate("Every event", { autoAdd: "all" });
    const wedding = await newTemplate("Wedding prep", { autoAdd: "types", autoEventTypes: ["Wedding"] });
    const lead = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "bark-875-1", name: "Person 1",
      email: "person1@example.com", phone: "", eventDate: ahead(),
    });
    await admin.send("PUT", `/api/leads/${lead.id}`, { eventType: "Wedding" });
    await drain();
    expect(await taskTitles(lead.id)).toEqual([]);
    expect(await admin.send<TemplateBackfill>("GET", `/api/tasks/templates/${wedding.id}/backfill`)).toEqual({ events: 0, tasks: 0 });
  });
});

describe("who gets each task", () => {
  it("gives an Event's salespeople item to every salesperson on the event, and to nobody on an event with none", async () => {
    await newTemplate("Call the client", {
      autoAdd: "all",
      items: [item("Call the client", { assignTo: "salespeople" }), item("Set up", { assignTo: "person", assigneeId: people.casey })],
    });
    const two = await booked({ salespeopleIds: [people.sam, people.rae] });
    expect(await assigneesOf(two.id, "Call the client")).toEqual([people.sam, people.rae].sort());
    expect(await assigneesOf(two.id, "Set up")).toEqual([people.casey]);
    const none = await booked({ salespeopleIds: [] });
    expect(await assigneesOf(none.id, "Call the client")).toEqual([]);
  });

  it("gives a named person's item to nobody once they are no longer active, and refuses an inactive person on save", async () => {
    await newTemplate("Set up", { autoAdd: "all", items: [item("Set up", { assignTo: "person", assigneeId: people.casey })] });
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.casey));
    const party = await booked();
    expect(await assigneesOf(party.id, "Set up")).toEqual([]);
    const refused = await admin.call("POST", "/api/tasks/templates", {
      name: "Other", items: [item("Other", { assignTo: "person", assigneeId: people.casey })],
    });
    expect(refused.status).toBe(400);
  });

  it("keeps the assignee choice per item", async () => {
    const template = await newTemplate("Mixed", {
      items: [item("One"), item("Two", { assignTo: "salespeople" }), item("Three", { assignTo: "person", assigneeId: people.sam })],
    });
    expect(template.items.map((entry) => [entry.assignTo, entry.assigneeId])).toEqual([
      ["nobody", null], ["salespeople", null], ["person", people.sam],
    ]);
  });
});

describe("adding to events already booked", () => {
  it("previews the events and tasks, adds nothing, then adds exactly those, and nothing on a second run", async () => {
    const wedding1 = await booked({ eventType: "Wedding" });
    const wedding2 = await booked({ eventType: "Wedding", title: "Second wedding" });
    const corporate = await booked({ eventType: "Corporate" });
    // Past and archived weddings are left out.
    const past = await booked({ eventType: "Wedding", date: addLocalDays(businessToday(), -3) });
    const archived = await booked({ eventType: "Wedding", title: "Archived wedding" });
    await db.update(schema.events).set({ archivedAt: new Date() }).where(eq(schema.events.id, archived.id));
    const template = await newTemplate("Wedding prep", {
      autoAdd: "types", autoEventTypes: ["wedding"], items: [item("Order flowers"), item("Confirm cake")],
    });
    const before = await db.select().from(schema.tasks);
    const preview = await admin.send<TemplateBackfill>("GET", `/api/tasks/templates/${template.id}/backfill`);
    expect(preview).toEqual({ events: 2, tasks: 4 });
    expect(await db.select().from(schema.tasks)).toHaveLength(before.length);
    expect(await admin.send<TemplateBackfill>("POST", `/api/tasks/templates/${template.id}/backfill`, undefined, 200)).toEqual(preview);
    expect(await taskTitles(wedding1.id)).toEqual(["Confirm cake", "Order flowers"]);
    expect(await taskTitles(wedding2.id)).toEqual(["Confirm cake", "Order flowers"]);
    for (const other of [corporate, past, archived]) expect(await taskTitles(other.id)).toEqual([]);
    expect(await admin.send<TemplateBackfill>("POST", `/api/tasks/templates/${template.id}/backfill`, undefined, 200)).toEqual({ events: 0, tasks: 0 });
  });

  it("needs tasks.templates", async () => {
    const template = await newTemplate("Every event", { autoAdd: "all" });
    expect((await casey.call("GET", `/api/tasks/templates/${template.id}/backfill`)).status).toBe(403);
    expect((await casey.call("POST", `/api/tasks/templates/${template.id}/backfill`)).status).toBe(403);
  });
});

describe("moving today's templates", () => {
  const migration = readFileSync("drizzle/0202_flow_875_automatic_tasks_data.sql", "utf8");

  it("turns an Event type match into These event types, an offering-only match into All events, and leaves the rest Off", async () => {
    const wedding = await newTemplate("Wedding match", {});
    const offering = await newTemplate("Line match", { matchLineKind: "menu" });
    const manual = await newTemplate("No match", {});
    // The column the migration reads, as it was before it was dropped.
    await client.unsafe(`ALTER TABLE "task_templates" ADD COLUMN "match_event_type" text`);
    try {
      await client.unsafe(`UPDATE "task_templates" SET "match_event_type" = 'Wedding' WHERE "id" = '${wedding.id}'`);
      await client.unsafe(migration);
      const rows = await db.select({ id: schema.taskTemplates.id, autoAdd: schema.taskTemplates.autoAdd, types: schema.taskTemplates.autoEventTypes })
        .from(schema.taskTemplates).where(inArray(schema.taskTemplates.id, [wedding.id, offering.id, manual.id]));
      const byId = new Map(rows.map((row) => [row.id, row]));
      expect(byId.get(wedding.id)).toMatchObject({ autoAdd: "types", types: ["Wedding"] });
      expect(byId.get(offering.id)).toMatchObject({ autoAdd: "all", types: [] });
      expect(byId.get(manual.id)).toMatchObject({ autoAdd: "off", types: [] });
    } finally {
      await client.unsafe(`ALTER TABLE "task_templates" DROP COLUMN "match_event_type"`);
    }
  });
});
