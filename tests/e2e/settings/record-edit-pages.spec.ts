import { eq } from "drizzle-orm";
import type { Locator } from "@playwright/test";
import { test, expect, type Page } from "../auth-fixture";
import { juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { pickSalespeople } from "../salespeople-picker";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { builtin, gridDoc, putLayout } from "./page-grid-helpers";
import { answerDialog } from "../dialog";
import { cancelRecord, editRecord, saveRecord } from "../record-page";

// The client, venue and vendor pages' Edit follows the page layout.
// The page-wide Edit in the header (no card has its own Edit).
const venueId = "d0000000-0000-4000-8000-000000000413";
const vendorId = "e0000000-0000-4000-8000-000000000413";

// A page layout: the field card shows `facts`; a "This record" card shows `moved`.
const layoutWith = (factsCard: string, factsBlock: string, facts: string[], moved: string) => ({
  ...gridDoc([10000], [4000, 2000], [builtin(factsBlock, 0, 0)]),
  blocks: [
    builtin(factsBlock, 0, 0),
    { kind: "card", id: "card-1", x: 0, y: 1, w: 1, h: 1, card: { title: "Moved here", source: { type: "record" }, filters: [], limit: 10,
      display: { type: "boxes", grid: { cols: [10000], rows: [600], regions: [] }, boxes: [{ id: "field-1", kind: "field", field: moved, x: 0, y: 0, w: 1, h: 1 }] } } },
  ],
  fieldBoxes: { [factsCard]: { grid: { cols: [5000, 5000], rows: [600], regions: [] }, boxes: facts.map((field, i) => ({ id: `field-${i + 1}`, kind: "field", field, x: i, y: 0, w: 1, h: 1 })) } },
});

// Page-wide Edit (as on the event page): the header's one Edit turns
// every field box on the page into its input, in the field card and in any
// "This record" card alike; a field no box shows has no input. Save changes is
// one request; Cancel discards everything.
// The moved field's input is the one labelled `moved`, typed into, and its
// saved value shows as text in its card, unless `input`, `change` and
// `expectSaved` say otherwise (a picker).
async function checkPageEdit(
  page: Page,
  { api, pageKey, factsCard, facts, moved, movedValue, hidden, input, change, expectSaved }:
    { api: RegExp; pageKey: string; factsCard: string; facts: string; moved: string; movedValue: string; hidden: string;
      input?: (scope: Locator) => Locator; change?: (card: Locator, value: string) => Promise<void>; expectSaved?: () => Promise<void> },
) {
  const movedInput = input ?? ((scope: Locator) => scope.getByLabel(moved, { exact: true }));
  const block = page.locator(`[data-block-id="${factsCard}"]`);
  const factsLocator = page.locator(`[data-field-card="${factsCard}"]`);
  const card = page.locator('[data-card-id="card-1"]');
  await expect(card).toBeVisible();
  await expect(block.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editRecord(page, pageKey);
  await expect(factsLocator.getByLabel(facts, { exact: true })).toBeVisible();
  // The moved field edits where it shows, in its own card.
  await expect(movedInput(card)).toBeVisible();
  await expect(movedInput(factsLocator)).toHaveCount(0);
  // A field no box shows has no input.
  await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  await expect(block.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (api.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  const set = change ?? ((within: Locator, value: string) => movedInput(within).fill(value));
  const saved = expectSaved ?? (() => expect(card.getByText(movedValue, { exact: true })).toBeVisible());
  await set(card, movedValue);
  await saveRecord(page, pageKey);
  await saved();
  expect(writes).toHaveLength(1);

  // Cancel discards the edits.
  await editRecord(page, pageKey);
  await set(card, "Discarded");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await saved();
  expect(writes).toHaveLength(1);
}

test("the client page's Edit follows the layout", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto(`/#/clients/${juniper().id}`);
  expect((await putLayout(page, "clients.detail", layoutWith("client-facts", "client-facts", ["name", "kind"], "salespeople"))).status).toBe(200);
  await page.reload();
  // The moved field is the Salespeople picker: a person is picked, not typed,
  // and the saved value is read from the database.
  const [first, second] = seedUsers.filter((user) => user.role === "salesperson");
  const salespeople = async () =>
    (await browserDb((db) => db.select().from(s.clientSalespeople).where(eq(s.clientSalespeople.clientId, juniper().id)).orderBy(s.clientSalespeople.position)))
      .map((row) => row.userId);
  await checkPageEdit(page, {
    api: /\/api\/clients\/[^/]+$/,
    pageKey: "clients.detail",
    factsCard: "client-facts",
    facts: "Type",
    moved: "Salespeople",
    movedValue: first.name,
    hidden: "Tags",
    input: (scope) => scope.getByRole("combobox", { name: "Salespeople", exact: true }),
    change: (card, value) => pickSalespeople(card, [value === "Discarded" ? second.name : value]),
    expectSaved: () => expect.poll(salespeople).toEqual([first.id]),
  });
});

test("the venue page's Edit follows the layout", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(s.venues).values({ id: venueId, name: "The Glasshouse", address: "100 Garden Way" });
  });
  await page.goto(`/#/venues/${venueId}`);
  expect((await putLayout(page, "venues.detail", layoutWith("venue-facts", "venue-facts", ["name", "address"], "parkingNotes"))).status).toBe(200);
  await page.reload();
  await checkPageEdit(page, {
    api: /\/api\/venues\/[^/]+$/,
    pageKey: "venues.detail",
    factsCard: "venue-facts",
    facts: "Address",
    moved: "Parking Notes",
    movedValue: "North lot after 6 pm",
    hidden: "Load-In Notes",
  });
});

test("the vendor page's Edit follows the layout", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(s.vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" });
  });
  await page.goto(`/#/vendors/${vendorId}`);
  expect((await putLayout(page, "vendors.detail", layoutWith("vendor-facts", "vendor-facts", ["name", "orderCutoff"], "orderingInstructions"))).status).toBe(200);
  await page.reload();
  await checkPageEdit(page, {
    api: /\/api\/vendors\/[^/]+$/,
    pageKey: "vendors.detail",
    factsCard: "vendor-facts",
    facts: "Order Cutoff",
    moved: "Ordering Instructions",
    movedValue: "Ask for the loading dock",
    hidden: "Vendor Portal URL",
  });
});
