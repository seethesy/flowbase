import { test, expect, type Page } from "../auth-fixture";
import { juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { builtin, gridDoc, putLayout } from "./page-grid-helpers";
import { answerDialog } from "../dialog";
import { cancelRecord, editRecord, saveRecord } from "../record-page";

// FLOW-413: the client, venue and vendor pages' Edit follows the page layout.
// FLOW-828/829: the page-wide Edit in the header (no card has its own Edit).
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

// Page-wide Edit (as on the event page, FLOW-388): the header's one Edit turns
// every field box on the page into its input, in the field card and in any
// "This record" card alike; a field no box shows has no input. Save changes is
// one request; Cancel discards everything.
async function checkPageEdit(
  page: Page,
  { api, pageKey, factsCard, facts, moved, movedValue, hidden }:
    { api: RegExp; pageKey: string; factsCard: string; facts: string; moved: string; movedValue: string; hidden: string },
) {
  const block = page.locator(`[data-block-id="${factsCard}"]`);
  const factsLocator = page.locator(`[data-field-card="${factsCard}"]`);
  const card = page.locator('[data-card-id="card-1"]');
  await expect(card).toBeVisible();
  await expect(block.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editRecord(page, pageKey);
  await expect(factsLocator.getByLabel(facts, { exact: true })).toBeVisible();
  // The moved field edits where it shows, in its own card.
  await expect(card.getByLabel(moved, { exact: true })).toBeVisible();
  await expect(factsLocator.getByLabel(moved, { exact: true })).toHaveCount(0);
  // A field no box shows has no input.
  await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  await expect(block.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (api.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await card.getByLabel(moved, { exact: true }).fill(movedValue);
  await saveRecord(page, pageKey);
  await expect(card.getByText(movedValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);

  // Cancel discards the edits.
  await editRecord(page, pageKey);
  await card.getByLabel(moved, { exact: true }).fill("Discarded");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(card.getByText(movedValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
}

test("the client page's Edit follows the layout", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto(`/#/clients/${juniper().id}`);
  expect((await putLayout(page, "clients.detail", layoutWith("client-facts", "client-facts", ["name", "kind"], "notes"))).status).toBe(200);
  await page.reload();
  await checkPageEdit(page, {
    api: /\/api\/clients\/[^/]+$/,
    pageKey: "clients.detail",
    factsCard: "client-facts",
    facts: "Type",
    moved: "Notes",
    movedValue: "Prefers email",
    hidden: "Salespeople",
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
    moved: "Parking notes",
    movedValue: "North lot after 6 pm",
    hidden: "Load-in notes",
  });
});

test("the vendor page's Edit follows the layout", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(s.vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" });
  });
  await page.goto(`/#/vendors/${vendorId}`);
  expect((await putLayout(page, "vendors.detail", layoutWith("vendor-facts", "vendor-facts", ["name", "orderCutoff"], "notes"))).status).toBe(200);
  await page.reload();
  await checkPageEdit(page, {
    api: /\/api\/vendors\/[^/]+$/,
    pageKey: "vendors.detail",
    factsCard: "vendor-facts",
    facts: "Order cutoff",
    moved: "Notes",
    movedValue: "Ask for the loading dock",
    hidden: "Vendor portal URL",
  });
});
