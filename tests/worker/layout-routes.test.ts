// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import { ApiError, type AppEnv, type RunWithDb } from "../../worker/hono";
import type { Actor } from "../../shared/access";
import { fieldProjection } from "../../worker/fields";
import { getLayout, resetLayout, saveLayout } from "../../worker/records/settings/layout";

// Page layouts: routes, the layout.edit permission and server-side
// validation; fields= projection and card queries.
vi.mock("../../worker/records/settings/layout", () => ({
  getLayout: vi.fn(),
  listLayouts: vi.fn(),
  saveLayout: vi.fn(),
  resetLayout: vi.fn(),
}));

const userId = "54000000-0000-4000-8000-000000000001";
const admin: Actor = { userId, role: "admin" };
let actor: Actor = admin;
const withDb: RunWithDb = (_env, run) => run({} as Db);
const app = createApp({ withDb, resolveActor: async () => actor });
const send = (path: string, method = "GET", body?: unknown) =>
  app.request(
    path,
    {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    },
    { ASSETS: { fetch } },
  );
const layout = {
  version: 6,
  grid: { rows: [{ height: 900, cols: [5000, 5000], merges: [], stacks: [] }] },
  blocks: [{ kind: "builtin", id: "notes", x: 0, y: 0, w: 1, h: 1, style: { background: "#edf3ee" } }],
  tables: {},
  fieldBoxes: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  actor = admin;
  vi.mocked(getLayout).mockResolvedValue(null);
  vi.mocked(saveLayout).mockImplementation(async (_db, _actor, pageKey, doc) => ({
    pageKey,
    layout: doc,
    updatedAt: "2026-11-20T12:00:00.000Z",
    updatedBy: userId,
  }));
  vi.mocked(resetLayout).mockResolvedValue(true);
});

it("gives every signed-in role the page's layout, or null for the code default", async () => {
  for (const role of ["admin", "salesperson", "kitchen_staff", "staff"] as const) {
    actor = { userId, role };
    const response = await send("/api/layout/leads.detail");
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  }
});

it("closes up a Marketing tab's removed Notes and Canva designs cards: no gap, the table keeps its place", async () => {
  const rows = (...specs: [number, number[]][]) => specs.map(([height, cols]) => ({ height, cols, merges: [], stacks: [] }));
  const saved = (pageKey: string, grid: unknown, blocks: unknown[]) =>
    vi.mocked(getLayout).mockResolvedValue({
      pageKey,
      layout: { version: 8, grid, blocks, tables: {}, fieldBoxes: {} } as never,
      updatedAt: "2026-12-03T00:00:00.000Z",
      updatedBy: userId,
    });
  saved("marketing.partners", { rows: rows([540, [10000]], [300, [6667, 3333]]) }, [
    { kind: "builtin", id: "partners", x: 0, y: 0, w: 1, h: 1 },
    { kind: "builtin", id: "notes", x: 0, y: 1, w: 1, h: 1 },
    { kind: "builtin", id: "canva-designs", x: 1, y: 1, w: 1, h: 1 },
  ]);
  const partners = (await (await send("/api/layout/marketing.partners")).json()).layout;
  expect(partners.grid.rows).toEqual(rows([540, [10000]]));
  expect(partners.blocks).toEqual([{ kind: "builtin", id: "partners", x: 0, y: 0, w: 1, h: 1 }]);
  // Elsewhere a dropped built-in still leaves its cell empty.
  saved("clients.detail", { rows: rows([300, [10000]], [300, [10000]]) }, [
    { kind: "builtin", id: "client-facts", x: 0, y: 0, w: 1, h: 1 },
    { kind: "builtin", id: "upcoming-events", x: 0, y: 1, w: 1, h: 1 },
  ]);
  const clientPage = (await (await send("/api/layout/clients.detail")).json()).layout;
  expect(clientPage.grid.rows).toHaveLength(2);
  expect(clientPage.blocks.map((block: { id: string }) => block.id)).toEqual(["client-facts"]);
});

it("keeps Settings form box layouts readable only by Admin", async () => {
  vi.mocked(getLayout).mockResolvedValue({
    pageKey: "settings.company",
    layout: { ...layout, fieldBoxes: { company: { boxes: [{ id: "field-1", kind: "field", field: "logo", x: 0, y: 0, w: 1, h: 1 }] } } } as never,
    updatedAt: "2026-12-03T00:00:00.000Z",
    updatedBy: userId,
  });
  const adminView = await send("/api/layout/settings.company");
  expect((await adminView.json()).layout.fieldBoxes.company.boxes[0].field).toBe("logo");
  actor = { userId, role: "staff" };
  const staffView = await send("/api/layout/settings.company");
  expect((await staffView.json()).layout.fieldBoxes).toEqual({});
});

it("lets only an Admin save or reset a layout (AC: layout.edit)", async () => {
  for (const role of ["technical", "sales_manager", "salesperson", "kitchen_lead", "kitchen_staff", "staff", "part_time_staff"] as const) {
    actor = { userId, role };
    expect((await send("/api/layout/leads.detail", "PUT", layout)).status).toBe(403);
    expect((await send("/api/layout/leads.detail", "DELETE")).status).toBe(403);
  }
  expect(saveLayout).not.toHaveBeenCalled();
  expect(resetLayout).not.toHaveBeenCalled();
});

it("saves a valid layout and resets with 204", async () => {
  const saved = await send("/api/layout/leads.detail", "PUT", layout);
  expect(saved.status).toBe(200);
  expect(vi.mocked(saveLayout).mock.calls[0][2]).toBe("leads.detail");
  expect((await saved.json()).layout.blocks[0].id).toBe("notes");
  const reset = await send("/api/layout/leads.detail", "DELETE");
  expect(reset.status).toBe(204);
  expect(vi.mocked(resetLayout).mock.calls[0][2]).toBe("leads.detail");
});

// A saved layout that names a field the app no longer has (a task's
// priority) loads without it, and saving what was read back is accepted.
it("reads a saved task layout without a removed field, and saves it back", async () => {
  vi.mocked(getLayout).mockResolvedValue({
    pageKey: "tasks.detail",
    layout: { ...layout, blocks: [{ kind: "builtin", id: "details", x: 0, y: 0, w: 1, h: 1 }], glance: ["status", "priority", "dueAt"] } as never,
    updatedAt: "2026-12-01T00:00:00.000Z",
    updatedBy: userId,
  });
  const response = await send("/api/layout/tasks.detail");
  expect(response.status).toBe(200);
  const read = (await response.json()).layout;
  expect(read.glance).toEqual(["status", "dueAt"]);
  const saved = await send("/api/layout/tasks.detail", "PUT", read);
  expect(saved.status).toBe(200);
});

it("rejects low contrast, unknown fields and bad keys with nothing saved", async () => {
  const lowContrast = { ...layout, blocks: [{ ...layout.blocks[0], style: { text: "#eeeeee" } }] };
  const unknownField = {
    ...layout,
    fieldBoxes: { "lead-facts": { boxes: [{ id: "field-1", kind: "field", field: "nope", x: 0, y: 0, w: 6, h: 2 }] } },
  };
  for (const body of [lowContrast, unknownField, { version: 1, blocks: [{ kind: "builtin", id: "x", x: 0, y: 0, w: 6, h: 2, style: { text: "red" } }] }]) {
    const response = await send("/api/layout/leads.detail", "PUT", body);
    expect(response.status).toBe(400);
  }
  expect((await send("/api/layout/Not%20A%20Key", "PUT", layout)).status).toBe(400);
  expect(saveLayout).not.toHaveBeenCalled();
});

// The page grid, version 6: every
// broken invariant is a 400 naming its path; versions 1 to 4 are no longer
// saved; version 5 is accepted and stored as version 6, its rows in px.
it("refuses a page grid that breaks its invariants, naming the path, refuses versions 1 to 4 and stores version 5 as 6", async () => {
  const base = layout.grid.rows[0];
  const row = (patch: Record<string, unknown>) => ({ ...base, ...patch });
  const grid = (...rows: Record<string, unknown>[]) => ({ ...layout, grid: { rows } });
  const block = (patch: Record<string, unknown>, id = "notes") => ({ kind: "builtin", id, x: 0, y: 0, w: 1, h: 1, ...patch });
  const stack = { x: 1, w: 1, rows: [{ height: 200, cols: [10000], merges: [] }, { height: 200, cols: [10000], merges: [] }] };
  const cases: [unknown, string][] = [
    [grid(row({ cols: [5000, 4000] })), "grid.rows.0.cols"],
    [grid(row({ cols: [9950, 50] })), "grid.rows.0.cols.1"],
    [grid(row({ cols: Array.from({ length: 13 }, (_, i) => (i < 12 ? 769 : 772)) })), "grid.rows.0.cols"],
    [grid(...Array.from({ length: 41 }, () => row({ height: 200 }))), "grid.rows"],
    [grid(row({ height: 39 })), "grid.rows.0.height"],
    [grid(row({ height: 2001 })), "grid.rows.0.height"],
    [{ ...grid(row({ merges: [{ x: 0, w: 2 }, { x: 1, w: 1 }] })), blocks: [] }, "grid.rows.0.merges.1"],
    [{ ...grid(row({ stacks: [{ ...stack, rows: [stack.rows[0]] }] })), blocks: [] }, "grid.rows.0.stacks.0.rows"],
    [{ ...layout, blocks: [block({}), block({}, "event-notes")] }, "blocks.1"],
    [{ ...grid(row({ stacks: [stack] })), blocks: [block({ x: 1 })] }, "blocks.0"],
    [{ ...layout, blocks: [block({ x: 2 })] }, "blocks.0"],
  ];
  for (const [body, path] of cases) {
    const response = await send("/api/layout/leads.detail", "PUT", body);
    expect(response.status, path).toBe(400);
    const json = (await response.json()) as { problems?: { path: string }[] };
    expect(json.problems?.map((problem) => problem.path), path).toContain(path);
  }
  const v1 = { version: 1, blocks: [{ kind: "builtin", id: "notes", x: 0, y: 0, w: 6, h: 8 }], tables: {}, fieldBoxes: {} };
  const v4grid = { cols: [10000], rows: [10000], regions: [] };
  for (const old of [v1, { ...layout, version: 2, grid: v4grid }, { ...layout, version: 3, grid: v4grid }, { ...layout, version: 4, grid: v4grid }]) {
    const refused = await send("/api/layout/leads.detail", "PUT", old);
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { problems: { path: string }[] }).problems[0].path).toBe("version");
  }
  expect(saveLayout).not.toHaveBeenCalled();
  // Rows needn't total anything: a page taller than the screen saves.
  expect((await send("/api/layout/leads.detail", "PUT", grid(row({ height: 2000 }), row({ height: 1500 })))).status).toBe(200);
  // A block in a stack's row beside a merged area saves.
  const stacked = { ...grid(row({ stacks: [stack] })), blocks: [block({}), block({ at: 1, sub: 1 }, "event-notes")] };
  expect((await send("/api/layout/leads.detail", "PUT", stacked)).status).toBe(200);
  // Version 5 (an editor still open on the older version): stored as version 6, a
  // 40% row as 360 px and its stack's 20% rows as 180 px.
  const v5 = { ...layout, version: 5, grid: { rows: [{ height: 4000, cols: [5000, 5000], merges: [], stacks: [{ ...stack, rows: stack.rows.map((line) => ({ ...line, height: 2000 })) }] }] },
    blocks: [block({}), block({ at: 1, sub: 0 }, "event-notes")] };
  const converted = await send("/api/layout/leads.detail", "PUT", v5);
  expect(converted.status).toBe(200);
  const stored = vi.mocked(saveLayout).mock.calls.at(-1)![3];
  expect(stored.version).toBe(8);
  expect(stored.grid.rows[0].height).toBe(360);
  expect(stored.grid.rows[0].stacks[0].rows.map((line) => line.height)).toEqual([180, 180]);
  expect(stored.blocks.find((b) => b.id === "event-notes")).toMatchObject({ at: 1, sub: 0 });
});

// fields= and card queries, on a stand-in for the list and detail endpoints.
const leadRows = [
  { id: "54000000-0000-4000-8000-0000000000a1", name: "Avery", email: "avery@example.test", budget: "$900", assignedSalespersonId: "someone-else", message: "Hi" },
  { id: "54000000-0000-4000-8000-0000000000a2", name: "Blake", email: "blake@example.test", budget: "$100", assignedSalespersonId: userId, message: "Hello" },
];
const mini = new Hono<AppEnv>();
mini.onError((error, c) =>
  error instanceof ApiError ? c.json({ error: error.message }, error.status) : c.json({ error: String(error) }, 500),
);
mini.use("*", async (c, next) => {
  c.set("actor", actor);
  await next();
});
mini.use("/api/*", fieldProjection());
mini.get("/api/leads", (c) => c.json(leadRows));
mini.get("/api/leads/:id", (c) => c.json(leadRows.find((row) => row.id === c.req.param("id"))));

it("returns only asked-for fields the viewer may read", async () => {
  actor = { userId, role: "salesperson" };
  const list = await mini.request("/api/leads?fields=name,budget");
  expect(await list.json()).toEqual([
    { id: leadRows[0].id, name: "Avery" },
    { id: leadRows[1].id, name: "Blake", budget: "$100" },
  ]);
  const one = await mini.request(`/api/leads/${leadRows[0].id}?fields=name,message`);
  expect(await one.json()).toEqual({ id: leadRows[0].id, name: "Avery", message: "Hi" });
  expect((await mini.request("/api/leads?fields=name,nope")).status).toBe(400);
});

it("filters, sorts and limits a card's rows on readable fields only", async () => {
  actor = admin;
  const sorted = await mini.request("/api/leads?fields=name&orderBy=budget:asc&take=1");
  expect(await sorted.json()).toEqual([{ id: leadRows[1].id, name: "Blake" }]);
  actor = { userId, role: "salesperson" };
  // Avery's budget isn't the salesperson's to see: it sorts as empty, last.
  const hidden = await mini.request("/api/leads?fields=name&orderBy=budget:desc&take=1");
  expect(await hidden.json()).toEqual([{ id: leadRows[1].id, name: "Blake" }]);
  const where = encodeURIComponent(JSON.stringify([{ field: "name", op: "contains", value: "av" }]));
  expect(await (await mini.request(`/api/leads?fields=name&where=${where}`)).json()).toEqual([{ id: leadRows[0].id, name: "Avery" }]);
  const unfilterable = encodeURIComponent(JSON.stringify([{ field: "budget", op: "after", value: 1 }]));
  expect((await mini.request(`/api/leads?fields=name&where=${unfilterable}`)).status).toBe(400);
  expect((await mini.request("/api/leads?fields=name&take=500")).status).toBe(400);
});

// Table filters: tableWhere= filters each page of a list, as
// the viewer, keeps the paging headers, and hands the list query its SQL.
it("filters a paged list by the viewer's picked table filters", async () => {
  let filterSet = false;
  const paged = new Hono<AppEnv>();
  paged.onError((error, c) =>
    error instanceof ApiError ? c.json({ error: error.message }, error.status) : c.json({ error: String(error) }, 500),
  );
  paged.use("*", async (c, next) => {
    c.set("actor", actor);
    await next();
  });
  paged.use("/api/*", fieldProjection());
  paged.get("/api/leads", (c) => {
    filterSet = c.get("tableFilter") !== undefined;
    c.header("X-Has-More", "true");
    c.header("X-Next-Cursor", "next-page");
    return c.json(leadRows);
  });
  actor = { userId, role: "salesperson" };
  const where = (value: unknown) => encodeURIComponent(JSON.stringify(value));
  const response = await paged.request(`/api/leads?tableWhere=${where([{ field: "name", text: "bla" }])}`);
  expect(await response.json()).toEqual([leadRows[1]]);
  expect(response.headers.get("X-Has-More")).toBe("true");
  expect(response.headers.get("X-Next-Cursor")).toBe("next-page");
  expect(filterSet).toBe(true);
  // Nothing picked: every row.
  expect(await (await paged.request(`/api/leads?tableWhere=${where([])}`)).json()).toEqual(leadRows);
  expect((await paged.request(`/api/leads?tableWhere=${where([{ field: "nope", text: "x" }])}`)).status).toBe(400);
  expect((await paged.request("/api/leads?tableWhere=not-json")).status).toBe(400);
  // With fields= too: filtered on the whole row, then only the asked-for fields.
  const both = await paged.request(`/api/leads?fields=email&tableWhere=${where([{ field: "name", text: "bla" }])}`);
  expect(await both.json()).toEqual([{ id: leadRows[1].id, email: leadRows[1].email }]);
  expect(both.headers.get("X-Next-Cursor")).toBe("next-page");
  expect((await paged.request(`/api/leads?fields=nope&tableWhere=${where([])}`)).status).toBe(400);
});
