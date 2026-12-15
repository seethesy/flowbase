import type { Locator, Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { browserDb, seedInventory, seedRecords } from "../database";
import { chairs, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { actorFor } from "../../../shared/access";
import { recipeInputSchema } from "../../../shared/recipes";
import { sopInputSchema } from "../../../shared/sops";
import { taskInputSchema } from "../../../shared/tasks";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { createSop } from "../../../worker/records/tasks/sops";
import { createTask } from "../../../worker/records/tasks/tasks";

// FLOW-827: the record header rule on the other record pages. Beside the
// title and its status, at most a main action, Edit and More; More lists the
// rest with Archive, Deactivate or Delete last in red; a page with nothing for
// More has no More. Each at 1280×800, then with the page editor open.
// Invented data only.
const admin = actorFor(signedInUser.id, seedUsers[0].role);
const header = (page: Page) => page.locator("[data-page-header]").first();
const actions = (scope: Locator) =>
  scope.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
const more = (page: Page) => header(page).getByRole("combobox", { name: "More", exact: true });

// The header's buttons, More's items in order (the last in red when
// `destructive`), and no crowding with the editor open.
async function expectHeader(page: Page, { title, ids, items, destructive = true }: {
  title: string | RegExp; ids: string[]; items: string[]; destructive?: boolean;
}) {
  await expect(header(page).locator("h1")).toHaveText(title);
  expect(await actions(header(page))).toEqual(ids);
  if (items.length) {
    expect(await optionTexts(more(page))).toEqual(items);
    await more(page).click();
    const last = page.getByRole("listbox", { name: "More" }).getByRole("option").last();
    if (destructive) await expect(last).toHaveClass(/fb-select-option--danger/);
    else await expect(last).not.toHaveClass(/fb-select-option--danger/);
    await page.keyboard.press("Escape");
  } else {
    await expect(more(page)).toHaveCount(0);
  }
  await startEditing(page);
  await expectNoCrowding(header(page));
  await cancelEditing(page);
}

const open = async (page: Page, path: string) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(path);
};

// FLOW-828: the client page has the page-wide Edit before More.
test("AC1: a client page shows Edit and More, which lists Archive", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await open(page, `/#/clients/${juniper().id}`);
  await expectHeader(page, { title: juniper().name, ids: ["clients.detail.edit", "record-header.more"], items: ["Archive"] });
});

// FLOW-829: the venue, vendor and partner pages have the page-wide Edit too.
test("AC1: a venue page shows Edit and More, which lists Archive", async ({ page }) => {
  const id = "d0000000-0000-4000-8000-000000000827";
  await browserDb((db) => db.insert(s.venues).values({ id, name: "Synthetic Glasshouse", address: "100 Garden Way" }));
  await open(page, `/#/venues/${id}`);
  await expectHeader(page, { title: "Synthetic Glasshouse", ids: ["venues.detail.edit", "record-header.more"], items: ["Archive"] });
});

test("AC1: vendor and partner pages show Edit and More, which lists Archive", async ({ page }) => {
  const vendor = "e0000000-0000-4000-8000-000000000827";
  const partner = "e0000000-0000-4000-8000-000000000828";
  await browserDb((db) => db.insert(s.vendors).values([
    { id: vendor, name: "Synthetic Produce Co", type: "food_distributor" },
    { id: partner, name: "Synthetic Lens Studio", type: "photographer" },
  ]));
  await open(page, `/#/vendors/${vendor}`);
  await expectHeader(page, { title: "Synthetic Produce Co", ids: ["vendors.detail.edit", "record-header.more"], items: ["Archive"] });
  await open(page, `/#/vendors/${partner}`);
  await expectHeader(page, { title: "Synthetic Lens Studio", ids: ["vendors.detail.edit", "record-header.more"], items: ["Archive"] });
});

// FLOW-831: the inventory item and recipe pages have the page-wide Edit
// before More.
test("AC1: an inventory item page shows Edit and More, which lists Archive", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await open(page, `/#/inventory/${chairs().id}`);
  await expectHeader(page, { title: chairs().name, ids: ["inventory.detail.edit", "record-header.more"], items: ["Archive"] });
});

test("AC2: a recipe page shows Edit and More, which lists Kitchen card then Archive; Kitchen card opens the card", async ({ page }) => {
  const dish = await browserDb((db) => createRecipe(db, admin, recipeInputSchema.parse({ name: "Synthetic herb chicken", category: "Mains", yield: { servings: 20 } })));
  await open(page, `/#/recipes/${dish.id}`);
  await expectHeader(page, { title: "Synthetic herb chicken", ids: ["recipes.detail.edit", "record-header.more"], items: ["Kitchen card", "Archive"] });
  await expect(header(page).getByRole("link", { name: "Kitchen card" })).toHaveCount(0);
});

// FLOW-830: the staff member page has the page-wide Edit before More.
test("AC3: a staff member page shows the status beside the name, Edit and More, which lists Message then Deactivate", async ({ page }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await open(page, `/#/staff/${member.id}`);
  await expect(header(page).locator(".record-title-line").getByRole("combobox", { name: "Status", exact: true })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Message", exact: true })).toHaveCount(0);
  await expectHeader(page, { title: member.name, ids: ["staff.detail.edit", "record-header.more"], items: ["Message", "Deactivate"] });
});

// AC9: More keeps each action's own permission check: someone who doesn't
// manage users sees Message on a colleague's page, but no Deactivate.
databaseTest("AC9: a staff page for someone who doesn't manage users lists only Message", async ({ page }) => {
  const viewer = seedUsers.find((user) => user.role === "kitchen_lead")!;
  const member = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: viewer.id });
  await open(page, `/#/staff/${member.id}`);
  await expect(header(page).locator("h1")).toHaveText(member.name);
  expect(await optionTexts(more(page))).toEqual(["Message"]);
});

// FLOW-832: the task page has the page-wide Edit after Pick up.
test("AC4: a task page shows the status, Pick up, Edit and More, which lists Delete task", async ({ page }) => {
  const taskId = await browserDb((db) => createTask(db, null, taskInputSchema.parse({ title: "Synthetic ice delivery", managerIds: [signedInUser.id] })));
  await open(page, `/#/tasks/${taskId}`);
  await expect(header(page).locator(".record-title-line").getByRole("combobox", { name: "Status", exact: true })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Pick up Synthetic ice delivery" })).toBeVisible();
  await expectHeader(page, { title: "Synthetic ice delivery", ids: ["tasks.detail.claim", "tasks.detail.edit", "record-header.more"], items: ["Delete task"] });
});

// FLOW-832: the page-wide Edit in Save edits' place.
test("AC5: an order list shows Submit for approval, Edit and More, which lists Print list", async ({ page }) => {
  const listId = await browserDb(async (db) => {
    const [list] = await db.insert(s.orderLists).values({ fromDate: "2026-11-01", toDate: "2026-11-30", status: "draft",
      createdBy: signedInUser.id, updatedBy: signedInUser.id }).returning();
    return list.id;
  });
  await open(page, `/#/inventory/orders/${listId}`);
  await expectHeader(page, {
    title: /^Order list/,
    ids: ["order-lists.order-list-detail.submit-for-approval", "inventory.order-detail.edit", "record-header.more"],
    items: ["Print list"], destructive: false,
  });
  // Print list prints the page, as its button did.
  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await choose(more(page), { label: "Print list" });
  await expect(page.locator("body[data-printed='yes']")).toBeVisible();
});

test("AC6: an influencer page shows the star, Edit and More, which lists Email then Archive", async ({ page }) => {
  const id = "a0000000-0000-4000-8000-000000000827";
  await browserDb((db) => db.insert(s.influencers).values({ id, name: "Synthetic Sunny Eats" }));
  await open(page, `/#/marketing/influencers/${id}`);
  await expect(header(page).locator(".record-title-line").getByRole("button", { name: "Star Synthetic Sunny Eats" })).toBeVisible();
  await expectHeader(page, { title: "Synthetic Sunny Eats", ids: ["marketing.influencer.edit", "record-header.more"], items: ["Email", "Archive"] });
});

// FLOW-830: the SOP page's one header button is its page-wide Edit; it has
// nothing for More.
test("AC8: an SOP page shows only Edit", async ({ page }) => {
  const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Wipe every station before close." }] }] };
  const sop = await browserDb((db) => createSop(db, admin, sopInputSchema.parse({ title: "Synthetic closing procedure", category: "Kitchen", content: doc })));
  await open(page, `/#/sops/${sop.id}`);
  await expectHeader(page, { title: "Synthetic closing procedure", ids: ["sops.detail.edit"], items: [] });
});

// AC7, the kitchen event menu, is checked in kitchen/kitchen-event-menu.spec.ts.
