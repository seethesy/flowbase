import type { Page } from "@playwright/test";
import { seedUsers } from "../../worker/db/seed";
import * as s from "../../worker/db/schema";
import { createRecipe } from "../../worker/records/kitchen/recipes";
import type { OrderLine } from "../../shared/order-lists";
import { recipeInputSchema, type RecipeInput } from "../../shared/recipes";
import { browserDb, seedInventory, seedLeads, seedRecords } from "./database";
import { chairs, consumable, fallGala, juniper, lead } from "./fixtures";

// Every kind of record page with a record of its own, for what they have in
// common: At a glance above cards in columns. Invented data only.
const admin = seedUsers[0];
const staff = seedUsers.find((user) => user.role === "staff")!;
const venueId = "d0000000-0000-4000-8000-000000000390";
const vendorId = "e0000000-0000-4000-8000-000000000390";
const listId = "e8320000-0000-4000-8000-000000000390";

export type RecordPage = { name: string; pageKey: string; path: string };

export const seedRecipe = (input: Partial<RecipeInput> & { name: string }) =>
  browserDb((db) => createRecipe(db, { userId: admin.id, role: admin.role }, recipeInputSchema.parse({ category: "Mains", ...input })));

// A draft order list with one item from each of so many vendors.
export async function seedOrderList(vendors: number, id = listId) {
  const items = Array.from({ length: vendors }, (_, index) => consumable(`Synthetic supply ${index + 1}`));
  await seedInventory({ items });
  const lines = items.map((item, index): OrderLine => ({
    itemId: item.id, itemName: item.name, vendorId: null, vendorName: `Synthetic vendor ${index + 1}`, orderingInstructions: "",
    quantity: 2, purchaseUnit: "case", shortage: 2, orderBy: null, eventIds: [], eventTitles: [], note: "",
  }));
  await browserDb((db) => db.insert(s.orderLists).values({ id, fromDate: "2026-11-01", toDate: "2026-11-30", status: "draft", lines, createdBy: admin.id, updatedBy: admin.id }));
  return `/#/inventory/orders/${id}`;
}

export const seedVenue = async () => {
  await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "The Glasshouse", address: "100 Garden Way" }));
  return `/#/venues/${venueId}`;
};

export async function seedRecordPages(): Promise<RecordPage[]> {
  const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding" });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await seedLeads([maya]);
  await seedInventory({ items: [chairs()] });
  await browserDb((db) => db.insert(s.vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" }));
  const recipe = await seedRecipe({ name: "Synthetic pesto pasta" });
  const menuItem = await seedRecipe({ kind: "menu_item", name: "Synthetic chip bags", category: "Sides" });
  return [
    { name: "client", pageKey: "clients.detail", path: `/#/clients/${juniper().id}` },
    { name: "lead", pageKey: "leads.detail", path: `/#/leads/${maya.id}` },
    { name: "event", pageKey: "events.detail", path: `/#/events/${fallGala().id}` },
    { name: "recipe", pageKey: "recipes.detail", path: `/#/recipes/${recipe.id}` },
    { name: "menu item", pageKey: "recipes.menu-item", path: `/#/recipes/${menuItem.id}` },
    { name: "inventory item", pageKey: "inventory.detail", path: `/#/inventory/${chairs().id}` },
    { name: "vendor", pageKey: "vendors.detail", path: `/#/vendors/${vendorId}` },
    { name: "venue", pageKey: "venues.detail", path: await seedVenue() },
    { name: "order list", pageKey: "inventory.order-detail", path: await seedOrderList(1) },
    { name: "staff", pageKey: "staff.detail", path: `/#/staff/${staff.id}` },
  ];
}

// The free space between each card and the next one under it, column by column,
// in px. On a phone, between the page's carousels and plain cards.
export const cardGaps = (page: Page, pageKey: string) =>
  page.locator(`.page-grid[data-page-layout="${pageKey}"]`).first().evaluate((grid) => {
    const columns = grid.matches(".page-cards")
      ? [[...grid.children]]
      : [...grid.querySelectorAll(":scope > .grid-line > .grid-stack")].map((stack) => [...stack.querySelectorAll(":scope > .grid-subrow > [data-block-id]")]);
    return columns.flatMap((cards) => cards.slice(1).map((card, index) => Math.round(card.getBoundingClientRect().top - cards[index].getBoundingClientRect().bottom)));
  });
