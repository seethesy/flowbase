// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";
import type { Actor } from "../../shared/access";
import { loadPalette, savePalette } from "../../worker/records/settings/layout-palette";
import { getLayout } from "../../worker/records/settings/layout";

// The Admin's saved colors, read by everyone signed in and saved by
// layout.edit (Admin) under the reserved key app.palette.
vi.mock("../../worker/records/settings/layout-palette", () => ({
  loadPalette: vi.fn(),
  savePalette: vi.fn(),
}));
vi.mock("../../worker/records/settings/layout", () => ({
  getLayout: vi.fn(),
  listLayouts: vi.fn(),
  saveLayout: vi.fn(),
  resetLayout: vi.fn(),
}));

const userId = "54000000-0000-4000-8000-000000000456";
const admin: Actor = { userId, role: "admin" };
let actor: Actor = admin;
const withDb: RunWithDb = (_env, run) => run({} as Db);
const app = createApp({ withDb, resolveActor: async () => actor });
const send = (path: string, method = "GET", body?: unknown) =>
  app.request(
    path,
    {
      method,
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    },
    { ASSETS: { fetch } },
  );

beforeEach(() => {
  vi.clearAllMocks();
  actor = admin;
  vi.mocked(loadPalette).mockResolvedValue({ version: 1, colors: ["#0f766e"] });
  vi.mocked(savePalette).mockImplementation(async (_db, _actor, doc) => doc);
});

it("gives every signed-in role the saved colors", async () => {
  for (const role of ["admin", "salesperson", "kitchen_staff", "staff"] as const) {
    actor = { userId, role };
    const response = await send("/api/layout-palette");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ palette: { version: 1, colors: ["#0f766e"] } });
  }
  vi.mocked(loadPalette).mockResolvedValue(null);
  expect(await (await send("/api/layout-palette")).json()).toEqual({ palette: null });
});

it("lets only layout.edit save them, lowercased", async () => {
  for (const role of ["technical", "sales_manager", "salesperson", "kitchen_lead", "staff"] as const) {
    actor = { userId, role };
    expect((await send("/api/layout-palette", "PUT", { version: 1, colors: ["#0f766e"] })).status).toBe(403);
  }
  expect(savePalette).not.toHaveBeenCalled();
  actor = admin;
  const response = await send("/api/layout-palette", "PUT", { version: 1, colors: ["#0F766E", "#123456"] });
  expect(response.status).toBe(200);
  expect(vi.mocked(savePalette).mock.calls[0][2]).toEqual({ version: 1, colors: ["#0f766e", "#123456"] });
  expect(await response.json()).toEqual({ palette: { version: 1, colors: ["#0f766e", "#123456"] } });
  // Removing works: an empty list saves.
  expect((await send("/api/layout-palette", "PUT", { version: 1, colors: [] })).status).toBe(200);
});

it("refuses a color that isn't hex, a repeat or more than 24", async () => {
  const many = Array.from({ length: 25 }, (_, index) => `#0000${index.toString(16).padStart(2, "0")}`);
  for (const body of [
    { version: 1, colors: ["teal"] },
    { version: 1, colors: ["#0f766e", "#0F766E"] },
    { version: 1, colors: many },
    { colors: [] },
  ])
    expect((await send("/api/layout-palette", "PUT", body)).status).toBe(400);
  expect(savePalette).not.toHaveBeenCalled();
});

it("keeps the reserved key out of the page layout routes", async () => {
  expect((await send("/api/layout/app.palette")).status).toBe(400);
  expect((await send("/api/layout/app.palette", "DELETE")).status).toBe(400);
  expect(getLayout).not.toHaveBeenCalled();
});
