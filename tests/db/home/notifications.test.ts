import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Bindings } from "../../../worker/bindings";
import type { EmploymentType, Role } from "../../../shared/access";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { EventRoster } from "../../../shared/event-staff";
import type { NotificationInbox, NotificationPreferences } from "../../../shared/notifications";
import { notificationTypes, type NotificationType } from "../../../shared/notifications";
import type { Task } from "../../../shared/tasks";
import { defaultCompanyProfile } from "../../../shared/settings";
import { updateSetting } from "../../../worker/records/settings/settings";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { changeUserEmail } from "../../../worker/records/settings/users";
import { sendScheduleNotices } from "../../../worker/records/staff/schedule";
import { emitDomainEvent, runDueJobs, type JobRegistry } from "../../../worker/jobs/queue";
import { EMAIL_JOB, deliver } from "../../../worker/notifications/fanout";
import { invalidatePolicy } from "../../../worker/records/settings/permissions";
import type { EmailMessage, EmailProvider } from "../../../worker/notifications/email";

// Notifications through the real jobs system and database: fan-out
// from domain events, one notification per recipient even when a job is
// retried, per-type email preferences, and email failures retried
// and logged by the jobs system.

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } } as Bindings;
const cronEnv = { ...env, APP_URL: "https://flowbase.example" } as Bindings;

const people = {
  admin: "c4300000-0000-4000-8000-000000000001",
  manager: "c4300000-0000-4000-8000-000000000002",
  sam: "c4300000-0000-4000-8000-000000000003",
  casey: "c4300000-0000-4000-8000-000000000004",
  drew: "c4300000-0000-4000-8000-000000000005",
  gone: "c4300000-0000-4000-8000-000000000006",
  sue: "c4300000-0000-4000-8000-000000000007",
  eve: "c4300000-0000-4000-8000-000000000008",
};
const directory: [keyof typeof people, Role, EmploymentType][] = [
  ["admin", "admin", "full_time"],
  ["manager", "sales_manager", "full_time"],
  ["sam", "salesperson", "full_time"],
  ["casey", "staff", "full_time"],
  ["drew", "staff", "part_time"],
  ["gone", "staff", "full_time"],
  ["sue", "salesperson", "full_time"],
  ["eve", "software_engineer", "full_time"],
];
const signedInAs = (who: keyof typeof people) => {
  const [, role, employmentType] = directory.find(([name]) => name === who)!;
  const app = createApp({
    withDb,
    resolveActor: async () => ({ userId: people[who], role: employmentType === "part_time" ? "part_time_staff" : role, employmentType }),
  });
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
  const send = async <T>(
    method: string,
    path: string,
    body?: unknown,
    status = method === "POST" && !path.includes("/read") ? 201 : 200,
  ) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { call, send };
};
const admin = signedInAs("admin");
const manager = signedInAs("manager");
const sam = signedInAs("sam");
const casey = signedInAs("casey");
const drew = signedInAs("drew");
const eve = signedInAs("eve");

// A fake email provider: records what it was asked to send, or fails.
const sent: EmailMessage[] = [];
let failSends = false;
const provider: EmailProvider = {
  name: "fake",
  async send(message) {
    if (failSends) throw new Error("Email provider answered 503: try later");
    sent.push(message);
  },
};
let registry: JobRegistry;
// Runs every due job (several batches) at the given time.
const drain = async (now = () => new Date()) => {
  for (let i = 0; i < 20; i += 1)
    if (!(await runDueJobs(db, registry, { now, env: cronEnv })).claimed) return;
};
const notificationsOf = (who: keyof typeof people) =>
  db
    .select()
    .from(schema.notifications)
    .where(eq(schema.notifications.userId, people[who]));
const emailJobs = () =>
  db.select().from(schema.jobs).where(eq(schema.jobs.type, EMAIL_JOB));

const tables = sql`truncate table kitchen_beo_edits, influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, event_financials, event_cost_lines, truck_assignments, event_planning_outputs, pull_list_lines, pull_list_groups, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, sms_outbox, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, notifications, notification_preferences, task_comments, task_checklist_items, task_assignees, task_managers, tasks, settings, event_staff_slots, event_shifts, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs, staff_time_off, staff_usual_weeks, chat_messages, conversation_members, conversations, action_bar_pins, dashboard_layouts, users`;
beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(tables);
  await db.insert(schema.users).values(
    directory.map(([name, role, employmentType], i) => ({
      id: people[name],
      email: `${name}@notify.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role: employmentType === "part_time" ? "part_time_staff" : role,
      mobile: `20255592${i}`,
      status: name === "gone" ? ("deactivated" as const) : ("active" as const),
    })),
  );
  // Delivery tests opt in explicitly; production defaults are covered below.
  await db.insert(schema.notificationPreferences).values(
    Object.values(people).flatMap((userId) => notificationTypes.map((type) => ({ userId, type, email: true, sms: false }))),
  );
  sent.length = 0;
  failSends = false;
  registry = createJobRegistry({ emailProvider: () => provider });
});
afterAll(async () => {
  await db.execute(tables);
  await client.end();
});

const newTask = (body: Record<string, unknown>, as = manager) =>
  as.send<Task>("POST", "/api/tasks", "managerIds" in body || "overseerId" in body ? body : { ...body, managerIds: [] });

describe("fan-out", () => {
  it("notifies each newly assigned person once, not whoever assigned them, with a link to the task", async () => {
    const task = await newTask({
      title: "Prep crudités",
      dueAt: "2026-11-13T20:00:00.000Z",
      assigneeIds: [people.casey, people.drew, people.manager],
    });
    await drain();
    const [forCasey] = await notificationsOf("casey");
    expect(forCasey).toMatchObject({
      type: "task_assigned",
      title: "Task assigned: Prep crudités",
      body: "Due 2026-11-13 15:00",
      link: `/tasks/${task.id}`,
      readAt: null,
    });
    expect(await notificationsOf("drew")).toHaveLength(1);
    expect(await notificationsOf("manager")).toEqual([]);
    // Reassigning tells the person added and the person taken off,
    // and nobody who stayed.
    await manager.send<Task>("PATCH", `/api/tasks/${task.id}`, {
      assigneeIds: [people.casey, people.sam],
    });
    await drain();
    expect(await notificationsOf("casey")).toHaveLength(1);
    expect(await notificationsOf("sam")).toHaveLength(1);
    const forDrew = await notificationsOf("drew");
    expect(forDrew).toHaveLength(2);
    expect(forDrew.map((n) => n.title)).toContain("Task reassigned: Prep crudités");
  });

  it("emails each notification once through the provider, with a link into the app", async () => {
    const task = await newTask({ title: "Order ice", assigneeIds: [people.casey] });
    await drain();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "casey@notify.example",
      subject: "Task assigned: Order ice",
    });
    expect(sent[0].text).toContain(`https://flowbase.example/#/tasks/${task.id}`);
    const [row] = await notificationsOf("casey");
    expect(row.emailedAt).not.toBeNull();
    const [job] = await emailJobs();
    expect(job).toMatchObject({ status: "succeeded", idempotencyKey: `${EMAIL_JOB}:${row.id}` });
    expect(sent[0].idempotencyKey).toBe(job.idempotencyKey);
  });

  it("names the CRM in the next email after its name changes, as the sender and in the text", async () => {
    await newTask({ title: "Order ice", assigneeIds: [people.casey] });
    await drain();
    expect(sent[0].senderName).toBe("Flowbase");
    await updateSetting(db, { userId: people.admin, role: "admin" }, "company", { ...defaultCompanyProfile, crmName: "Harbor CRM" });
    await newTask({ title: "Order lemons", assigneeIds: [people.casey] });
    await drain();
    expect(sent).toHaveLength(2);
    const { senderName, subject, text, html } = sent[1];
    expect(senderName).toBe("Harbor CRM");
    for (const body of [text, html]) expect(body).toContain("Open in Harbor CRM");
    expect([subject, text, html].join("\n").replaceAll(cronEnv.APP_URL!, "")).not.toMatch(/flowbase|ace crm/i);
  });

  it("tells a task's assignees and overseer when it comes due", async () => {
    const task = await newTask({
      title: "Confirm rentals",
      dueAt: "2026-11-02T14:00:00.000Z",
      assigneeIds: [people.casey],
      overseerId: people.admin,
    });
    await drain();
    await db.insert(schema.jobs).values({
      type: "event:task.due",
      payload: { entityId: task.id },
      idempotencyKey: `event:task.due:${task.id}:1`,
      runAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    await drain();
    const due = (await db.select().from(schema.notifications)).filter((n) => n.type === "task_due");
    expect(due.map((n) => n.userId).sort()).toEqual([people.casey, people.admin].sort());
    expect(due[0]).toMatchObject({ title: "Task overdue: Confirm rentals", link: `/tasks/${task.id}` });
  });

  it("tells a person about their shifts once their roles have been quiet for 10 minutes, once", async () => {
    // The cron's notice sweep, 11 minutes from now.
    const sweep = () => sendScheduleNotices(db, new Date(Date.now() + 11 * 60_000));
    const juniper = await sam.send<Client>("POST", "/api/clients", {
      name: "Juniper & Co.",
      kind: "organization",
      contacts: [],
    });
    const gala = await sam.send<FlowEvent>("POST", "/api/events", {
      title: "Autumn gala",
      date: "2099-11-14",
      startTime: "18:00",
      endTime: "23:00",
      clientId: juniper.id,
    });
    const roster = await sam.send<EventRoster>("POST", `/api/events/${gala.id}/shifts`, {
      kind: "event_day",
      date: "2099-11-14",
      startTime: "16:00",
      endTime: "23:30",
    });
    const shiftId = roster.shifts[0].id;
    const withSlot = await sam.send<EventRoster>("POST", `/api/events/${gala.id}/slots`, {
      shiftId,
      position: "Server",
      department: "service",
    });
    const slotId = withSlot.shifts[0].slots[0].id;
    // Nobody is told at once: the sweep waits for 10 quiet minutes.
    await sam.send<EventRoster>("PATCH", `/api/events/${gala.id}/slots/${slotId}`, { assigneeId: people.casey });
    await drain();
    expect(await notificationsOf("casey")).toEqual([]);
    expect(await sendScheduleNotices(db)).toBe(0);
    expect(await sweep()).toBe(1);
    await drain();
    expect(await notificationsOf("casey")).toMatchObject([
      {
        type: "staff_assigned",
        title: "Your schedule changed",
        body: "New: Autumn gala, 2099-11-14, Server, 4PM–11:30PM",
        link: "/staffing/my-schedule",
      },
    ]);
    expect((await casey.call("GET", `/api/events/${gala.id}/roster`)).status).toBe(200);
    // Another sweep with no changes sends nothing.
    expect(await sweep()).toBe(0);
    await drain();
    expect(await notificationsOf("casey")).toHaveLength(1);
    // "Notify removed staff" tells Casey at once; the sweep then tells only Drew.
    await manager.send<EventRoster>("PATCH", `/api/events/${gala.id}/slots/${slotId}`, {
      assigneeId: people.drew,
      notifyRemovedStaff: true,
    });
    await drain();
    expect((await notificationsOf("casey")).filter((row) => row.type === "staff_unassigned")).toHaveLength(1);
    expect(await notificationsOf("drew")).toEqual([]);
    expect(await sweep()).toBe(1);
    await drain();
    expect(await notificationsOf("drew")).toMatchObject([{ type: "staff_assigned", body: "New: Autumn gala, 2099-11-14, Server, 4PM–11:30PM" }]);
    expect(await notificationsOf("casey")).toHaveLength(2);
    // Retrying a notice job cannot create another notification.
    const published = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:event.staff_assigned"));
    for (const job of published) await registry.get(job.type)!(job, { db });
    expect(await notificationsOf("drew")).toHaveLength(1);
    await manager.send<EventRoster>("POST", `/api/events/${gala.id}/slots/${slotId}/archive`, {
      notifyRemovedStaff: true,
    }, 200);
    await drain();
    expect((await notificationsOf("drew")).filter((row) => row.type === "staff_unassigned")).toHaveLength(1);
    expect(await sweep()).toBe(0);
    const denied = await sam.call("POST", `/api/events/${gala.id}/shifts/${shiftId}/archive`, {
      notifyRemovedStaff: true,
    });
    expect(denied.status).toBe(403);
    const forShift = await sam.send<EventRoster>("POST", `/api/events/${gala.id}/slots`, {
      shiftId, position: "Server", department: "service",
    });
    await sam.send<EventRoster>("PATCH", `/api/events/${gala.id}/slots/${forShift.shifts[0].slots[0].id}`, {
      assigneeId: people.drew,
    });
    expect(await sweep()).toBe(1);
    await drain();
    await manager.send<EventRoster>("POST", `/api/events/${gala.id}/shifts/${shiftId}/archive`, {
      notifyRemovedStaff: true,
    }, 200);
    await drain();
    expect((await notificationsOf("drew")).filter((row) => row.type === "staff_unassigned")).toHaveLength(2);
    expect(await sweep()).toBe(0);
  });

  it("notifies only the newly assigned salesperson about a lead", async () => {
    const [lead] = await db.insert(schema.leads).values({
      channel: "manual", source: "Manual", name: "Juniper inquiry",
      createdBy: people.admin, updatedBy: people.admin,
    }).returning();
    await admin.send("POST", `/api/leads/${lead.id}/assign`, {
      assignedSalespersonId: people.sam,
    }, 200);
    await drain();
    expect(await notificationsOf("sam")).toMatchObject([{
      type: "lead_assigned", title: "Lead assigned: Juniper inquiry",
      link: `/leads/${lead.id}`,
    }]);
    await admin.send("POST", `/api/leads/${lead.id}/assign`, {
      assignedSalespersonId: people.sam,
    }, 200);
    await drain();
    expect(await notificationsOf("sam")).toHaveLength(1);
    await admin.send("POST", `/api/leads/${lead.id}/assign`, {
      assignedSalespersonId: people.sue,
    }, 200);
    await drain();
    expect(await notificationsOf("sue")).toHaveLength(1);
    expect(await notificationsOf("sam")).toHaveLength(1);
  });

  it("delivers the generic types from the recipients and message their event names, and skips inactive staff", async () => {
    await db.transaction((tx) =>
      emitDomainEvent(tx, {
        name: "approval.requested",
        entityId: "a7000000-0000-4000-8000-000000000001",
        data: {
          recipientIds: [people.admin, people.manager, people.gone],
          title: "Rental change needs approval",
          body: "Chiavari chairs: 120 → 150",
          link: "/inventory",
        },
      }),
    );
    await drain();
    const rows = await db.select().from(schema.notifications);
    expect(rows.map((row) => row.userId).sort()).toEqual([people.admin, people.manager].sort());
    expect(rows[0]).toMatchObject({
      type: "approval_requested",
      title: "Rental change needs approval",
      link: "/inventory",
    });
  });

  it("fails an event whose payload names no recipients, so it shows up for an admin", async () => {
    await db.transaction((tx) =>
      emitDomainEvent(tx, { name: "payment.overdue", entityId: "p-1", data: { title: "Late" } }),
    );
    await runDueJobs(db, registry, { env: cronEnv });
    const [job] = await db.select().from(schema.jobs);
    expect(job).toMatchObject({ status: "pending", attempts: 1 });
    expect(job.lastError).toContain("no valid notification payload");
    expect(await db.select().from(schema.notifications)).toEqual([]);
  });
});

describe("exactly one notification per recipient", () => {
  it("creates nothing more when the event's job runs again", async () => {
    await newTask({ title: "Steam linens", assigneeIds: [people.casey, people.drew] });
    const [event] = await db
      .select()
      .from(schema.jobs)
      .where(eq(schema.jobs.type, "event:task.assigned"));
    const handler = registry.get(event.type)!;
    // A retry: the same job runs twice (e.g. the Worker died before marking it).
    await handler(event, { db, env: cronEnv });
    await handler(event, { db, env: cronEnv });
    expect(await notificationsOf("casey")).toHaveLength(1);
    expect(await notificationsOf("drew")).toHaveLength(1);
    expect(await emailJobs()).toHaveLength(2);
    // A crashed run left the job "running": it is reclaimed and still adds nothing.
    await db
      .update(schema.jobs)
      .set({ status: "running", lockedAt: new Date("2026-01-01T00:00:00.000Z") })
      .where(eq(schema.jobs.id, event.id));
    await drain();
    expect(await notificationsOf("casey")).toHaveLength(1);
    expect(sent.filter((message) => message.to === "casey@notify.example")).toHaveLength(1);
  });

  it("keeps notifications from two different events apart", async () => {
    const task = await newTask({ title: "Polish glasses", assigneeIds: [people.casey] });
    await manager.send<Task>("PATCH", `/api/tasks/${task.id}`, { assigneeIds: [] });
    await manager.send<Task>("PATCH", `/api/tasks/${task.id}`, { assigneeIds: [people.casey] });
    await drain();
    // Assigned, taken off, assigned again.
    expect((await notificationsOf("casey")).map((n) => n.title).sort()).toEqual([
      "Task assigned: Polish glasses",
      "Task assigned: Polish glasses",
      "Task reassigned: Polish glasses",
    ]);
  });
});

describe("email preferences", () => {
  it("stops emails for a type turned off, while the in-app notification still appears", async () => {
    const { preferences: off } = await casey.send<NotificationPreferences>("PUT", "/api/notifications/preferences", {
      email: { task_assigned: false },
    });
    expect(off.find((p) => p.type === "task_assigned")?.email).toBe(false);
    expect(off.find((p) => p.type === "task_due")?.email).toBe(true);
    await newTask({ title: "Fold napkins", assigneeIds: [people.casey, people.drew] });
    await drain();
    expect(await notificationsOf("casey")).toHaveLength(1);
    expect(await notificationsOf("drew")).toHaveLength(1);
    expect(sent.map((message) => message.to)).toEqual(["drew@notify.example"]);
    const inbox = await casey.send<NotificationInbox>("GET", "/api/notifications");
    expect(inbox.unreadCount).toBe(1);
  });

  it("skips an email queued before the person turned that type off", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await newTask({ title: "Count chairs", assigneeIds: [people.casey] });
      // Run the event only: the email job is queued but not sent yet.
      const [event] = await db
        .select()
        .from(schema.jobs)
        .where(eq(schema.jobs.type, "event:task.assigned"));
      await registry.get(event.type)!(event, { db, env: cronEnv });
      expect(await emailJobs()).toHaveLength(1);
      await casey.send("PUT", "/api/notifications/preferences", { email: { task_assigned: false } });
      await drain();
      expect(sent).toEqual([]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('"reason":"turned_off"'));
    } finally {
      log.mockRestore();
    }
  });

  const preferencesOf = (person: ReturnType<typeof signedInAs>) =>
    person.send<NotificationPreferences>("GET", "/api/notifications/preferences");
  const savedOf = async (who: keyof typeof people) => new Map((await db.select().from(schema.notificationPreferences)
    .where(eq(schema.notificationPreferences.userId, people[who]))).map((row) => [row.type as string, row]));

  it("lists the notifications of the person's role, off by default but for three, with the urgent flag from business settings", async () => {
    await db.delete(schema.notificationPreferences);
    await admin.send("PUT", "/api/settings/defaults", {
      urgentNotificationTypes: ["collector_failure", "staff_assigned"],
    });
    const { preferences, textsOff } = await preferencesOf(drew);
    expect(textsOff).toBeNull();
    expect(preferences.every((p) => !p.email && !p.sms)).toBe(true);
    expect(preferences.filter((p) => p.urgent).map((p) => p.type)).toEqual(["staff_assigned"]);
    const sections = (list: NotificationPreferences) => [...new Set(list.preferences.map((p) => p.section))];
    expect(sections({ textsOff, preferences })).toEqual(["tasks", "schedule", "operations", "messages", "pay"]);
    expect(sections(await preferencesOf(admin)).sort()).toEqual(["messages", "operations", "pay", "sales", "schedule", "tasks"]);
    const engineers = await preferencesOf(eve);
    expect(sections(engineers).sort()).toEqual(["developer", "messages", "operations", "pay", "sales", "schedule", "tasks"]);
    // On by email until someone unticks them.
    expect(engineers.preferences.filter((p) => p.email).map((p) => p.type)).toEqual(["inquiry_received", "proposal_answered", "system_health"]);
    const invalid = await drew.call("PUT", "/api/notifications/preferences", {
      email: { not_a_type: false },
    });
    expect(invalid.status).toBe(400);
  });

  it("refuses a choice for a notification the person's role isn't told about, and saves nothing of that request", async () => {
    await db.delete(schema.notificationPreferences);
    for (const [person, type] of [[casey, "payment_due"], [casey, "payment_received"], [sam, "inquiry_received"], [sam, "inventory_conflict"], [admin, "collector_failure"], [admin, "system_health"], [eve, "account_email_changed"]] as const) {
      const refused = await person.call("PUT", "/api/notifications/preferences", { email: { task_due: true, [type]: true }, sms: { [type]: true } });
      expect(refused.status, type).toBe(403);
    }
    expect(await db.select().from(schema.notificationPreferences)).toEqual([]);
    // The same choice from someone who is told about it.
    const saved = await eve.send<NotificationPreferences>("PUT", "/api/notifications/preferences", { email: { collector_failure: true } });
    expect(saved.preferences.find((p) => p.type === "collector_failure")).toMatchObject({ email: true, sms: false });
  });

  it("changes a whole column of what the person sees, and nothing else", async () => {
    await db.update(schema.notificationPreferences).set({ sms: true }).where(eq(schema.notificationPreferences.userId, people.casey));
    const { preferences } = await preferencesOf(casey);
    const off = Object.fromEntries(preferences.map((p) => [p.type, false]));
    const after = await casey.send<NotificationPreferences>("PUT", "/api/notifications/preferences", { sms: off });
    expect(after.preferences.every((p) => p.email && !p.sms)).toBe(true);
    expect((await preferencesOf(casey)).preferences).toEqual(after.preferences);
    const seen = new Set(preferences.map((p) => p.type as string));
    for (const [type, row] of await savedOf("casey"))
      expect([type, row.email, row.sms]).toEqual([type, true, !seen.has(type)]);
    expect([...(await savedOf("drew")).values()].every((row) => row.email && !row.sms)).toBe(true);
  });

  it("keeps an Email and a Text choice for one notification saved at the same moment", async () => {
    await db.delete(schema.notificationPreferences);
    await Promise.all([
      casey.send("PUT", "/api/notifications/preferences", { email: { task_due: true } }),
      casey.send("PUT", "/api/notifications/preferences", { sms: { task_due: true } }),
    ]);
    expect((await savedOf("casey")).get("task_due")).toMatchObject({ email: true, sms: true });
    // Ticking only Text leaves email at the notification's own default.
    await eve.send("PUT", "/api/notifications/preferences", { sms: { system_health: true, collector_failure: true } });
    const engineer = await savedOf("eve");
    expect(engineer.get("system_health")).toMatchObject({ email: true, sms: true });
    expect(engineer.get("collector_failure")).toMatchObject({ email: false, sms: true });
  });

  it("says why texts are unavailable: no mobile number, or none sent by the company", async () => {
    await db.update(schema.users).set({ mobile: "" }).where(eq(schema.users.id, people.casey));
    expect((await preferencesOf(casey)).textsOff).toBe("no_mobile");
    expect((await preferencesOf(drew)).textsOff).toBeNull();
    await db.insert(schema.settings).values({ key: "defaults", value: { monthlySmsCap: 0 } });
    expect((await preferencesOf(drew)).textsOff).toBe("company");
  });
});

describe("who may be told", () => {
  const everyWhere = async (who: keyof typeof people) => ({
    app: (await notificationsOf(who)).length,
    email: sent.filter((message) => message.to === `${who}@notify.example`).length,
    text: (await db.select().from(schema.smsOutbox).where(eq(schema.smsOutbox.userId, people[who]))).length,
  });
  const raise = async (name: string, recipientIds: string[]) => {
    await db.transaction((tx) => emitDomainEvent(tx, { name, entityId: crypto.randomUUID(),
      data: { recipientIds, title: "Something happened", body: "Details", link: "/home" } }));
    await drain();
  };
  const ticked = async (types: NotificationType[]) => {
    await db.insert(schema.settings).values({ key: "defaults", value: { urgentNotificationTypes: types, monthlySmsCap: 100 } });
    await db.update(schema.users).set({ smsConsentAt: new Date() });
    await db.update(schema.notificationPreferences).set({ email: true, sms: true });
  };

  it("sends the Developer notifications to a Software Engineer only, whatever anyone ticked", async () => {
    await ticked(["collector_failure", "system_health"]);
    const all = Object.values(people);
    await raise("collector.failed", all);
    await raise("system.health_alert", all);
    expect(await everyWhere("eve")).toEqual({ app: 2, email: 2, text: 2 });
    for (const who of ["admin", "manager", "sam", "casey"] as const)
      expect(await everyWhere(who), who).toEqual({ app: 0, email: 0, text: 0 });
  });

  it("never emails or texts someone a notification their role isn't told about, and tells an event's own people in the app", async () => {
    await ticked(["production_alert", "payment_due"]);
    await raise("production.alert_raised", [people.casey, people.manager]);
    await raise("payment.due", [people.casey, people.sam]);
    // Casey, a Production Lead on staff, reads the event's problem in the bell.
    expect((await notificationsOf("casey")).map((row) => row.type)).toEqual(["production_alert"]);
    expect(await everyWhere("casey")).toEqual({ app: 1, email: 0, text: 0 });
    expect(await everyWhere("manager")).toEqual({ app: 1, email: 1, text: 1 });
    expect(await everyWhere("sam")).toEqual({ app: 1, email: 1, text: 1 });
  });

  it("follows a custom role's base role", async () => {
    await db.insert(schema.roleRecords).values({ key: "notify_owner", label: "Owner", basedOn: "admin", sortOrder: 90 });
    try {
      invalidatePolicy();
      await db.update(schema.users).set({ role: "notify_owner" }).where(eq(schema.users.id, people.admin));
      await raise("approval.requested", [people.admin, people.casey]);
      await raise("collector.failed", [people.admin]);
      expect(await everyWhere("admin")).toEqual({ app: 1, email: 1, text: 0 });
      expect(await everyWhere("casey")).toEqual({ app: 0, email: 0, text: 0 });
    } finally {
      await db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, people.admin));
      await db.delete(schema.rolePermissions).where(eq(schema.rolePermissions.role, "notify_owner"));
      await db.delete(schema.roleRecords).where(eq(schema.roleRecords.key, "notify_owner"));
      invalidatePolicy();
    }
  });

  it("drops a queued email, and the notice itself, once the person leaves the role", async () => {
    await db.transaction((tx) => emitDomainEvent(tx, { name: "collector.failed", entityId: "site",
      data: { recipientIds: [people.eve], title: "Collector stopped", body: "", link: null } }));
    const [event] = await db.select().from(schema.jobs);
    await registry.get(event.type)!(event, { db, env: cronEnv });
    expect(await emailJobs()).toHaveLength(1);
    expect((await eve.send<NotificationInbox>("GET", "/api/notifications")).unreadCount).toBe(1);
    await db.update(schema.users).set({ role: "admin" }).where(eq(schema.users.id, people.eve));
    await drain();
    expect(sent).toEqual([]);
    const demoted = createApp({ withDb, resolveActor: async () => ({ userId: people.eve, role: "admin" }) });
    const inbox = await (await demoted.request("/api/notifications", {}, env)).json() as NotificationInbox;
    expect(inbox).toEqual({ unreadCount: 0, notifications: [] });
  });
});

describe("email failures", () => {
  it("retries a failed send through the jobs system, logs it, and sends once it works", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      failSends = true;
      await newTask({ title: "Book the truck", assigneeIds: [people.casey] });
      await drain();
      const [job] = await emailJobs();
      expect(job).toMatchObject({ status: "pending", attempts: 1 });
      expect(job.lastError).toContain("503");
      expect(job.runAt.getTime()).toBeGreaterThan(Date.now());
      const failure = error.mock.calls
        .map(([line]) => {
          try {
            return JSON.parse(String(line)) as Record<string, unknown>;
          } catch {
            return {};
          }
        })
        .find((entry) => entry.event === "notification_email_failed");
      expect(failure).toMatchObject({ jobId: job.id, attempt: 1, provider: "fake" });
      expect(JSON.stringify(failure)).not.toContain("casey@notify.example");
      // The in-app notification is there regardless.
      expect(await notificationsOf("casey")).toHaveLength(1);
      failSends = false;
      await drain(() => new Date(Date.now() + 60 * 60_000));
      const [retried] = await emailJobs();
      expect(retried).toMatchObject({ status: "succeeded", attempts: 2, lastError: null });
      expect(sent).toHaveLength(1);
      expect((await notificationsOf("casey"))[0].emailedAt).not.toBeNull();
    } finally {
      error.mockRestore();
      log.mockRestore();
    }
  });

  it("leaves email out without failing the job when no provider is configured", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      registry = createJobRegistry({ emailProvider: () => undefined });
      await newTask({ title: "Sweep the dock", assigneeIds: [people.casey] });
      await drain();
      expect((await emailJobs())[0].status).toBe("succeeded");
      expect((await notificationsOf("casey"))[0].emailedAt).toBeNull();
      expect(log).toHaveBeenCalledWith(expect.stringContaining('"reason":"not_configured"'));
    } finally {
      log.mockRestore();
    }
  });
});

describe("notification center", () => {
  it("shows a person only their own notifications, with an unread count, and marks them read", async () => {
    // Drain after each task: one batch claims jobs in no particular order, and
    // the inbox order below depends on which notification was created first.
    await newTask({ title: "First", assigneeIds: [people.casey] });
    await drain();
    await newTask({ title: "Second", assigneeIds: [people.casey] });
    await drain();
    await newTask({ title: "Drew's", assigneeIds: [people.drew] });
    await drain();
    const inbox = await casey.send<NotificationInbox>("GET", "/api/notifications");
    expect(inbox.unreadCount).toBe(2);
    expect(inbox.notifications.map((n) => n.title)).toEqual([
      "Task assigned: Second",
      "Task assigned: First",
    ]);
    const read = await casey.send<{ readAt: string | null }>(
      "POST",
      `/api/notifications/${inbox.notifications[0].id}/read`,
      {},
    );
    expect(read.readAt).not.toBeNull();
    expect((await casey.send<NotificationInbox>("GET", "/api/notifications")).unreadCount).toBe(1);
    // Someone else's notification answers 404.
    const [drews] = await notificationsOf("drew");
    expect((await casey.call("POST", `/api/notifications/${drews.id}/read`, {})).status).toBe(404);
    const all = await casey.send<NotificationInbox>("POST", "/api/notifications/read-all", {});
    expect(all.unreadCount).toBe(0);
    expect((await drew.send<NotificationInbox>("GET", "/api/notifications")).unreadCount).toBe(1);
  });
});

// A notice of a type that is no longer sent.
it.each([
  "beo_changed", "task_claimed", "offline_reminder", "production_urgent", "pickup_assigned", "availability_conflict",
] as const)("still shows a stored %s notice and opens its record, and offers no choice for one", async (type) => {
  const link = "/events/e4300000-0000-4000-8000-000000000001";
  await db.insert(schema.notifications).values({ userId: people.casey, type, title: "Synthetic gala", body: "Guest count", link, sourceKey: `synthetic-${type}` });
  await db.insert(schema.notificationPreferences).values({ userId: people.casey, type, email: true, sms: true });
  const inbox = await casey.send<NotificationInbox>("GET", "/api/notifications");
  expect(inbox).toMatchObject({ unreadCount: 1, notifications: [{ type, title: "Synthetic gala", link }] });
  expect(await casey.send("POST", `/api/notifications/${inbox.notifications[0].id}/read`, {})).toMatchObject({ link });
  const { preferences } = await casey.send<{ preferences: { type: string }[] }>("GET", "/api/notifications/preferences");
  expect(preferences.map((p) => p.type)).not.toContain(type);
  expect((await casey.call("PUT", "/api/notifications/preferences", { email: { [type]: true } })).status).toBe(400);
});

describe("an account's email address changes", () => {
  const change = (email: string) => changeUserEmail(db, { userId: people.admin, role: "admin" }, people.casey, email);

  it("emails the old and the new address, whatever was saved for it, and no setting stops it", async () => {
    await db.update(schema.notificationPreferences).set({ email: false }).where(eq(schema.notificationPreferences.userId, people.casey));
    await change("casey-new@notify.example");
    await drain();
    expect(sent.map((message) => message.to).sort()).toEqual(["casey-new@notify.example", "casey@notify.example"]);
    for (const message of sent) {
      expect(message.text).toContain("changed from casey@notify.example to casey-new@notify.example");
      expect(message.text).not.toContain("turn off");
    }
    expect(await notificationsOf("casey")).toHaveLength(1);
    const { preferences } = await casey.send<NotificationPreferences>("GET", "/api/notifications/preferences");
    expect(preferences.map((p) => p.type)).not.toContain("account_email_changed");
    expect((await casey.call("PUT", "/api/notifications/preferences", { email: { account_email_changed: false } })).status).toBe(403);
  });

  it("sends each address its own email once when the first try fails or a job runs again", async () => {
    const quiet = [vi.spyOn(console, "error"), vi.spyOn(console, "log")].map((spy) => spy.mockImplementation(() => {}));
    try {
      failSends = true;
      await change("casey-new@notify.example");
      await drain();
      expect(sent).toEqual([]);
      failSends = false;
      await drain(() => new Date(Date.now() + 60 * 60_000));
      expect(sent.map((message) => message.to).sort()).toEqual(["casey-new@notify.example", "casey@notify.example"]);
      // The provider drops a repeat of a key it has sent.
      expect(new Set(sent.map((message) => message.idempotencyKey)).size).toBe(2);
      const [event] = await db.select().from(schema.jobs).where(eq(schema.jobs.type, "event:user.email_changed"));
      await registry.get(event.type)!(event, { db, env: cronEnv });
      expect(await emailJobs()).toHaveLength(2);
    } finally {
      for (const spy of quiet) spy.mockRestore();
    }
  });
});

describe("SMS stub routing", () => {
  const send = async (key: string, type: "task_assigned" | "task_due", userId: string) => {
    const [job] = await db.insert(schema.jobs).values({ type: `event:${key}`,
      payload: {}, idempotencyKey: key }).returning();
    await deliver(db, job, type, [{ userId, title: key, body: "Urgent update", link: null }]);
  };
  it("records one urgent message only for an opted-in recipient", async () => {
    await db.insert(schema.settings).values({ key: "defaults",
      value: { urgentNotificationTypes: ["task_assigned"], monthlySmsCap: 10 } });
    await db.update(schema.users).set({ smsConsentAt: new Date() })
      .where(eq(schema.users.id, people.casey));
    // SMS is opt-in per type.
    await casey.send("PUT", "/api/notifications/preferences", { sms: { task_assigned: true } });
    await send("urgent-1", "task_assigned", people.casey);
    await send("ordinary-1", "task_due", people.casey);
    await send("urgent-no-consent", "task_assigned", people.drew);
    const rows = await db.select().from(schema.smsOutbox);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: people.casey, status: "recorded", provider: "stub" });
  });
  it("records staff assignment SMS only when the assignment is for event day", async () => {
    await db.insert(schema.settings).values({ key: "defaults",
      value: { urgentNotificationTypes: ["staff_assigned"], monthlySmsCap: 10 } });
    await db.update(schema.users).set({ smsConsentAt: new Date() })
      .where(eq(schema.users.id, people.casey));
    await casey.send("PUT", "/api/notifications/preferences", { sms: { staff_assigned: true } });
    for (const [key, smsEligible] of [["future", false], ["event-day", true]] as const) {
      const [job] = await db.insert(schema.jobs).values({ type: "event:event.staff_assigned",
        payload: {}, idempotencyKey: `assignment-${key}` }).returning();
      await deliver(db, job, "staff_assigned", [{ userId: people.casey,
        title: key, body: "Shift", link: null, smsEligible }]);
    }
    expect(await db.select().from(schema.smsOutbox)).toHaveLength(1);
  });
  it("forces email fallback at the cap, and alerts Admins and Software Engineers once", async () => {
    await db.insert(schema.settings).values({ key: "defaults",
      value: { urgentNotificationTypes: ["task_assigned"], monthlySmsCap: 1 } });
    await db.update(schema.users).set({ smsConsentAt: new Date() })
      .where(eq(schema.users.id, people.casey));
    await casey.send("PUT", "/api/notifications/preferences", {
      email: { task_assigned: false },
      sms: { task_assigned: true },
    });
    await send("first-urgent", "task_assigned", people.casey);
    await send("second-urgent", "task_assigned", people.casey);
    await send("third-urgent", "task_assigned", people.casey);
    expect(await db.select().from(schema.smsOutbox)).toHaveLength(1);
    const alertsOf = async (who: keyof typeof people) => (await notificationsOf(who)).filter((row) => row.title === "Monthly text limit reached");
    // The Software Engineer's alert opens the limit; an Admin's says who changes it.
    expect(await alertsOf("eve")).toMatchObject([{ link: "/developer/connections?tab=sms" }]);
    const alerts = await alertsOf("admin");
    expect(alerts).toMatchObject([{ link: "/company-settings/company?tab=sms" }]);
    expect(alerts[0].body).toContain("A Software Engineer can raise the monthly text limit.");
    await drain();
    expect(sent.filter((message) => message.to === "casey@notify.example")).toHaveLength(2);
  });
});
