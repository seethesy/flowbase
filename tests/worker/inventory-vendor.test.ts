// @vitest-environment node
import { expect, it } from "vitest";
import { createApp } from "../../worker/app";
import { fakeDb } from "./fake-db";

// An item's vendor changed in a table, one item or several at once: the new one
// replaces the old one, whether either is from the vendor directory or only a name.

const env = { ASSETS: { fetch } };
const itemId = "8d6f2a4e-5b1c-4e8a-9f3d-2c7b1a0e6d54";
const at = new Date("2026-02-03T15:00:00.000Z");
const supplier = { id: "0e000000-0000-4000-8000-000000000001", name: "Test Supplier" };
const grocer = { id: "0e000000-0000-4000-8000-000000000002", name: "Test Grocer" };

// A supply linked to a vendor of the directory. One row answers both the item
// and its details, which are read from the same view.
const napkins = {
  id: itemId, itemId, kind: "consumable", subtype: "supply", code: "", name: "Test napkins", item: "Test napkins", subitem: "",
  category: "", categoryId: null, typeId: null, description: "", unit: "each", group: "", subcategory: "", pullOwner: null,
  flags: [], color: "", tier: "", ratioQuantity: null, ratioBasis: null, active: true, archivedAt: null, createdAt: at, updatedAt: at,
  rental: null, service: null, bar: null, storageSectionName: null,
  consumable: {
    itemId, purchaseUnit: "each", packCount: null, eachSizeQuantity: null, eachSizeUnit: null, recipeUnit: null, unitCostCents: null,
    preferredVendor: supplier.name, preferredVendorId: supplier.id, parLevel: 4, allergens: [], storageSectionId: null, storageOrder: null,
  },
};
const database = (directory: { id: string; name: string }[]) =>
  fakeDb({ all_inventory_items: [napkins], master_inventory_items: [napkins], inventory_consumable_details: [napkins.consumable], vendors: directory });

async function saveVendor(directory: { id: string; name: string }[], value: string) {
  const { withDb, writes } = database(directory);
  const app = createApp({ withDb, resolveActor: async () => ({ userId: itemId, role: "admin" }) });
  const response = await app.request(`/api/inventory/items/${itemId}/inline`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ field: "consumable.preferredVendor", value, updatedAt: at.toISOString() }),
  }, env);
  expect(response.status).toBe(200);
  return writes.find((write) => write.table === "inventory_consumable_details")?.values;
}

it("replaces a directory vendor with the name typed in the table", async () => {
  expect(await saveVendor([supplier], "Test Farm Stand")).toMatchObject({ preferredVendor: "Test Farm Stand", preferredVendorId: null });
});

it("links the item to the directory vendor of that name", async () => {
  expect(await saveVendor([grocer], "test grocer")).toMatchObject({ preferredVendor: "Test Grocer", preferredVendorId: grocer.id });
});

it("clears the vendor, link and name", async () => {
  expect(await saveVendor([supplier], "")).toMatchObject({ preferredVendor: "", preferredVendorId: null });
});

it.each([
  ["a name", [supplier], { name: "Test Farm Stand" }, { preferredVendor: "Test Farm Stand", preferredVendorId: null }],
  ["another vendor of the directory", [grocer], { id: grocer.id }, { preferredVendor: "Test Grocer", preferredVendorId: grocer.id }],
  ["no vendor", [supplier], null, { preferredVendor: "", preferredVendorId: null }],
])("replaces a directory vendor with %s on the selected items, and keeps their par", async (_, directory, vendor, written) => {
  const { withDb, writes } = database(directory);
  const app = createApp({ withDb, resolveActor: async () => ({ userId: itemId, role: "admin" }) });
  const response = await app.request("/api/inventory/items/bulk", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ id: itemId, updatedAt: at.toISOString() }], set: { vendor } }),
  }, env);
  expect(response.status).toBe(200);
  expect(writes.find((write) => write.table === "inventory_consumable_details")?.values).toMatchObject({ ...written, parLevel: 4 });
  // The category, type and older category text aren't written.
  expect(writes.find((write) => write.table === "master_inventory_items")?.values).toEqual({ updatedBy: itemId });
});
