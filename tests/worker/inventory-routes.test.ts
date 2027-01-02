// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { RunWithDb } from "../../worker/hono";
import {
  roleSchema,
  type Actor,
  type EmploymentType,
  type Role,
} from "../../shared/access";
import { can, canCountItem, canMoveItem } from "../../worker/policy";

const env = { ASSETS: { fetch } };
const id = "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54";
const actor = (
  role: Role,
  employmentType: EmploymentType = "full_time",
): Actor => ({
  userId: id,
  role,
  employmentType,
});
const mockDb = () => {
  const mock = vi.fn<RunWithDb>();
  return { mock, withDb: mock as unknown as RunWithDb };
};
const post = (body: unknown) => ({
  method: "POST",
  body: JSON.stringify(body),
});

it.each([
  ["GET", "/api/inventory/items"],
  ["POST", "/api/inventory/items"],
  ["POST", "/api/inventory/items/quick"],
  ["GET", `/api/inventory/items/${id}`],
  ["POST", `/api/inventory/items/${id}/transfers`],
  ["POST", "/api/inventory/items/location"],
  ["POST", "/api/inventory/items/bulk"],
  ["POST", "/api/inventory/items/bulk/undo"],
  ["GET", `/api/inventory/items/${id}/movements`],
  ["POST", `/api/inventory/items/${id}/movements`],
  ["POST", `/api/inventory/movements/${id}/corrections`],
  ["GET", `/api/inventory/items/${id}/cost-history`],
  ["GET", "/api/inventory/counts"],
  ["POST", "/api/inventory/counts"],
  ["POST", `/api/inventory/counts/${id}/lines`],
  ["GET", "/api/inventory/sections"],
  ["POST", `/api/inventory/sections/${id}/archive`],
])("%s %s answers 401 without a signed-in user", async (method, path) => {
  const { mock, withDb } = mockDb();
  const response = await createApp({ withDb }).request(path, { method }, env);
  expect(response.status).toBe(401);
  expect(mock).not.toHaveBeenCalled();
});

it("lets every inventory reader list categories but reserves category and type writes for Admin", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("kitchen_staff") });
  const body = JSON.stringify({ kind: "ingredient", name: "Produce" });
  expect((await app.request("/api/inventory/categories", { method: "POST", body }, env)).status).toBe(403);
  expect((await app.request("/api/inventory/types", { method: "POST", body: JSON.stringify({ categoryId: id, name: "Leafy" }) }, env)).status).toBe(403);
  expect((await app.request(`/api/inventory/categories/${id}`, { method: "PATCH", body: JSON.stringify({ name: "Other" }) }, env)).status).toBe(403);
  // Reordering by drag is Admin's too.
  expect((await app.request("/api/inventory/categories/order", { method: "PUT", body: JSON.stringify({ kind: "rental", ids: [id] }) }, env)).status).toBe(403);
  expect(mock).not.toHaveBeenCalled();
});

it("answers 404 for a malformed item or section id", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  for (const path of [
    "/api/inventory/items/x",
    "/api/inventory/items/x/transfers",
  ])
    expect(
      (await app.request(path, path.endsWith("transfers") ? post({}) : {}, env))
        .status,
    ).toBe(404);
  expect(
    (await app.request("/api/inventory/sections/x/archive", post({}), env))
      .status,
  ).toBe(404);
  expect(mock).not.toHaveBeenCalled();
});

it("validates items and transfers before touching the database", async () => {
  const { mock, withDb } = mockDb();
  const app = createApp({ withDb, resolveActor: async () => actor("admin") });
  const cases: [string, unknown, string][] = [
    [
      "/api/inventory/items",
      { kind: "service", subtype: "linen", name: "Setup" },
      "Services have no subtype.",
    ],
    ["/api/inventory/items", { kind: "rental", name: "" }, "Name is required."],
    [
      `/api/inventory/items/${id}/transfers`,
      { fromSectionId: id, toSectionId: id, quantity: 5 },
      "Pick two different sections.",
    ],
    [
      `/api/inventory/items/${id}/transfers`,
      {
        fromSectionId: id,
        toSectionId: "9d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54",
        quantity: 0,
      },
      "Enter a quantity above zero.",
    ],
    [
      "/api/inventory/items/location",
      { itemIds: [], sectionId: id },
      "Pick at least one item.",
    ],
    ["/api/inventory/items/bulk", { items: [], set: { parLevel: 2 } }, "Pick at least one item."],
    ["/api/inventory/items/bulk", { items: [{ id, updatedAt: new Date().toISOString() }], set: {} }, "Pick at least one field to change."],
    [
      "/api/inventory/items/bulk",
      { items: Array.from({ length: 201 }, () => ({ id, updatedAt: new Date().toISOString() })), set: { parLevel: 2 } },
      "Change at most 200 items at a time.",
    ],
    ["/api/inventory/items/bulk/undo", { items: [], approvalId: null }, "There is nothing to undo."],
    [
      `/api/inventory/items/${id}/movements`,
      { type: "receive", sectionId: id, quantity: 0 },
      "Enter a quantity other than zero.",
    ],
    [
      `/api/inventory/items/${id}/movements`,
      { type: "damage_loss", sectionId: id, quantity: -2 },
      "Enter how many; the type sets the direction.",
    ],
    [
      `/api/inventory/items/${id}/movements`,
      { type: "adjust", sectionId: id, quantity: 2 },
      "Give a reason for the adjustment.",
    ],
    [
      `/api/inventory/movements/${id}/corrections`,
      { quantity: 2, reason: " " },
      "Give a reason for the correction.",
    ],
  ];
  for (const [path, body, message] of cases) {
    const response = await app.request(path, post(body), env);
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe(message);
  }
  expect(mock).not.toHaveBeenCalled();
});

it("refuses inventory writes to staff and section changes to non-admins", async () => {
  const { mock, withDb } = mockDb();
  // A Master item needs inventory.write; the kitchen's recipes.write is only
  // for Kitchen Ingredients.
  const chair = { kind: "rental", subtype: "furniture", code: "CH-1", name: "Chair" };
  for (const role of ["salesperson", "kitchen_staff", "staff"] as const) {
    const app = createApp({ withDb, resolveActor: async () => actor(role) });
    expect(
      (await app.request("/api/inventory/items", post(chair), env)).status,
    ).toBe(403);
  }
  // Part-time Staff can't count or move anything.
  const partTimeStaff = createApp({
    withDb,
    resolveActor: async () => actor("part_time_staff"),
  });
  for (const path of [
    `/api/inventory/items/${id}/counts`,
    `/api/inventory/items/${id}/transfers`,
    "/api/inventory/items/location",
    "/api/inventory/items/bulk",
    "/api/inventory/items/bulk/undo",
    `/api/inventory/items/${id}/movements`,
    `/api/inventory/movements/${id}/corrections`,
    "/api/inventory/counts",
    `/api/inventory/counts/${id}/lines`,
  ])
    expect((await partTimeStaff.request(path, post({}), env)).status).toBe(403);
  for (const role of ["technical", "sales_manager", "kitchen_lead"] as const) {
    const app = createApp({ withDb, resolveActor: async () => actor(role) });
    expect(
      (await app.request("/api/inventory/sections", post({}), env)).status,
    ).toBe(403);
  }
  expect(mock).not.toHaveBeenCalled();
});

it("lets managers and the kitchen lead manage inventory, and only Admin sections", () => {
  expect(
    Object.fromEntries(
      roleSchema.options.map((role) => [
        role,
        [
          can(actor(role), "inventory.write"),
          can(actor(role), "inventory.sections"),
        ],
      ]),
    ),
  ).toEqual({
    admin: [true, true],
    software_engineer: [true, true],
    technical: [true, false],
    sales_manager: [true, false],
    salesperson: [false, false],
    kitchen_lead: [true, false],
    kitchen_staff: [false, false],
    staff: [false, false],
    part_time_staff: [false, false],
    marketing: [false, false],
  });
});

it("lets the kitchen count ingredients and FT+ count bar stock and supplies", () => {
  // Role decides, not employment type: each pair is [full-time, part-time].
  const who = (item: { kind: string; subtype: string | null }) =>
    Object.fromEntries(
      roleSchema.options.map((role) => [
        role,
        [
          canCountItem(actor(role, "full_time"), item),
          canCountItem(actor(role, "part_time"), item),
        ],
      ]),
    );
  expect(who({ kind: "consumable", subtype: "ingredient" })).toEqual({
    admin: [true, true],
    software_engineer: [true, true],
    technical: [false, false],
    sales_manager: [false, false],
    salesperson: [false, false],
    kitchen_lead: [true, true],
    kitchen_staff: [true, true],
    staff: [false, false],
    part_time_staff: [false, false],
    marketing: [false, false],
  });
  for (const subtype of ["bar", "supply"])
    expect(who({ kind: "consumable", subtype })).toEqual({
      admin: [true, true],
      software_engineer: [true, true],
      technical: [true, true],
      sales_manager: [true, true],
      salesperson: [true, true],
      kitchen_lead: [true, true],
      kitchen_staff: [true, true],
      staff: [true, true],
      part_time_staff: [false, false],
      marketing: [true, true],
    });
  expect(
    Object.fromEntries(
      roleSchema.options.map((role) => [
        role,
        can(actor(role, "part_time"), "inventory.count"),
      ]),
    ),
  ).toEqual({
    admin: true,
    software_engineer: true,
    technical: true,
    sales_manager: true,
    salesperson: true,
    kitchen_lead: true,
    kitchen_staff: true,
    staff: true,
    part_time_staff: false,
    marketing: true,
  });
});

it("lets Admin, sales, the kitchen and FT+ update rental stock", () => {
  const who = (
    check: typeof canCountItem,
    item: { kind: string; subtype: string | null },
  ) =>
    Object.fromEntries(
      roleSchema.options.map((role) => [
        role,
        [
          check(actor(role, "full_time"), item),
          check(actor(role, "part_time"), item),
        ],
      ]),
    );
  const rentalStock = {
    admin: [true, true],
    software_engineer: [true, true],
    technical: [true, true],
    sales_manager: [true, true],
    salesperson: [true, true],
    kitchen_lead: [true, true],
    kitchen_staff: [true, true],
    staff: [true, true],
    part_time_staff: [false, false],
    marketing: [true, true],
  };
  const rental = { kind: "rental", subtype: "furniture" };
  expect(who(canCountItem, rental)).toEqual(rentalStock);
  expect(who(canMoveItem, rental)).toEqual(rentalStock);
  // Consumable movements stay with inventory managers.
  expect(who(canMoveItem, { kind: "consumable", subtype: "bar" })).toEqual({
    admin: [true, true],
    software_engineer: [true, true],
    technical: [true, true],
    sales_manager: [true, true],
    salesperson: [false, false],
    kitchen_lead: [true, true],
    kitchen_staff: [false, false],
    staff: [false, false],
    part_time_staff: [false, false],
    marketing: [false, false],
  });
});

// Inline table edits need inventory.write, like the item's own
// save, and only the listed fields can be sent.
it("checks inline item edits before reaching the database", async () => {
  const { mock, withDb } = mockDb();
  const updatedAt = new Date().toISOString();
  const patch = (field: string, value: string) => ({
    method: "PATCH",
    body: JSON.stringify({ field, value, updatedAt }),
    headers: { "Content-Type": "application/json" },
  });
  const path = `/api/inventory/items/${id}/inline`;
  // Roles that can write no list are refused before the item is loaded; the
  // kitchen's roles are checked against the item's list.
  const readOnly = (["salesperson", "kitchen_staff", "staff", "part_time_staff"] as const)
    .filter((role) => !can(actor(role), "inventory.write") && !can(actor(role), "recipes.write"));
  expect(readOnly.length).toBeGreaterThan(0);
  for (const role of readOnly) {
    const app = createApp({ withDb, resolveActor: async () => actor(role) });
    for (const field of ["tier", "bar.container", "consumable.recipeUnit", "consumable.storageSectionId", "group", "color",
      "consumable.purchaseUnit", "consumable.packCount", "consumable.eachSize.quantity", "consumable.eachSize.unit"])
      expect((await app.request(path, patch(field, "x"), env)).status).toBe(403);
  }
  const admin = createApp({ withDb, resolveActor: async () => actor("admin") });
  for (const field of ["consumable.unitCostCents", "stock", "kind"])
    expect((await admin.request(path, patch(field, "1"), env)).status).toBe(400);
  expect(mock).not.toHaveBeenCalled();
});
