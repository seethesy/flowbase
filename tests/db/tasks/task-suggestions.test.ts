import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { readFileSync } from "node:fs";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { TaskCreateManyResult, TaskSuggestions, TaskTemplate } from "../../../shared/tasks";
import { richTextPlain } from "../../../shared/rich-text-plain";
import { addLocalDays, businessToday } from "../../../shared/time";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import { createLead } from "../../../worker/records/leads/leads";
import { proposalMappingSchema } from "../../../shared/proposal-mapping";
import { insertItems } from "../../fixtures/inventory-tables";
import { leadOfEvent } from "../lead-of-event";

// Suggested tasks: task templates never add tasks by themselves; their
// Suggest for rule decides which events they are suggested for (Generate
// tasks), and several tasks are created in one request without duplicates,
// through the real API, jobs and database.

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
const roles: Record<keyof typeof people, Role> = { admin: "admin", sam: "salesperson", rae: "salesperson", casey: "part_time_staff" };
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
// Runs the queued preparation steps.
const drain = async () => {
  for (let i = 0; i < 30; i += 1)
    if (!(await runDueJobs(db, registry, { env })).claimed) return;
};

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, task_views, task_create_requests, task_template_items, task_templates, task_comments, task_checklist_items, task_assignees, task_managers, tasks, sop_versions, sops, notifications, notification_preferences, settings, event_staff_slots, event_shifts, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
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

// Dated a month ahead.
const ahead = (days = 30) => addLocalDays(businessToday(), days);
let clientId = "";
const clientEvent = async (body: Record<string, unknown> = {}) => {
  if (!clientId)
    clientId = (await admin.send<Client>("POST", "/api/clients", { name: "Juniper & Co.", kind: "organization", contacts: [] })).id;
  return admin.send<FlowEvent>("POST", "/api/events", {
    title: "Garden party", date: ahead(), startTime: "18:00", endTime: "23:00", clientId, eventType: "Corporate", ...body,
  });
};
// Booked from New event: created Confirmed, its preparation steps run.
const booked = async (body: Record<string, unknown> = {}) => {
  const event = await clientEvent({ status: "preparation", ...body });
  await drain();
  return event;
};
// Created with no status: an internal event starts Confirmed.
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
const suggestionsFor = (eventId: string, as = admin) =>
  as.send<TaskSuggestions>("GET", `/api/tasks/suggestions?eventId=${eventId}`);
const suggestedTitles = async (eventId: string) =>
  (await suggestionsFor(eventId)).groups.flatMap((group) => group.suggestions.map((each) => each.title));
const createMany = (rows: Record<string, unknown>[], requestId: string = crypto.randomUUID(), as = admin) =>
  as.send<TaskCreateManyResult>("POST", "/api/tasks/many", { requestId, rows }, 200);
// The suggestions as create-many rows, as Generate tasks sends them.
const rowsOf = (suggestions: TaskSuggestions, titles?: string[]) =>
  suggestions.groups.flatMap((group) => group.suggestions)
    .filter((each) => !titles || titles.includes(each.title))
    .map((each) => ({ title: each.title, notes: each.notes, dueAt: each.dueAt, assigneeIds: each.assignees.map((person) => person.id),
      eventId: suggestions.eventId, templateItemId: each.templateItemId }));
const sixItems = ["Book florist", "Confirm cake", "Order linens", "Print menus", "Seat plan", "Send timeline"].map((title) => item(title));

describe("templates never add tasks by themselves", () => {
  it("makes no tasks when an event is booked, made internal or changes type", async () => {
    await newTemplate("Every event", { autoAdd: "all" });
    await newTemplate("Wedding prep", { autoAdd: "types", autoEventTypes: ["Wedding"] });
    await newTemplate("Book the room", { autoAdd: "types", autoEventTypes: ["Internal"] });
    const party = await booked({ eventType: "Corporate" });
    expect(await taskTitles(party.id)).toEqual([]);
    await save(party.id, { eventType: "Wedding" });
    await drain();
    expect(await taskTitles(party.id)).toEqual([]);
    const training = await internalEvent();
    expect(await taskTitles(training.id)).toEqual([]);
    // The preparation steps no longer include making tasks.
    const steps = await db.select({ step: schema.eventPlanningSteps.step }).from(schema.eventPlanningSteps)
      .where(eq(schema.eventPlanningSteps.eventId, party.id));
    expect(steps.map((row) => row.step)).not.toContain("production_tasks");
  });

  it("has no back-fill or apply-template endpoints", async () => {
    const template = await newTemplate("Every event", { autoAdd: "all" });
    const party = await clientEvent();
    expect((await admin.call("GET", `/api/tasks/templates/${template.id}/backfill`)).status).toBe(404);
    expect((await admin.call("POST", `/api/tasks/templates/${template.id}/backfill`)).status).toBe(404);
    expect((await admin.call("POST", `/api/tasks/templates/${template.id}/apply`, { eventId: party.id })).status).toBe(404);
  });
});

describe("which events a template is suggested for", () => {
  it("suggests from the moment the event exists, at Pending, Confirmed and Finished", async () => {
    await newTemplate("Every event", { autoAdd: "all" });
    // An event made by a lead reaching Closing starts at Pending.
    const pending = await clientEvent();
    await db.update(schema.events).set({ status: "pending" }).where(eq(schema.events.id, pending.id));
    expect(await suggestedTitles(pending.id)).toEqual(["Every event task"]);
    const prepared = await booked({ title: "Prepared" });
    expect(await suggestedTitles(prepared.id)).toEqual(["Every event task"]);
    await db.update(schema.events).set({ status: "finished" }).where(eq(schema.events.id, prepared.id));
    expect(await suggestedTitles(prepared.id)).toEqual(["Every event task"]);
    await db.update(schema.events).set({ status: "canceled" }).where(eq(schema.events.id, prepared.id));
    expect(await suggestedTitles(prepared.id)).toEqual([]);
  });

  it("never suggests an Off template, and a These event types one only for those types", async () => {
    await newTemplate("By hand", { autoAdd: "off" });
    await newTemplate("Wedding prep", { autoAdd: "types", autoEventTypes: ["wedding"] });
    const corporate = await clientEvent({ eventType: "Corporate" });
    const wedding = await clientEvent({ eventType: "Wedding", title: "Wedding" });
    expect(await suggestedTitles(corporate.id)).toEqual([]);
    expect(await suggestedTitles(wedding.id)).toEqual(["Wedding prep task"]);
  });

  it("suggests an All events template for client events, and only a template listing Internal for an internal event", async () => {
    await newTemplate("Confirm details", { autoAdd: "all" });
    await newTemplate("Book the room", { autoAdd: "types", autoEventTypes: ["Internal"] });
    expect(await suggestedTitles((await clientEvent()).id)).toEqual(["Confirm details task"]);
    expect(await suggestedTitles((await internalEvent()).id)).toEqual(["Book the room task"]);
  });

  it("has no suggestions for a lead", async () => {
    await newTemplate("Every event", { autoAdd: "all" });
    const lead = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "bark-suggest-1", name: "Person 1",
      email: "person1@example.com", phone: "", eventDate: ahead(),
    });
    expect((await admin.call("GET", `/api/tasks/suggestions?eventId=${lead.id}`)).status).toBe(404);
    expect((await admin.call("GET", "/api/tasks/suggestions?eventId=not-an-id")).status).toBe(404);
  });

  // The event's lead gets a mapped proposal with one line.
  const mapped = async (event: FlowEvent, line: { kind: string; catalogId: string | null }) => {
    const [proposal] = await db.insert(schema.proposals).values({ leadId: await leadOfEvent(db, event.id), title: "Quote" }).returning();
    const [version] = await db.insert(schema.proposalVersions).values({
      proposalId: proposal.id, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: `p/${proposal.id}.docx`, fileName: "p.docx", contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1 },
    }).returning();
    await db.update(schema.proposals).set({ currentVersionId: version.id }).where(eq(schema.proposals.id, proposal.id));
    await db.insert(schema.proposalMappings).values({ proposalId: proposal.id, versionId: version.id,
      data: proposalMappingSchema.parse({ versionId: version.id, lines: [{ id: "line-1", section: "", name: "Line", ...line }] }) });
  };

  it("suggests only for events whose proposal has the template's offering, or its kind of line", async () => {
    const [bar] = await insertItems(db, { name: "Full bar service", kind: "service", category: "Service" });
    const offered = await booked({ title: "Offered" });
    await mapped(offered, { kind: "service", catalogId: bar.id });
    const fed = await booked({ title: "Fed" });
    await mapped(fed, { kind: "menu", catalogId: null });
    const plain = await booked({ title: "Plain" });
    await newTemplate("Stock the bar", { autoAdd: "all", matchCatalogId: bar.id });
    await newTemplate("Print menus", { autoAdd: "types", autoEventTypes: ["Corporate"], matchLineKind: "menu" });
    expect(await suggestedTitles(offered.id)).toEqual(["Stock the bar task"]);
    expect(await suggestedTitles(fed.id)).toEqual(["Print menus task"]);
    expect(await suggestedTitles(plain.id)).toEqual([]);
  });
});

describe("what a suggestion holds", () => {
  it("lists the items not yet on the event and the template tasks already on it, and counts them", async () => {
    await newTemplate("Wedding prep", { autoAdd: "types", autoEventTypes: ["Wedding"], items: sixItems });
    const wedding = await clientEvent({ eventType: "Wedding" });
    const first = await suggestionsFor(wedding.id);
    expect(first).toMatchObject({ count: 6, templates: 1, alreadyOn: [] });
    expect(first.groups[0]).toMatchObject({ templateName: "Wedding prep" });
    await createMany(rowsOf(first, ["Book florist", "Confirm cake"]));
    const second = await suggestionsFor(wedding.id);
    expect(second.groups[0].suggestions.map((each) => each.title)).toEqual(["Order linens", "Print menus", "Seat plan", "Send timeline"]);
    expect(second.alreadyOn.map((each) => [each.title, each.status, each.templateName]))
      .toEqual([["Book florist", "todo", "Wedding prep"], ["Confirm cake", "todo", "Wedding prep"]]);
    expect(second.count).toBe(4);
    await createMany(rowsOf(second, ["Order linens", "Print menus", "Seat plan"]));
    const third = await suggestionsFor(wedding.id);
    expect(third.count).toBe(1);
    expect(third.groups[0].suggestions.map((each) => each.title)).toEqual(["Send timeline"]);
    expect(third.alreadyOn).toHaveLength(5);
    // A removed task is listed as already on the event and never offered again.
    const [florist] = await db.select().from(schema.tasks).where(eq(schema.tasks.title, "Book florist"));
    await db.update(schema.tasks).set({ archivedAt: new Date() }).where(eq(schema.tasks.id, florist.id));
    const fourth = await suggestionsFor(wedding.id);
    expect(fourth.count).toBe(1);
    expect(fourth.alreadyOn.find((each) => each.title === "Book florist")).toMatchObject({ archived: true });
  });

  it("works out the due date from the event's date, and the SOP link as the notes", async () => {
    await newTemplate("Prep", { autoAdd: "all", sopUrl: "https://example.com/sop", items: [item("Two days before", { offsetDays: -2, time: "10:00" })] });
    const party = await clientEvent({ date: "2027-06-12", startTime: "18:00" });
    const [suggestion] = (await suggestionsFor(party.id)).groups[0].suggestions;
    expect(suggestion).toMatchObject({ notes: "SOP: https://example.com/sop", type: "production" });
    expect(suggestion.dueAt).toBe(new Date("2027-06-10T14:00:00.000Z").toISOString());
  });

  it("suggests an Event's salespeople item for every salesperson on the event, and a named person while active", async () => {
    await newTemplate("Prep", {
      autoAdd: "all",
      items: [item("Call the client", { assignTo: "salespeople" }), item("Set up", { assignTo: "person", assigneeId: people.casey }), item("Decide")],
    });
    const two = await clientEvent({ salespeopleIds: [people.sam, people.rae] });
    const assignees = async (eventId: string) => Object.fromEntries((await suggestionsFor(eventId)).groups[0].suggestions
      .map((each) => [each.title, each.assignees.map((person) => person.id).sort()]));
    expect(await assignees(two.id)).toEqual({ "Call the client": [people.sam, people.rae].sort(), "Set up": [people.casey], Decide: [] });
    await db.update(schema.users).set({ status: "deactivated" }).where(eq(schema.users.id, people.casey));
    expect((await assignees(two.id))["Set up"]).toEqual([]);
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

describe("creating several tasks at once", () => {
  it("creates each row with its values, the template's type, history, the default manager and one notice per assignee", async () => {
    await newTemplate("Prep", { autoAdd: "all", items: [item("Set up", { assignTo: "person", assigneeId: people.casey })] });
    const party = await clientEvent();
    await db.delete(schema.jobs);
    const result = await createMany([
      ...rowsOf(await suggestionsFor(party.id)),
      { title: "Buy ice", notes: "Two bags", dueAt: "2027-01-05T23:59:59.999Z", dueHasTime: false, assigneeIds: [people.sam], eventId: party.id },
      { title: "Free-standing" },
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.created.map((task) => [task.title, task.type, task.eventId])).toEqual([
      ["Set up", "production", party.id], ["Buy ice", "none", party.id], ["Free-standing", "none", null],
    ]);
    const made = await db.select().from(schema.tasks).orderBy(asc(schema.tasks.title));
    const ice = made.find((task) => task.title === "Buy ice")!;
    expect(ice).toMatchObject({ dueHasTime: false, createdBy: people.admin });
    // The row's notes are the task's first Company note.
    const notes = await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.taskId, ice.id));
    expect(notes.map((note) => [note.title, note.space, richTextPlain(note.content)])).toEqual([["Task notes", "company", "Two bags"]]);
    const ids = made.map((task) => task.id);
    const audits = await db.select().from(schema.auditLog).where(inArray(schema.auditLog.entityId, ids));
    expect(audits.map((row) => row.action)).toEqual(["create", "create", "create"]);
    const managers = await db.select().from(schema.taskManagers);
    expect(managers.every((row) => row.userId === people.admin)).toBe(true);
    const notices = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:task.assigned"));
    expect(notices).toHaveLength(2);
  });

  it("belongs a row to a lead", async () => {
    const lead = await createLead(db, {
      channel: "webhook", source: "Bark", sourceLeadId: "bark-many-1", name: "Person 2",
      email: "person2@example.com", phone: "", eventDate: ahead(),
    });
    const result = await createMany([{ title: "Call back", leadId: lead.id }]);
    expect(result.created[0]).toMatchObject({ title: "Call back", leadId: lead.id, eventId: null });
  });

  it("answers the first result when the same request is sent twice, and creates each task once", async () => {
    await newTemplate("Prep", { autoAdd: "all", items: [item("Set up"), item("Clear up")] });
    const party = await clientEvent();
    const rows = [...rowsOf(await suggestionsFor(party.id)), { title: "Buy ice", eventId: party.id }];
    const requestId = crypto.randomUUID();
    const first = await createMany(rows, requestId);
    const again = await createMany(rows, requestId);
    expect(again.created.map((task) => task.id)).toEqual(first.created.map((task) => task.id));
    expect(await taskTitles(party.id)).toEqual(["Buy ice", "Clear up", "Set up"]);
    // Somebody else can't reuse the id.
    expect((await signedInAs("sam").call("POST", "/api/tasks/many", { requestId, rows: [{ title: "Other" }] })).status).toBe(409);
  });

  it("creates nothing when one row is invalid, and names each bad row and field", async () => {
    const party = await clientEvent();
    const response = await admin.call("POST", "/api/tasks/many", { requestId: crypto.randomUUID(), rows: [
      { title: "Fine", eventId: party.id }, { title: "", eventId: party.id }, { title: "Also fine" },
    ] });
    expect(response.status).toBe(400);
    const body = await response.json() as { error: { code: string; message: string }; rows: { row: number; field: string }[] };
    expect(body.error.code).toBe("INVALID_ROWS");
    expect(body.error.message).toContain("Row 2");
    expect(body.rows.map((each) => [each.row, each.field])).toEqual([[1, "title"]]);
    expect(await db.select().from(schema.tasks)).toEqual([]);
    expect((await admin.call("POST", "/api/tasks/many", { requestId: crypto.randomUUID(),
      rows: Array.from({ length: 51 }, (_, index) => ({ title: `Task ${index}` })) })).status).toBe(400);
  });

  it("skips and reports a template item already on the event, also when it is named twice", async () => {
    await newTemplate("Prep", { autoAdd: "all" });
    const party = await clientEvent();
    const rows = rowsOf(await suggestionsFor(party.id));
    await createMany(rows);
    const result = await createMany([...rows, ...rows]);
    expect(result.created).toEqual([]);
    expect(result.skipped).toEqual([
      { row: 0, title: "Prep task", reason: "Already on this event." },
      { row: 1, title: "Prep task", reason: "Already on this event." },
    ]);
    expect(await taskTitles(party.id)).toEqual(["Prep task"]);
  });

  it("creates each template item once when two requests for it arrive at the same moment", async () => {
    await newTemplate("Prep", { autoAdd: "all", items: [item("Set up"), item("Clear up"), item("Load truck")] });
    const party = await clientEvent();
    const rows = rowsOf(await suggestionsFor(party.id));
    const otherClient = postgres(url, { max: 1 });
    const other = drizzle(otherClient, { schema });
    const otherApp = createApp({ withDb: (_env, run) => run(other), resolveActor: async () => ({ userId: people.admin, role: "admin", employmentType: "full_time" }) });
    try {
      const send = (app: ReturnType<typeof createApp>) => app.request("/api/tasks/many", { method: "POST",
        body: JSON.stringify({ requestId: crypto.randomUUID(), rows }), headers: { "Content-Type": "application/json" } }, env);
      const answers = await Promise.all([send(createApp({ withDb, resolveActor: async () => ({ userId: people.admin, role: "admin", employmentType: "full_time" }) })), send(otherApp)]);
      expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
      const results = await Promise.all(answers.map((answer) => answer.json() as Promise<TaskCreateManyResult>));
      expect(results.map((result) => result.created.length).sort()).toEqual([0, 3]);
      expect(results.map((result) => result.skipped.length).sort()).toEqual([0, 3]);
    } finally {
      await otherClient.end();
    }
    expect(await taskTitles(party.id)).toEqual(["Clear up", "Load truck", "Set up"]);
  });

  it("refuses a suggestion whose item was removed from its template, and a row for someone else from a person who can't delegate", async () => {
    const template = await newTemplate("Prep", { autoAdd: "all" });
    const party = await clientEvent();
    const rows = rowsOf(await suggestionsFor(party.id));
    await db.update(schema.taskTemplateItems).set({ archivedAt: new Date() }).where(eq(schema.taskTemplateItems.templateId, template.id));
    const gone = await admin.call("POST", "/api/tasks/many", { requestId: crypto.randomUUID(), rows });
    expect(gone.status).toBe(400);
    expect(((await gone.json()) as { rows: { field: string }[] }).rows[0].field).toBe("templateItemId");
    expect((await casey.call("POST", "/api/tasks/many", { requestId: crypto.randomUUID(), rows: [{ title: "For Sam", assigneeIds: [people.sam] }] })).status).toBe(403);
    expect(await db.select().from(schema.tasks)).toEqual([]);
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
