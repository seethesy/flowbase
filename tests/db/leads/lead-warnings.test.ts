import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import { createLead } from "../../../worker/records/leads/leads";
import type { RunWithDb } from "../../../worker/hono";
import type { Actor, Role } from "../../../shared/access";
import type { Lead, LeadIntake } from "../../../shared/leads";
import type { FlowEvent } from "../../../shared/core-records";

// A record's warnings: Needs review and Possible duplicate, each
// dismissed for everyone and logged in the record's history. A dismissed
// warning comes back when a cause that went away is true again, or a new cause
// appears.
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
  admin: "a4360000-0000-4000-8000-000000000001",
  manager: "a4360000-0000-4000-8000-000000000002",
  kitchen: "a4360000-0000-4000-8000-000000000003",
};
const signedInAs = (userId: string, role: Role) => {
  const actor: Actor = { userId, role, employmentType: "full_time" };
  const app = createApp({ withDb, resolveActor: async () => actor });
  const call = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
    }, env);
  return {
    call,
    get: async <T>(path: string) => {
      const response = await call("GET", path);
      expect(response.status).toBe(200);
      return (await response.json()) as T;
    },
    dismiss: (id: string, kind: string) => call("POST", `/api/leads/${id}/warnings/${kind}/dismiss`, {}),
  };
};
const admin = signedInAs(people.admin, "admin");
const manager = signedInAs(people.manager, "sales_manager");
const kitchen = signedInAs(people.kitchen, "kitchen_lead");

let n = 0;
const seed = async (overrides: Partial<LeadIntake> = {}) =>
  (await createLead(db, {
    channel: "webhook",
    source: "Bark",
    sourceLeadId: `bark-436-${(n += 1)}`,
    name: `Person ${n}`,
    email: `person${n}@example.com`,
    phone: "",
    eventDate: "2026-12-12",
    ...overrides,
  })).id;
const warnings = async (id: string, who = admin) => (await who.get<Lead>(`/api/leads/${id}`)).warnings;
const needsReviewList = async () => (await admin.get<Lead[]>("/api/leads?needsReview=true")).map((lead) => lead.id);

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
});
beforeEach(async () => {
  await db.execute(
    sql`truncate table influencer_posts, event_influencers, influencer_activity, influencer_channels, influencers, marketing_orders, canva_designs, invoices, event_inventory_links, event_card_choices, event_drinks, pull_list_pullers, closeout_lines, event_closeouts, truck_assignments, event_planning_outputs, pull_list_lines, pull_lists, beo_checklist_items, beo_run_of_show, beo_areas, beo_changes, beos, kitchen_menu_lines, kitchen_menus, event_planning_steps, event_planning, consumable_allocations, event_requirements, event_bar_tiers, reservation_conflicts, reservations, lead_warning_dismissals, lead_duplicates, lead_status_history, lead_salespeople, leads, audit_log, event_status_history, event_staff_slots, event_shifts, proposal_mappings, proposal_change_log, proposal_version_mappings, contracts, addendums, proposal_versions, proposal_stage_history, proposals, event_areas, event_timeline_entries, payment_schedule_items, payments, event_salespeople, events, venue_contacts, venue_areas, venues, client_contacts, client_salespeople, clients, ingest_receipts, jobs`,
  );
  await db.insert(schema.users).values(
    ([["admin", "admin"], ["manager", "sales_manager"], ["kitchen", "kitchen_lead"]] as const).map(([name, role], i) => ({
      id: people[name],
      email: `${name}@warnings.example`,
      name: name[0].toUpperCase() + name.slice(1),
      role,
      mobile: `20255543${i}`,
      status: "active" as const,
    })),
  ).onConflictDoUpdate({ target: schema.users.id, set: { role: sql`excluded.role`, status: "active", archivedAt: null } });
});
afterAll(async () => {
  await db.execute(sql`truncate table lead_warning_dismissals`);
  await client.end();
});

describe("record warnings", () => {
  it("lists why Needs review shows: no event date, no email or phone", async () => {
    const id = await seed({ eventDate: null, email: "" });
    expect(await warnings(id)).toEqual([{ kind: "needs_review", causes: ["no_date", "no_contact"] }]);
    expect(await needsReviewList()).toEqual([id]);
    const fine = await seed();
    expect(await warnings(fine)).toEqual([]);
  });

  it("dismisses for everyone, logs it in the record's history and leaves the Needs review filter", async () => {
    const id = await seed({ eventDate: null });
    const response = await admin.dismiss(id, "needs_review");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ needsReview: false, warnings: [] });
    expect(await warnings(id, manager)).toEqual([]);
    expect(await needsReviewList()).toEqual([]);
    const [row] = await db.select().from(schema.leadWarningDismissals);
    expect(row).toMatchObject({ eventId: id, warning: "needs_review", cause: "no_date", createdBy: people.admin, archivedAt: null });
    const history = await admin.get<{ changes: Record<string, { before: unknown; after: unknown }> }[]>(`/api/events/${id}/history`);
    expect(history.map((entry) => entry.changes.warningDismissed).filter(Boolean)).toEqual([
      { before: null, after: "Needs review: No event date" },
    ]);
    // An unrelated change doesn't bring it back.
    expect((await admin.call("PUT", `/api/leads/${id}`, { guestCount: 40 })).status).toBe(200);
    expect(await warnings(id)).toEqual([]);
  });

  it("brings a dismissed cause back when it goes away and is true again", async () => {
    const id = await seed({ email: "" });
    expect((await admin.dismiss(id, "needs_review")).status).toBe(200);
    expect(await warnings(id)).toEqual([]);
    expect((await admin.call("PUT", `/api/leads/${id}`, { phone: "202-555-0101" })).status).toBe(200);
    expect(await warnings(id)).toEqual([]);
    expect((await admin.call("PUT", `/api/leads/${id}`, { phone: "" })).status).toBe(200);
    expect(await warnings(id)).toEqual([{ kind: "needs_review", causes: ["no_contact"] }]);
    expect(await needsReviewList()).toEqual([id]);
  });

  it("shows only the causes not dismissed: a new one brings the warning back", async () => {
    const id = await seed({ email: "" });
    expect((await admin.dismiss(id, "needs_review")).status).toBe(200);
    expect((await admin.call("PUT", `/api/leads/${id}`, { eventDate: null })).status).toBe(200);
    expect(await warnings(id)).toEqual([{ kind: "needs_review", causes: ["no_date"] }]);
  });

  it("dismisses a possible duplicate until a new one appears", async () => {
    const first = await seed({ email: "same@example.com" });
    await seed({ email: "same@example.com" });
    expect((await warnings(first))?.map((warning) => warning.kind)).toEqual(["possible_duplicate"]);
    expect((await admin.get<Lead[]>("/api/leads")).find((lead) => lead.id === first)?.possibleDuplicate).toBe(true);
    expect((await admin.dismiss(first, "possible_duplicate")).status).toBe(200);
    expect(await warnings(first)).toEqual([]);
    expect((await admin.get<Lead[]>("/api/leads")).find((lead) => lead.id === first)?.possibleDuplicate).toBe(false);
    await seed({ email: "same@example.com" });
    const back = await warnings(first);
    expect(back).toHaveLength(1);
    expect(back?.[0]).toMatchObject({ kind: "possible_duplicate" });
    expect(back?.[0].causes).toHaveLength(1);
  });

  it("lets only whoever may update the lead dismiss, and only a warning that shows", async () => {
    const id = await seed({ eventDate: null });
    expect((await kitchen.dismiss(id, "needs_review")).status).toBe(403);
    expect((await admin.dismiss(id, "nonsense")).status).toBe(404);
    expect((await admin.dismiss(id, "possible_duplicate")).status).toBe(409);
    expect(await warnings(id)).toEqual([{ kind: "needs_review", causes: ["no_date"] }]);
  });
});

// Only records that came in as leads are ever flagged Needs review.
// New event saves "app" (Added in app), BEO import "import"; neither is
// flagged, whatever it is missing.
describe("event origin", () => {
  const channelOf = async (id: string) =>
    (await db.select({ channel: schema.events.channel }).from(schema.events).where(sql`${schema.events.id} = ${id}`))[0].channel;
  const json = async <T>(response: Response, status = 201) => {
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as T;
  };

  it("a New event with no client, email or phone is Added in app and never needs review", async () => {
    const event = await json<FlowEvent>(await admin.call("POST", "/api/events", { title: "Bare dinner", date: "2026-12-12", startTime: "18:00" }));
    expect(await channelOf(event.id)).toBe("app");
    const lead = await admin.get<Lead>(`/api/leads/${event.id}`);
    expect(lead).toMatchObject({ channel: "app", source: "", needsReview: false, warnings: [] });
    expect(await needsReviewList()).toEqual([]);
    const listed = (await admin.get<Lead[]>("/api/leads")).find((row) => row.id === event.id);
    expect(listed?.warnings ?? []).toEqual([]);
  });

  it("an event made by BEO import is saved as import and never needs review", async () => {
    const result = await json<{ eventId: string }>(await admin.call("POST", "/api/beos/import", {
      newEvent: { title: "Sample Harbor Reunion", date: "2026-12-20", startTime: "17:00" },
      fileName: "reunion.docx",
    }));
    expect(await channelOf(result.eventId)).toBe("import");
    expect(await warnings(result.eventId)).toEqual([]);
    expect(await needsReviewList()).toEqual([]);
  });

  it("a New lead with no date and no email or phone still needs review", async () => {
    const lead = await json<Lead>(await admin.call("POST", "/api/leads", { source: "Phone", name: "Walk-in" }));
    expect(await channelOf(lead.id)).toBe("manual");
    expect(await warnings(lead.id)).toEqual([{ kind: "needs_review", causes: ["no_date", "no_contact"] }]);
    expect(await needsReviewList()).toEqual([lead.id]);
  });

  it("the backfill makes a manual event with no lead-create audit row Added in app and keeps a New lead manual", async () => {
    const lead = await json<Lead>(await admin.call("POST", "/api/leads", { source: "Phone", name: "Caller" }));
    const event = await json<FlowEvent>(await admin.call("POST", "/api/events", { title: "Old event", date: "2026-12-12", startTime: "18:00" }));
    // Saved before this change: New event wrote "manual", as New lead does.
    await db.update(schema.events).set({ channel: "manual" }).where(sql`${schema.events.id} = ${event.id}`);
    expect(await needsReviewList()).toEqual(expect.arrayContaining([lead.id, event.id]));
    await client.unsafe(await readFile("drizzle/0190_flow_810_event_origin_backfill.sql", "utf8"));
    expect(await channelOf(event.id)).toBe("app");
    expect(await channelOf(lead.id)).toBe("manual");
    expect(await needsReviewList()).toEqual([lead.id]);
  });
});
