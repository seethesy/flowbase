import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { eventNotesText, latestLeadNotes } from "../../../worker/records/notes/record-notes";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { FlowEvent } from "../../../shared/core-records";
import type { PurgeResult } from "../../../shared/deletions";
import type { ProposalDetail } from "../../../shared/proposals";
import { defaultMatrix, type Level } from "../../../shared/role-permissions";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import type { Lead } from "../../../shared/leads";
import { noteFromText, type NoteDoc, type NotePlace, type NoteSpace, type PlaceNotes } from "../../../shared/notes";
import { paragraphsDoc } from "../../../shared/rich-text-plain";
import type { StaffMember } from "../../../shared/staff";
import type { VersionContent, VersionEntry } from "../../../shared/version-history";

// The Company and personal notes of events, leads, people and the Notes tabs, through
// the real API and database: a personal note reaches its author and nobody
// else, Admin included; a record's Company notes follow the record's rules.
// Synthetic people and text only.

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const env = { ASSETS: { fetch }, FILES: { head: async () => null, delete: async () => undefined } };

const people = {
  admin: { id: "c9340000-0000-4000-8000-000000000001", role: "admin", name: "Avery Admin" },
  manager: { id: "c9340000-0000-4000-8000-000000000002", role: "sales_manager", name: "Morgan Manager" },
  // Marketing opens every event but edits none, and opens no lead.
  marketer: { id: "c9340000-0000-4000-8000-000000000003", role: "marketing", name: "Riley Reader" },
  seller: { id: "c9340000-0000-4000-8000-000000000004", role: "salesperson", name: "Sam Seller" },
  // Part Time Staff see the Staff directory without Contact details.
  helper: { id: "c9340000-0000-4000-8000-000000000005", role: "part_time_staff", name: "Pat Helper" },
} as const;
const publish = vi.fn(async () => {});
// loadPolicy: the stored role permissions apply, as in the deployed Worker.
const as = (who: keyof typeof people, options: { loadPolicy?: boolean; isolateCaches?: boolean } = {}) => {
  const actor: Actor = { userId: people[who].id, role: people[who].role as Role, employmentType: "full_time" };
  const app = createApp({ withDb, publishChanged: publish, resolveActor: async () => actor, ...options });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  const send = async <T>(method: string, path: string, body?: unknown, status = 200) => {
    const response = await call(method, path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };
  return { id: people[who].id, call, send };
};
type Person = ReturnType<typeof as>;
const [admin, manager, marketer, seller, helper] = (["admin", "manager", "marketer", "seller", "helper"] as const).map((who) => as(who));

const body = (value: string) => noteFromText(value);
const newEvent = (over: Record<string, unknown> = {}) =>
  admin.send<FlowEvent>("POST", "/api/events", { title: "Garden party", date: "2026-12-20", startTime: "17:00", ...over }, 201);
const newLead = (over: Record<string, unknown> = {}) =>
  admin.send<Lead>("POST", "/api/leads", { source: "Phone", name: "Synthetic caller", email: "caller@notes.example", ...over }, 201);
const add = (who: Person, place: NotePlace, space: NoteSpace, title: string) =>
  who.send<NoteDoc>("POST", "/api/notes", { title, space, place }, 201);
const list = (who: Person, place: NotePlace) => who.send<PlaceNotes>("GET", `/api/notes/places/${place.kind}/${place.key}`);
const save = (who: Person, note: NoteDoc, value: string) =>
  who.send<NoteDoc>("PUT", `/api/notes/${note.id}`, { content: body(value), updatedAt: note.updatedAt });
const titles = (notes: PlaceNotes["company"]) => notes.notes.map((note) => note.title);
// Every way in by id, for someone who may not know the note exists.
const everyRoute = (note: NoteDoc, versionId: string): [string, string, unknown?][] => [
  ["GET", `/api/notes/${note.id}`],
  ["PUT", `/api/notes/${note.id}`, { content: body("Mine now"), updatedAt: note.updatedAt, force: true }],
  ["PATCH", `/api/notes/${note.id}`, { title: "Mine now" }],
  ["POST", `/api/notes/${note.id}/archive`],
  ["POST", `/api/notes/${note.id}/restore`],
  ["POST", `/api/notes/${note.id}/pin`],
  ["POST", `/api/notes/${note.id}/unpin`],
  ["GET", `/api/notes/${note.id}/history`],
  ["GET", `/api/notes/${note.id}/versions/${versionId}`],
  ["POST", `/api/notes/${note.id}/versions/${versionId}/restore`, { updatedAt: note.updatedAt, force: true }],
];

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(sql`truncate table notes_docs, deletions, audit_log, event_salespeople, events, lead_salespeople, leads, clients, tasks, jobs cascade`);
  for (const person of Object.values(people))
    await db.insert(schema.users).values({
      id: person.id, email: `${person.role}@note-spaces.example`, name: person.name, role: person.role, mobile: "2025558134", status: "active" as const,
    }).onConflictDoUpdate({ target: schema.users.id, set: { role: sql`excluded.role`, name: sql`excluded.name`, status: "active", archivedAt: null } });
  publish.mockClear();
});
afterAll(async () => {
  await db.execute(sql`truncate table notes_docs, audit_log, events, leads cascade`);
  await db.delete(schema.users).where(inArray(schema.users.id, Object.values(people).map((person) => person.id)));
  await client.end();
});

describe("an event's notes", () => {
  it("lists each space's notes with its own count, the newest change first", async () => {
    const event = await newEvent({ eventNotes: paragraphsDoc("Gate code 4411") });
    const place = { kind: "event", key: event.id } as const;
    const plan = await add(manager, place, "company", "Service plan");
    await add(admin, place, "company", "Load-in");
    for (const title of ["Follow up", "Ideas"]) await add(manager, place, "personal", title);
    await save(manager, plan, "Doors at six");
    const notes = await list(manager, place);
    expect([notes.company.count, notes.personal.count, notes.canAdd]).toEqual([3, 2, true]);
    expect(titles(notes.company)).toEqual(["Service plan", "Load-in", "Event notes"]);
    expect(titles(notes.personal)).toEqual(["Ideas", "Follow up"]);
    expect(notes.company.notes[0]).toMatchObject({ createdBy: "Morgan Manager", updatedBy: "Morgan Manager", canEdit: true, place });
  });

  it("says of each space by itself whether the list left notes out", async () => {
    const event = await newEvent();
    const fill = (at: { eventId?: string }, count: number) => db.execute(sql`insert into notes_docs (title, content, space, event_id)
      select 'Note ' || lpad(n::text, 3, '0'), '{"type":"doc"}'::jsonb, 'company', ${at.eventId ?? null}::uuid from generate_series(1, ${count}::int) n`);
    await fill({ eventId: event.id }, 501);
    await fill({}, 501);
    for (const place of [{ kind: "event", key: event.id }, { kind: "page", key: "staffing" }] as const) {
      for (const title of ["Follow up", "Ideas"]) await add(manager, place, "personal", title);
      const { company, personal } = await list(manager, place);
      expect([company.count, company.notes.length, company.more]).toEqual([500, 500, true]);
      expect([personal.count, personal.more]).toEqual([2, false]);
    }
    // The pages' notes are listed by title, so the last one is left out.
    expect(titles((await list(manager, { kind: "page", key: "staffing" })).company)).not.toContain("Note 501");
    await db.execute(sql`delete from notes_docs where title = 'Note 501'`);
    const { company } = await list(manager, { kind: "event", key: event.id });
    expect([company.count, company.more]).toEqual([500, false]);
  });

  it("answers a personal note to its author alone: not found, by every route, for anyone else and Admin", async () => {
    const event = await newEvent();
    const place = { kind: "event", key: event.id } as const;
    const mine = await save(manager, await add(manager, place, "personal", "Budget worry"), "They may cancel");
    const [version] = await manager.send<VersionEntry[]>("GET", `/api/notes/${mine.id}/history`);
    for (const other of [admin, seller, marketer]) {
      for (const [method, path, input] of everyRoute(mine, version.id)) {
        const response = await other.call(method, path, input);
        expect(response.status, `${method} ${path}`).toBe(404);
        // The answer a note that doesn't exist gives.
        const missing = await other.call(method, path.replace(mine.id, "c9340000-0000-4000-8000-0000000000ff"), input);
        expect(await response.json()).toMatchObject({ error: { code: ((await missing.json()) as { error: { code: string } }).error.code } });
      }
    }
    for (const other of [admin, marketer]) {
      const seen = await list(other, place);
      expect([seen.company.count, seen.personal.count]).toEqual([0, 0]);
      expect(JSON.stringify(seen)).not.toContain("Budget worry");
      expect(JSON.stringify(await other.send("GET", `/api/events/${event.id}`))).not.toContain("They may cancel");
    }
    expect(JSON.stringify(await admin.send("GET", `/api/search?q=${encodeURIComponent("Budget worry")}`))).not.toContain(mine.id);
    // Nothing they tried changed it.
    expect(await manager.send("GET", `/api/notes/${mine.id}`)).toEqual(mine);
  });

  it("keeps a personal note's title and text out of the audit log, and its versions with its author", async () => {
    const event = await newEvent();
    let mine = await add(manager, { kind: "event", key: event.id }, "personal", "Budget worry");
    mine = await save(manager, mine, "They may cancel");
    mine = await save(manager, mine, "They won't cancel");
    await manager.send("PATCH", `/api/notes/${mine.id}`, { title: "Budget settled" });
    const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, mine.id));
    expect(rows.map((row) => [row.action, row.createdBy])).toEqual([["create", manager.id], ["update", manager.id], ["update", manager.id], ["update", manager.id]]);
    expect(rows.every((row) => Object.keys(row.changes).length === 0)).toBe(true);
    expect(JSON.stringify(await db.select().from(schema.auditLog))).not.toMatch(/Budget|cancel/);

    const entries = await manager.send<VersionEntry[]>("GET", `/api/notes/${mine.id}/history`);
    // The rename changed no text, so it isn't a version.
    expect(entries.map((entry) => [entry.kind, entry.saves])).toEqual([["edit", 2], ["create", 1]]);
    const current = await manager.send<NoteDoc>("GET", `/api/notes/${mine.id}`);
    const restored = await manager.send<NoteDoc>("POST", `/api/notes/${mine.id}/versions/${entries[1].id}/restore`, { updatedAt: current.updatedAt });
    expect(JSON.stringify(restored.content)).not.toContain("cancel");
    const [latest] = await manager.send<VersionEntry[]>("GET", `/api/notes/${mine.id}/history`);
    expect(latest).toMatchObject({ kind: "restore", restoredFrom: entries[1].to });
    const version = await manager.send<VersionContent>("GET", `/api/notes/${mine.id}/versions/${entries[0].id}`);
    expect(JSON.stringify(version.content)).toContain("They won't cancel");
  });

  it("lets whoever opens the event read its Company notes and only its editors change them", async () => {
    const event = await newEvent();
    const place = { kind: "event", key: event.id } as const;
    const plan = await save(manager, await add(manager, place, "company", "Service plan"), "Doors at six");
    const read = await list(marketer, place);
    expect(read.canAdd).toBe(false);
    expect(read.company.notes[0]).toMatchObject({ title: "Service plan", canEdit: false });
    expect((await marketer.send<NoteDoc>("GET", `/api/notes/${plan.id}`)).canEdit).toBe(false);
    expect((await marketer.call("PUT", `/api/notes/${plan.id}`, { content: body("Mine"), updatedAt: plan.updatedAt })).status).toBe(403);
    expect((await marketer.call("POST", "/api/notes", { title: "Mine", space: "company", place })).status).toBe(403);
    // Reading the event is enough to keep a note of one's own on it.
    expect((await add(marketer, place, "personal", "Photo spots")).canEdit).toBe(true);
    // Another salesperson can't open the event, so its notes aren't there either.
    expect((await seller.call("GET", `/api/notes/places/event/${event.id}`)).status).toBe(404);
    expect((await seller.call("GET", `/api/notes/${plan.id}`)).status).toBe(404);
    expect((await seller.call("POST", "/api/notes", { title: "Mine", space: "personal", place })).status).toBe(404);
  });

  it("never changes a note's space or place", async () => {
    const event = await newEvent();
    const place = { kind: "event", key: event.id } as const;
    const plan = await add(manager, place, "company", "Service plan");
    for (const extra of [{ space: "personal" }, { ownerId: manager.id }, { place: { kind: "page", key: "staffing" } }]) {
      expect((await manager.call("PATCH", `/api/notes/${plan.id}`, { title: "Plan", ...extra })).status).toBe(400);
      expect((await manager.call("PUT", `/api/notes/${plan.id}`, { content: body("x"), updatedAt: plan.updatedAt, ...extra })).status).toBe(400);
    }
    expect(await manager.send("GET", `/api/notes/${plan.id}`)).toEqual(plan);
  });

  it("pins neither a personal note nor an event's, and the pinned card never shows one", async () => {
    const event = await newEvent();
    const place = { kind: "event", key: event.id } as const;
    const mine = await add(manager, place, "personal", "Mine");
    const plan = await add(manager, place, "company", "Service plan");
    const tab = await add(manager, { kind: "page", key: "staffing" }, "personal", "Tab note");
    for (const note of [mine, plan, tab]) expect((await manager.call("POST", `/api/notes/${note.id}/pin`)).status).toBe(400);
    expect(await manager.send("GET", "/api/notes/pinned")).toBeNull();
    // Nor does the database hold a pinned or role-limited personal note.
    for (const set of [{ pinned: true }, { editRoles: ["admin"] }, { ownerId: null }])
      await expect(db.update(schema.notesDocs).set(set).where(eq(schema.notesDocs.id, mine.id))).rejects.toThrow();
  });

  it("refuses a save from an older version in both spaces", async () => {
    const event = await newEvent();
    for (const space of ["company", "personal"] as const) {
      const note = await add(manager, { kind: "event", key: event.id }, space, "Plan");
      await save(manager, note, "First");
      const stale = await manager.call("PUT", `/api/notes/${note.id}`, { content: body("Second"), updatedAt: note.updatedAt });
      expect(stale.status).toBe(409);
      expect(((await stale.json()) as { error: { code: string } }).error.code).toBe("STALE");
      const forced = await manager.send<NoteDoc>("PUT", `/api/notes/${note.id}`, { content: body("Second"), updatedAt: note.updatedAt, force: true });
      expect(JSON.stringify(forced.content)).toContain("Second");
    }
  });

  it("shows the Company notes, never a personal one, where the event's notes are read", async () => {
    const event = await newEvent({ eventNotes: paragraphsDoc("Nut allergy at table 4") });
    const place = { kind: "event", key: event.id } as const;
    await save(admin, await add(admin, place, "personal", "Mine"), "They may cancel");
    const kitchen = () => admin.send<KitchenEventMenu>("GET", `/api/kitchen/events/${event.id}`);
    expect((await kitchen()).eventNotes).toEqual(paragraphsDoc("Nut allergy at table 4"));
    // A second note follows the first, each under its title.
    const loadIn = await save(manager, await add(manager, place, "company", "Load-in"), "Side door");
    const both = JSON.stringify((await kitchen()).eventNotes);
    for (const text of ["Event notes", "Nut allergy at table 4", "Load-in", "Side door"]) expect(both).toContain(text);
    expect(both).not.toContain("cancel");
    expect(JSON.stringify((await admin.send<FlowEvent>("GET", `/api/events/${event.id}`)).eventNotes)).toBe(both);
    // A deleted note leaves them.
    await manager.send("POST", `/api/notes/${loadIn.id}/archive`);
    expect((await kitchen()).eventNotes).toEqual(paragraphsDoc("Nut allergy at table 4"));
    expect((await eventNotesText(db, [event.id])).size).toBe(1);
  });

  it("announces a Company change to every screen and a personal one to its author alone", async () => {
    const event = await newEvent();
    const place = { kind: "event", key: event.id } as const;
    publish.mockClear();
    const plan = await add(manager, place, "company", "Service plan");
    expect(publish.mock.lastCall).toEqual([env, ["notes", "record-notes"]]);
    const mine = await add(manager, place, "personal", "Mine");
    expect(publish.mock.lastCall).toEqual([env, ["notes"], undefined, manager.id]);
    publish.mockClear();
    await manager.send("PATCH", `/api/notes/${plan.id}`, { title: "Plan" });
    await save(manager, mine, "Mine");
    await manager.send("POST", `/api/notes/${mine.id}/archive`);
    expect(publish.mock.calls.map((call) => (call as unknown[])[3])).toEqual([undefined, manager.id, manager.id]);
  });
});

describe("a lead's notes", () => {
  it("starts with the new lead's notes and shows the latest Company note in the list", async () => {
    const lead = await newLead({ notes: paragraphsDoc("Wants a taco bar") });
    const place = { kind: "lead", key: lead.id } as const;
    const notes = await list(admin, place);
    expect(notes.company.notes.map((note) => [note.title, note.updatedBy])).toEqual([["Lead notes", "Avery Admin"]]);
    expect(notes.personal.count).toBe(0);
    const row = async () => (await admin.send<Lead[]>("GET", "/api/leads")).find((each) => each.id === lead.id)!;
    expect((await row()).notes).toEqual(paragraphsDoc("Wants a taco bar"));
    // A personal note never shows there; a Company note with no text yet neither.
    await save(admin, await add(admin, place, "personal", "Mine"), "Hard to reach");
    const call = await add(manager, place, "company", "Call");
    expect((await row()).notes).toEqual(paragraphsDoc("Wants a taco bar"));
    await save(manager, call, "Asked for a quote");
    expect(JSON.stringify((await row()).notes)).toContain("Asked for a quote");
    expect((await latestLeadNotes(db, [lead.id])).size).toBe(1);
    const sorted = await admin.send<Lead[]>("GET", "/api/leads?sort=notes&direction=desc");
    expect(sorted.map((each) => each.id)).toContain(lead.id);
  });

  it("keeps the lead's notes with the lead when its event is made", async () => {
    const lead = await newLead({ notes: paragraphsDoc("Wants a taco bar"), eventName: "Synthetic fiesta", eventDate: "2027-05-01" });
    const mine = await add(admin, { kind: "lead", key: lead.id }, "personal", "Mine");
    const closed = await admin.send<Lead>("POST", `/api/leads/${lead.id}/status`, { status: "closed", override: true });
    const eventId = closed.event!.id;
    const onEvent = await list(admin, { kind: "event", key: eventId });
    expect([onEvent.company.count, onEvent.personal.count]).toEqual([0, 0]);
    const onLead = await list(admin, { kind: "lead", key: lead.id });
    expect(titles(onLead.company)).toEqual(["Lead notes"]);
    expect(onLead.personal.notes.map((note) => note.id)).toEqual([mine.id]);
  });

  it("follows the lead's own rules", async () => {
    const lead = await newLead();
    const place = { kind: "lead", key: lead.id } as const;
    const note = await add(manager, place, "company", "Call");
    // Marketing opens no lead; a salesperson only their own.
    for (const other of [marketer, seller]) {
      expect((await other.call("GET", `/api/notes/places/lead/${lead.id}`)).status).toBeGreaterThanOrEqual(403);
      expect((await other.call("GET", `/api/notes/${note.id}`)).status).toBe(404);
    }
    await db.insert(schema.leadSalespeople).values({ leadId: lead.id, userId: seller.id });
    await db.update(schema.leads).set({ assignedSalespersonId: seller.id }).where(eq(schema.leads.id, lead.id));
    expect((await seller.send<NoteDoc>("GET", `/api/notes/${note.id}`)).canEdit).toBe(true);
  });
});

describe("a proposal's notes", () => {
  const newProposal = async () => {
    const lead = await newLead();
    const proposal = await admin.send<ProposalDetail>("POST", "/api/proposals", { leadId: lead.id, title: "Synthetic dinner" }, 201);
    return { lead, proposal, place: { kind: "proposal", key: proposal.id } as const };
  };

  it("reads as the proposal does: its Company notes for whoever opens it, a personal one for its author alone", async () => {
    const { lead, proposal, place } = await newProposal();
    const shared = await save(manager, await add(manager, place, "company", "Menu call"), "Swap the soup");
    const mine = await save(manager, await add(manager, place, "personal", "Budget worry"), "They may cancel");
    const [version] = await manager.send<VersionEntry[]>("GET", `/api/notes/${mine.id}/history`);
    const seen = await list(admin, place);
    expect([titles(seen.company), titles(seen.personal), seen.canAdd]).toEqual([["Menu call"], [], true]);
    expect((await admin.send<NoteDoc>("GET", `/api/notes/${shared.id}`))).toMatchObject({ content: body("Swap the soup"), canEdit: true, place });
    for (const [method, path, input] of everyRoute(mine, version.id))
      expect((await admin.call(method, path, input)).status, `${method} ${path}`).toBe(404);
    expect(JSON.stringify(await db.select().from(schema.auditLog))).not.toContain("They may cancel");
    // Marketing opens no proposal; a salesperson only their own.
    for (const other of [marketer, seller]) {
      expect((await other.call("GET", `/api/notes/places/proposal/${proposal.id}`)).status).toBeGreaterThanOrEqual(403);
      expect((await other.call("GET", `/api/notes/${shared.id}`)).status).toBe(404);
    }
    // They are the proposal's own: its lead's card has none, and neither pins.
    const onLead = await list(admin, { kind: "lead", key: lead.id });
    expect([onLead.company.count, onLead.personal.count]).toEqual([0, 0]);
    expect((await manager.call("POST", `/api/notes/${shared.id}/pin`)).status).toBe(400);
    expect(titles((await list(admin, { kind: "page", key: "documents" })).company)).toEqual([]);
  });

  it("lets whoever reads the proposal but may not edit it read its Company notes, change none and keep their own", async () => {
    const { place } = await newProposal();
    const note = await add(manager, place, "company", "Menu call");
    // Another file may have emptied the table: a level nobody stored is added.
    const setLevel = (level: Level) => db.insert(schema.rolePermissions).values({ role: "sales_manager", area: "proposals", level })
      .onConflictDoUpdate({ target: [schema.rolePermissions.role, schema.rolePermissions.area], set: { level } });
    await setLevel("read");
    try {
      const reader = as("manager", { loadPolicy: true, isolateCaches: false });
      const seen = await list(reader, place);
      expect([titles(seen.company), seen.canAdd, seen.company.notes[0].canEdit]).toEqual([["Menu call"], false, false]);
      expect((await reader.call("POST", "/api/notes", { title: "Mine now", space: "company", place })).status).toBe(403);
      expect((await reader.call("PUT", `/api/notes/${note.id}`, { content: body("Mine now"), updatedAt: note.updatedAt })).status).toBe(403);
      expect((await reader.call("PATCH", `/api/notes/${note.id}`, { title: "Mine now" })).status).toBe(403);
      expect((await reader.call("POST", `/api/notes/${note.id}/archive`)).status).toBe(403);
      expect((await add(reader, place, "personal", "Reminder")).canEdit).toBe(true);
    } finally {
      await setLevel(defaultMatrix.sales_manager.proposals);
    }
  });

  it("goes with the proposal when it is deleted, comes back with it, and is deleted with it for good", async () => {
    const { proposal, place } = await newProposal();
    const shared = await add(manager, place, "company", "Menu call");
    const mine = await add(manager, place, "personal", "Budget worry");
    await admin.send("DELETE", `/api/proposals/${proposal.id}`);
    expect((await manager.call("GET", `/api/notes/places/proposal/${proposal.id}`)).status).toBe(404);
    expect((await manager.call("GET", `/api/notes/${shared.id}`)).status).toBe(404);
    await admin.send("POST", "/api/deletions/proposal/restore", { ids: [proposal.id] });
    const back = await list(manager, place);
    expect([back.company.notes[0].id, back.personal.notes[0].id]).toEqual([shared.id, mine.id]);
    await admin.send("DELETE", `/api/proposals/${proposal.id}`);
    await admin.send("POST", "/api/deletions/proposal/purge", { ids: [proposal.id] });
    expect(await db.select().from(schema.notesDocs)).toEqual([]);
  });
});

describe("the notes about a person, on their profile", () => {
  const place = { kind: "staff", key: people.helper.id } as const;
  const about = async (who: Person, id: string = people.helper.id) =>
    [(await who.send<StaffMember>("GET", `/api/staff/${id}`)).notes, (await who.send<StaffMember[]>("GET", "/api/staff")).find((member) => member.id === id)!.notes];

  it("keeps a personal note to the manager who wrote it", async () => {
    const mine = await save(manager, await add(manager, place, "personal", "Pay review"), "Ask about a raise");
    const [version] = await manager.send<VersionEntry[]>("GET", `/api/notes/${mine.id}/history`);
    expect(titles((await list(manager, place)).personal)).toEqual(["Pay review"]);
    for (const other of [admin, seller, helper]) {
      const seen = await list(other, place);
      expect([seen.company.count, seen.personal.count]).toEqual([0, 0]);
      for (const [method, path, input] of everyRoute(mine, version.id))
        expect((await other.call(method, path, input)).status, `${method} ${path}`).toBe(404);
    }
    expect(JSON.stringify(await db.select().from(schema.auditLog))).not.toContain("Ask about a raise");
    // Nor do the directory and its exports have it, for its author either.
    for (const who of [admin, manager]) expect(await about(who)).toEqual(["", ""]);
  });

  it("shows a Company note to whoever reads Contact details, and not to the person when they don't", async () => {
    const note = await save(admin, await add(admin, place, "company", "Certificates"), "Certified forklift driver");
    const [version] = await admin.send<VersionEntry[]>("GET", `/api/notes/${note.id}/history`);
    const seen = await list(manager, place);
    expect([titles(seen.company), seen.readsCompany, seen.canAdd, seen.company.notes[0].canEdit]).toEqual([["Certificates"], true, false, false]);
    expect((await manager.send<NoteDoc>("GET", `/api/notes/${note.id}`)).content).toEqual(body("Certified forklift driver"));
    expect(await about(manager)).toEqual(["Certified forklift driver", "Certified forklift driver"]);
    // The person: no list, no count, no way in by id, and nothing in the directory.
    const own = await list(helper, place);
    expect(own).toMatchObject({ readsCompany: false, canAdd: false, company: { count: 0, notes: [] } });
    for (const [method, path, input] of everyRoute(note, version.id))
      expect((await helper.call(method, path, input)).status, `${method} ${path}`).toBe(404);
    expect((await helper.call("POST", "/api/notes", { title: "Mine", space: "company", place })).status).toBe(403);
    expect(await about(helper)).toEqual([null, null]);
    // They still keep notes of their own there.
    expect((await add(helper, place, "personal", "Shift swaps")).canEdit).toBe(true);
    expect(await about(helper)).toEqual([null, null]);
  });

  it("lets only whoever manages users add, change and delete a Company note", async () => {
    const note = await add(admin, place, "company", "Certificates");
    for (const reader of [manager, seller, marketer]) {
      expect((await reader.call("POST", "/api/notes", { title: "Mine", space: "company", place })).status).toBe(403);
      expect((await reader.call("PUT", `/api/notes/${note.id}`, { content: body("Mine"), updatedAt: note.updatedAt })).status).toBe(403);
      expect((await reader.call("PATCH", `/api/notes/${note.id}`, { title: "Mine" })).status).toBe(403);
      expect((await reader.call("POST", `/api/notes/${note.id}/archive`)).status).toBe(403);
    }
    expect((await admin.call("POST", `/api/notes/${note.id}/pin`)).status).toBe(400);
    await admin.send("POST", `/api/notes/${note.id}/archive`);
    expect((await list(admin, place)).company.count).toBe(0);
  });

  it("is not on a Notes tab, and 404s for someone who isn't in the directory", async () => {
    await add(admin, place, "company", "Certificates");
    expect(titles((await list(admin, { kind: "page", key: "staffing" })).company)).toEqual([]);
    expect((await admin.call("GET", "/api/notes/places/staff/c9340000-0000-4000-8000-0000000000ff")).status).toBe(404);
  });

  it("goes with the person when they are deleted, comes back with them, and is deleted with them for good", async () => {
    const shared = await add(admin, place, "company", "Certificates");
    const mine = await add(manager, place, "personal", "Pay review");
    await admin.send("POST", "/api/deletions/staff_member", { ids: [people.helper.id] });
    expect((await admin.call("GET", `/api/notes/places/staff/${people.helper.id}`)).status).toBe(404);
    expect((await admin.call("GET", `/api/notes/${shared.id}`)).status).toBe(404);
    await admin.send("POST", "/api/deletions/staff_member/restore", { ids: [people.helper.id] });
    expect((await list(admin, place)).company.notes[0].id).toBe(shared.id);
    expect((await list(manager, place)).personal.notes[0].id).toBe(mine.id);
    await admin.send("POST", "/api/deletions/staff_member", { ids: [people.helper.id] });
    await admin.send("POST", "/api/deletions/staff_member/purge", { ids: [people.helper.id] });
    expect(await db.select().from(schema.notesDocs)).toEqual([]);
  });
});

describe("a Notes tab's personal notes", () => {
  it("shows them on their own tab to their author, beside the Company notes every tab lists", async () => {
    await add(manager, { kind: "page", key: "documents" }, "company", "Kitchen rules");
    const mine = await add(manager, { kind: "page", key: "staffing" }, "personal", "Hiring");
    const staffing = await list(manager, { kind: "page", key: "staffing" });
    expect([titles(staffing.company), titles(staffing.personal)]).toEqual([["Kitchen rules"], ["Hiring"]]);
    const marketing = await list(manager, { kind: "page", key: "marketing" });
    expect([titles(marketing.company), titles(marketing.personal)]).toEqual([["Kitchen rules"], []]);
    expect(titles((await list(admin, { kind: "page", key: "staffing" })).personal)).toEqual([]);
    expect((await admin.call("GET", `/api/notes/${mine.id}`)).status).toBe(404);
    expect((await admin.call("GET", "/api/notes/places/page/kitchen")).status).toBe(404);
  });
});

describe("removing an account", () => {
  it("deletes the person's personal notes and their versions for good, and keeps their Company notes", async () => {
    const gone = as("marketer");
    const event = await newEvent();
    const mine = await save(gone, await add(gone, { kind: "event", key: event.id }, "personal", "Photo spots"), "By the arch");
    const shared = await add(gone, { kind: "page", key: "marketing" }, "company", "Captions");
    await admin.send("POST", "/api/deletions/staff_member", { ids: [gone.id] });
    const result = await admin.send<PurgeResult>("POST", "/api/deletions/staff_member/purge", { ids: [gone.id] });
    expect(result).toEqual({ purged: [gone.id], skipped: [] });
    expect(await db.select().from(schema.notesDocs).where(eq(schema.notesDocs.id, mine.id))).toEqual([]);
    expect(await db.select().from(schema.noteVersions)).toEqual([]);
    expect((await admin.send<NoteDoc>("GET", `/api/notes/${shared.id}`)).title).toBe("Captions");
  });
});
