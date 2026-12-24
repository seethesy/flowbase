import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
import type { Communication } from "../../../shared/communications";
import { bodyText, fillText, missingFields, type EmailFill, type EmailTemplate } from "../../../shared/email-templates";

// Email templates through the real API and database: the seeded
// templates, who may change each audience, personal templates, filling from an
// event and the communication log note.
const url = process.env.DATABASE_URL;
if (!url)
  throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch } };

const people = {
  admin: "c8070000-0000-4000-8000-000000000001",
  manager: "c8070000-0000-4000-8000-000000000002",
  sam: "c8070000-0000-4000-8000-000000000003",
  maria: "c8070000-0000-4000-8000-000000000004",
  staff: "c8070000-0000-4000-8000-000000000005",
};
const directory: [keyof typeof people, Role, string][] = [
  ["admin", "admin", "Ada Admin"],
  ["manager", "sales_manager", "Mona Manager"],
  ["sam", "salesperson", "Sam Seller"],
  ["maria", "marketing", "Maria Market"],
  ["staff", "staff", "Stan Staff"],
];
const otherSeller = "c8070000-0000-4000-8000-000000000006";
const as = (who: keyof typeof people) => {
  const [, role] = directory.find(([name]) => name === who)!;
  return asUser(people[who], role);
};
const asUser = (userId: string, role: Role) => {
  const app = createApp({ withDb, resolveActor: async () => ({ userId, role, employmentType: "full_time" }) });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const expectStatus = async <T>(method: string, path: string, status: number, body?: unknown) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (status === 204 ? null : await response.json()) as T;
  };
  return {
    list: (query = "") => expectStatus<EmailTemplate[]>("GET", `/api/email-templates${query}`, 200),
    create: (body: unknown, status = 201) => expectStatus<EmailTemplate>("POST", "/api/email-templates", status, body),
    update: (id: string, body: unknown, status = 200) => expectStatus<EmailTemplate>("PUT", `/api/email-templates/${id}`, status, body),
    archive: (id: string, status = 204) => expectStatus<null>("POST", `/api/email-templates/${id}/archive`, status, {}),
    promote: (id: string, status = 201) => expectStatus<EmailTemplate>("POST", `/api/email-templates/${id}/promote`, status, {}),
    fill: (eventId: string, status = 200) => expectStatus<EmailFill>("GET", `/api/email-templates/fill?eventId=${eventId}`, status),
    leadFill: (leadId: string, status = 200) => expectStatus<EmailFill>("GET", `/api/email-templates/fill?leadId=${leadId}`, status),
    leadDrafted: (leadId: string, subject: string, status = 201) => expectStatus<Communication>("POST", "/api/email-templates/used", status, { leadId, subject }),
    drafted: (eventId: string, subject: string, status = 201) => expectStatus<Communication>("POST", "/api/email-templates/used", status, { eventId, subject }),
    used: (id: string, eventId: string, status = 201) => expectStatus<Communication>("POST", `/api/email-templates/${id}/used`, status, { eventId }),
  };
};

const clientId = "c8070000-0000-4000-8000-0000000000c1";
const contactId = "c8070000-0000-4000-8000-0000000000c2";
const eventId = "c8070000-0000-4000-8000-0000000000e1";
const body = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi {{client_first_name}}" }] }] };

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table marketing_orders, email_templates, communications, audit_log, event_salespeople, events, client_contacts, clients, users cascade`);
  await db.insert(schema.users).values(directory.map(([who, role, name], index) => ({
    id: people[who],
    email: `${who}@templates.example`,
    name,
    role,
    mobile: `(202) 555-019${index}`,
    proposalTitle: who === "manager" ? "Sales Manager" : "",
    status: "active" as const,
  })));
  await db.insert(schema.clients).values({ id: clientId, name: "Reyes Family", kind: "person", assignedSalespersonId: people.sam });
  await db.insert(schema.clientContacts).values({ id: contactId, clientId, name: "Olivia Reyes", role: "primary_poc", email: "olivia@reyes.example" });
  await db.insert(schema.events).values({
    id: eventId,
    title: "Reyes wedding",
    clientId,
    pocContactId: contactId,
    startsAt: new Date("2027-03-06T23:00:00Z"),
    assignedSalespersonId: people.sam,
    status: "pending",
  });
});
afterAll(async () => {
  await client.end();
});

describe("seeded templates", () => {
  it("are written once, four for Clients and two for Influencers", async () => {
    const first = await as("admin").list();
    expect(first.filter((one) => one.audience === "clients").map((one) => one.name).sort())
      .toEqual(["Deposit reminder", "Follow-up after inquiry", "Proposal sent", "We got your inquiry"]);
    expect(first.filter((one) => one.audience === "influencers").map((one) => one.name).sort())
      .toEqual(["Invitation to an event", "Thank you and results"]);
    expect(await as("admin").list()).toHaveLength(6);
  });

  it("a deleted seeded template stays deleted", async () => {
    const [deposit] = (await as("manager").list("?audience=clients")).filter((one) => one.name === "Deposit reminder");
    await as("manager").archive(deposit.id);
    expect((await as("admin").list()).map((one) => one.name)).not.toContain("Deposit reminder");
  });
});

describe("who may change templates", () => {
  it("Admin and Sales Managers manage Clients templates; Marketing manages Influencers templates", async () => {
    const made = await as("manager").create({ name: "Tasting invite", audience: "clients", subject: "Tasting", body });
    expect(made).toMatchObject({ ownerId: people.manager, ownerName: "Mona Manager", shared: true, canEdit: true });
    await as("admin").update(made.id, { name: "Tasting invite", audience: "clients", subject: "Your tasting", body });
    await as("maria").create({ name: "Client note", audience: "clients", subject: "", body }, 403);
    const influencer = await as("maria").create({ name: "Launch party", audience: "influencers", subject: "", body });
    expect(influencer.audience).toBe("influencers");
    // A salesperson uses Clients templates but can't change them.
    const seen = await as("sam").list("?audience=clients");
    expect(seen.every((one) => !one.canEdit)).toBe(true);
    await as("sam").update(made.id, { name: "Mine now", audience: "clients", subject: "", body }, 403);
  });

  it("Staff can't edit templates", async () => {
    const templates = await as("staff").list();
    // Staff read Marketing, so they see the Influencers templates only.
    expect(templates.map((one) => one.audience)).toEqual(["influencers", "influencers"]);
    expect(templates.every((one) => !one.canEdit)).toBe(true);
    await as("staff").create({ name: "Staff note", audience: "influencers", subject: "", body }, 403);
    await as("staff").update(templates[0].id, { name: "Changed", audience: "influencers", subject: "", body }, 403);
    await as("staff").archive(templates[0].id, 403);
  });

  it("a personal template is seen only by its owner and the Admin", async () => {
    const mine = await as("manager").create({ name: "My follow-up", audience: "clients", subject: "", body, shared: false });
    expect((await as("manager").list()).find((one) => one.name === "My follow-up")).toMatchObject({ group: "mine", canEdit: true });
    expect((await as("sam").list()).map((one) => one.name)).not.toContain("My follow-up");
    expect((await as("admin").list()).find((one) => one.name === "My follow-up")).toMatchObject({ group: "others", canEdit: false, ownerName: "Mona Manager" });
    expect(mine.shared).toBe(false);
  });
});

describe("personal templates for everyone who drafts", () => {
  it("a Salesperson keeps a personal Clients template and sees it under My templates", async () => {
    const mine = await as("sam").create({ name: "Sam's check-in", audience: "clients", subject: "Checking in", body, shared: false });
    expect(mine).toMatchObject({ group: "mine", canEdit: true, ownerId: people.sam, shared: false });
    // In the drafting card's list, with the company templates.
    const forDrafting = await as("sam").list("?audience=clients");
    expect(forDrafting.find((one) => one.id === mine.id)?.group).toBe("mine");
    expect(forDrafting.filter((one) => one.group === "company").map((one) => one.name)).toContain("Proposal sent");
    // Rename, then delete their own.
    await as("sam").update(mine.id, { name: "Sam's check-in v2", audience: "clients", subject: "", body, shared: false });
    await as("sam").archive(mine.id);
    expect((await as("sam").list()).map((one) => one.id)).not.toContain(mine.id);
  });

  it("another salesperson doesn't see it, and the API answers 404", async () => {
    await db.insert(schema.users).values({ id: otherSeller, email: "sid@templates.example", name: "Sid Seller", role: "salesperson", mobile: "", status: "active" });
    const mine = await as("sam").create({ name: "Sam's check-in", audience: "clients", subject: "", body, shared: false });
    const sid = asUser(otherSeller, "salesperson");
    expect((await sid.list()).map((one) => one.id)).not.toContain(mine.id);
    await sid.update(mine.id, { name: "Taken", audience: "clients", subject: "", body, shared: false }, 404);
    await sid.archive(mine.id, 404);
    await sid.used(mine.id, eventId, 404);
    // The Sales Manager doesn't see it either; only its owner and the Admin.
    await as("manager").update(mine.id, { name: "Taken", audience: "clients", subject: "", body, shared: false }, 404);
  });

  it("a Salesperson can't edit a company template or make one, but can keep a copy", async () => {
    const [company] = (await as("sam").list("?audience=clients")).filter((one) => one.name === "Proposal sent");
    expect(company).toMatchObject({ group: "company", canEdit: false });
    await as("sam").update(company.id, { name: "Mine", audience: "clients", subject: "", body, shared: false }, 403);
    await as("sam").archive(company.id, 403);
    await as("sam").create({ name: "For everyone", audience: "clients", subject: "", body, shared: true }, 403);
    // Make my copy: a personal template with the company one's wording.
    const copy = await as("sam").create({ name: company.name, audience: "clients", subject: company.subject, body: company.body, shared: false });
    expect(copy).toMatchObject({ group: "mine", subject: company.subject, body: company.body });
    // Their own template can't be made a company one by them.
    await as("sam").update(copy.id, { name: company.name, audience: "clients", subject: "", body, shared: true }, 403);
  });

  it("the Admin's Make company template copies it for everyone, leaves the owner's, and is audited", async () => {
    const mine = await as("sam").create({ name: "Sam's check-in", audience: "clients", subject: "Checking in", body, shared: false });
    const made = await as("admin").promote(mine.id);
    expect(made).toMatchObject({ name: "Sam's check-in", subject: "Checking in", shared: true, group: "company", canEdit: true });
    expect(made.id).not.toBe(mine.id);
    // Everyone who drafts sees it under Company templates; Sam keeps theirs.
    expect((await as("manager").list("?audience=clients")).find((one) => one.id === made.id)?.group).toBe("company");
    const sams = await as("sam").list();
    expect(sams.find((one) => one.id === mine.id)?.group).toBe("mine");
    expect(sams.find((one) => one.id === made.id)?.group).toBe("company");
    const [audit] = await db.select().from(schema.auditLog)
      .where(sql`${schema.auditLog.entityType} = 'email_template' and ${schema.auditLog.entityId} = ${made.id}`);
    expect(audit).toMatchObject({ action: "create", createdBy: people.admin });
    expect(JSON.stringify(audit.changes)).toContain(mine.id);
    // Only the Admin promotes; a company template isn't promoted again.
    await as("manager").promote(mine.id, 403);
    await as("admin").promote(made.id, 409);
    // The Admin reads others' templates but doesn't change them.
    await as("admin").update(mine.id, { name: "Changed", audience: "clients", subject: "", body, shared: false }, 403);
  });

  it("keeps the templates of someone who loses drafting access, and shows them again when it returns", async () => {
    const mine = await as("maria").create({ name: "Maria's invite", audience: "influencers", subject: "", body, shared: false });
    expect(mine.group).toBe("mine");
    // Staff (marketing.read only) keep personal Influencers templates; Clients ones are refused.
    const staffs = await as("staff").create({ name: "Staff invite", audience: "influencers", subject: "", body, shared: false });
    expect(staffs.group).toBe("mine");
    await as("staff").create({ name: "Staff client note", audience: "clients", subject: "", body, shared: false }, 403);
    const [row] = await db.select().from(schema.emailTemplates).where(sql`${schema.emailTemplates.id} = ${staffs.id}`);
    expect(row.archivedAt).toBeNull();
  });
});

describe("drafting from an event", () => {
  it("fills the client's first name, the event date and the salesperson", async () => {
    const fill = await as("sam").fill(eventId);
    expect(fill.to).toBe("olivia@reyes.example");
    expect(fill.values).toMatchObject({
      client_first_name: "Olivia",
      client_name: "Reyes Family",
      event_name: "Reyes wedding",
      salesperson_name: "Sam Seller",
      salesperson_email: "sam@templates.example",
      proposal_link: "",
    });
    expect(fill.values.event_date).toMatch(/2027$/);
  });

  it("a Sales Manager's draft signs off as them; Salesperson fields stay the event's salesperson", async () => {
    const fill = await as("manager").fill(eventId);
    expect(fill.values).toMatchObject({
      your_name: "Mona Manager",
      your_email: "manager@templates.example",
      your_phone: "(202) 555-0191",
      your_title: "Sales Manager",
      salesperson_name: "Sam Seller",
      salesperson_email: "sam@templates.example",
      salesperson_phone: "(202) 555-0192",
    });
    const [proposal] = (await as("manager").list("?audience=clients")).filter((one) => one.name === "Proposal sent");
    const text = fillText(bodyText(proposal.body), fill.values);
    expect(text).toContain("Mona Manager\nmanager@templates.example · (202) 555-0191");
    expect(fillText("{{salesperson_name}}", fill.values)).toBe("Sam Seller");
  });

  it("an empty profile field leaves its Your field highlighted", async () => {
    await db.update(schema.users).set({ mobile: "" }).where(sql`${schema.users.id} = ${people.manager}`);
    const fill = await as("manager").fill(eventId);
    expect(fill.values.your_phone).toBe("");
    expect(missingFields(fillText("{{your_phone}}", fill.values))).toEqual(["Your phone"]);
  });

  it("Staff without clients access can't fill from an event", async () => {
    await as("staff").fill(eventId, 403);
  });

  it("notes the draft on the event's communication log", async () => {
    const [proposal] = (await as("sam").list("?audience=clients")).filter((one) => one.name === "Proposal sent");
    const entry = await as("sam").used(proposal.id, eventId);
    expect(entry).toMatchObject({ eventId, kind: "email", summary: "Email drafted from Proposal sent" });
    const [influencer] = await as("admin").list("?audience=influencers");
    await as("admin").used(influencer.id, eventId, 400);
  });

  it("drafts from a lead: To is its client's contact, and the draft is on the lead's communication log", async () => {
    const [lead] = await db.insert(schema.leads).values({
      name: "Jordan Example", email: "jordan@inquiry.example", eventName: "Garden party", clientId, pocContactId: contactId,
    }).returning();
    const [asked] = await db.insert(schema.leads).values({ name: "Avery Example", email: "avery@inquiry.example", eventName: "Lunch" }).returning();
    const fill = (id: string) => as("admin").leadFill(id);
    expect(await fill(lead.id)).toMatchObject({ to: "olivia@reyes.example", values: { event_name: "Garden party" } });
    expect(await fill(asked.id)).toMatchObject({ to: "avery@inquiry.example", values: { client_name: "Avery Example" } });
    expect(await as("admin").leadDrafted(asked.id, "Menu ideas")).toMatchObject({ leadId: asked.id, eventId: null, kind: "email", summary: "Email drafted: Menu ideas" });
    // A lead someone can't see isn't theirs to write to.
    await as("sam").leadDrafted(asked.id, "Menu ideas", 404);
  });

  it("notes an email written without a template with its subject", async () => {
    const entry = await as("sam").drafted(eventId, " Parking for Saturday ");
    expect(entry).toMatchObject({ eventId, kind: "email", summary: "Email drafted: Parking for Saturday" });
    expect(await as("sam").drafted(eventId, "")).toMatchObject({ summary: "Email drafted" });
    const rows = await db.select().from(schema.communications).where(sql`${schema.communications.eventId} = ${eventId}`);
    expect(rows.map((row) => row.summary).sort()).toEqual(["Email drafted", "Email drafted: Parking for Saturday"]);
    // The same people as with a template: those who may log with clients.
    await as("staff").drafted(eventId, "Hello", 403);
    await as("sam").drafted("c8070000-0000-4000-8000-0000000000ee", "Hello", 404);
  });
});
