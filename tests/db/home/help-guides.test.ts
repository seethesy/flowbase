import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq } from "drizzle-orm";
import * as schema from "../../../worker/db/schema";
import { createApp } from "../../../worker/app";
import type { RunWithDb } from "../../../worker/hono";
import type { Role } from "../../../shared/access";
import type { Guide, GuideSummary } from "../../../shared/help-guides";

// Help guides against the CI Postgres service. The starter guides
// come from migration 0171; this file adds its own guides (created by the
// Admin below) and deletes only those, so the starter rows stay.
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL must point to the disposable CI Postgres service.");
const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema });
const withDb: RunWithDb = (_env, run) => run(db);
const ids: Record<"admin" | "sales_manager" | "kitchen_staff" | "salesperson", string> = {
  admin: "b8000000-0000-4000-8000-000000000001",
  sales_manager: "b8000000-0000-4000-8000-000000000002",
  kitchen_staff: "b8000000-0000-4000-8000-000000000003",
  salesperson: "b8000000-0000-4000-8000-000000000004",
};
const requestAs = (role: keyof typeof ids, method: string, path: string, body?: unknown) =>
  createApp({ withDb, resolveActor: async () => ({ userId: ids[role], role: role as Role }) })
    .request(path, { method, ...(body !== undefined ? { body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" } } : {}) }, { ASSETS: { fetch } });
const content = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const input = {
  title: "Approve a proposal",
  area: "Sales",
  path: "/help",
  roles: ["sales_manager"],
  published: true,
  steps: [
    { title: "Open the proposal", content: content("From Proposals"), target: { key: "proposals.new-proposal", path: "/proposals" } },
    { title: "Press Approve", content: content("Top right") },
    { title: "Start a lead", content: content("Leads"), target: { key: "leads.new-lead", path: "/leads" } },
  ],
};
const titles = (rows: GuideSummary[]) => rows.map((row) => row.title);

beforeAll(async () => { await migrate(db, { migrationsFolder: "drizzle" }); });
afterEach(async () => { await db.delete(schema.helpGuides).where(eq(schema.helpGuides.createdBy, ids.admin)); });
afterAll(async () => { await client.end(); });

describe("help guides", () => {
  it("a guide limited to Sales Manager is listed for a Sales Manager and not for Kitchen Staff", async () => {
    const created = await requestAs("admin", "POST", "/api/help-guides", input);
    expect(created.status).toBe(201);
    const guide = await created.json() as Guide;
    const forManager = await (await requestAs("sales_manager", "GET", "/api/help-guides")).json() as GuideSummary[];
    const forKitchen = await (await requestAs("kitchen_staff", "GET", "/api/help-guides")).json() as GuideSummary[];
    expect(titles(forManager)).toContain("Approve a proposal");
    expect(titles(forKitchen)).not.toContain("Approve a proposal");
    expect((await requestAs("kitchen_staff", "GET", `/api/help-guides/${guide.id}`)).status).toBe(404);
    expect((await requestAs("sales_manager", "GET", `/api/help-guides/${guide.id}`)).status).toBe(200);
  });

  it("a non-Admin cannot create, edit, reorder or delete a guide (403)", async () => {
    expect((await requestAs("sales_manager", "POST", "/api/help-guides", input)).status).toBe(403);
    const guide = await (await requestAs("admin", "POST", "/api/help-guides", input)).json() as Guide;
    expect((await requestAs("sales_manager", "PUT", `/api/help-guides/${guide.id}`, { ...input, version: 1 })).status).toBe(403);
    expect((await requestAs("salesperson", "POST", "/api/help-guides/reorder", { ids: [guide.id] })).status).toBe(403);
    expect((await requestAs("sales_manager", "POST", `/api/help-guides/${guide.id}/archive`)).status).toBe(403);
    expect((await requestAs("sales_manager", "GET", "/api/help-guides?all=true")).status).toBe(403);
    // The Admin's edit takes, and a stale one is refused.
    const edited = await requestAs("admin", "PUT", `/api/help-guides/${guide.id}`, { ...input, title: "Approve it", version: 1 });
    expect(edited.status).toBe(200);
    expect((await edited.json() as Guide).version).toBe(2);
    expect((await requestAs("admin", "PUT", `/api/help-guides/${guide.id}`, { ...input, version: 1 })).status).toBe(409);
  });

  it("Help lists the starter guides from the migrations, in order", async () => {
    const list = await (await requestAs("admin", "GET", "/api/help-guides")).json() as GuideSummary[];
    expect(titles(list).slice(0, 6)).toEqual([
      "Add a lead and send a proposal",
      "Build a BEO from an event",
      "Count stock and make an order list",
      "Plan an event's kitchen menu",
      "Set my availability",
      "Log and send my hours",
    ]);
    const lead = await (await requestAs("salesperson", "GET", `/api/help-guides/${list[0].id}`)).json() as Guide;
    expect(lead.steps).toHaveLength(1);
    expect(lead.steps[0].target).toEqual({ key: "leads.new-lead", path: "/leads" });
    // The step names the button as the screen does.
    expect(JSON.stringify(lead.steps[0].content)).toContain("Press New Lead and fill in");
    // Kitchen Staff can't open Leads, so its guide isn't listed for them.
    const kitchen = await (await requestAs("kitchen_staff", "GET", "/api/help-guides")).json() as GuideSummary[];
    expect(titles(kitchen)).not.toContain("Add a lead and send a proposal");
    expect(titles(kitchen)).toContain("Set my availability");
  });

  it("stores each step's target key and path and returns the steps in order", async () => {
    const guide = await (await requestAs("admin", "POST", "/api/help-guides", input)).json() as Guide;
    const read = await (await requestAs("sales_manager", "GET", `/api/help-guides/${guide.id}`)).json() as Guide;
    expect(read.steps.map((step) => step.title)).toEqual(["Open the proposal", "Press Approve", "Start a lead"]);
    expect(read.steps.map((step) => step.target)).toEqual([
      { key: "proposals.new-proposal", path: "/proposals" }, null, { key: "leads.new-lead", path: "/leads" },
    ]);
    expect(read.steps.every((step) => step.screenshotUrl === null)).toBe(true);
  });

  it("keeps drafts for Admins, reorders, and deletes", async () => {
    const draft = await (await requestAs("admin", "POST", "/api/help-guides", { ...input, roles: [], published: false })).json() as Guide;
    expect(titles(await (await requestAs("sales_manager", "GET", "/api/help-guides")).json() as GuideSummary[])).not.toContain(draft.title);
    const all = await (await requestAs("admin", "GET", "/api/help-guides?all=true")).json() as GuideSummary[];
    expect(all.at(-1)?.id).toBe(draft.id);
    const order = [draft.id, ...all.filter((row) => row.id !== draft.id).map((row) => row.id)];
    const reordered = await (await requestAs("admin", "POST", "/api/help-guides/reorder", { ids: order })).json() as GuideSummary[];
    expect(reordered[0].id).toBe(draft.id);
    expect((await requestAs("admin", "POST", `/api/help-guides/${draft.id}/archive`)).status).toBe(200);
    expect((await requestAs("admin", "GET", `/api/help-guides/${draft.id}`)).status).toBe(404);
    // Put the starter guides back in their order for the files after this one.
    await requestAs("admin", "POST", "/api/help-guides/reorder", { ids: order.slice(1) });
  });
});
