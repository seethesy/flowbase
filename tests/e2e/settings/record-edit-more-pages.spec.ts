import { test, expect, type Page } from "../auth-fixture";
import type { Locator } from "@playwright/test";
import { chairs, fallGala, juniper } from "../fixtures";
import { browserDb, seedInventory, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { builtin, gridDoc, putLayout } from "./page-grid-helpers";
import { answerDialog } from "../dialog";

// The inventory item page, the staff page and the proposal drawer's
// facts edit in place and follow the page layout, as the client, venue and
// vendor pages do: a field moved into a "This record" card is
// edited there, a field no box shows has no input, and edits in two
// cards save in one request; Cancel discards them.
const proposalId = "c4000000-0000-4000-8000-000000000415";

// A page layout: the field card shows `facts`; a "This record" card shows `moved`.
const layoutWith = (factsCard: string, facts: string[], moved?: string) => ({
  ...gridDoc([10000], [4000, 2000], [builtin(factsCard, 0, 0)]),
  blocks: [
    builtin(factsCard, 0, 0),
    ...(moved
      ? [{ kind: "card", id: "card-1", x: 0, y: 1, w: 1, h: 1, card: { title: "Moved here", source: { type: "record" }, filters: [], limit: 10,
          display: { type: "boxes", grid: { cols: [10000], rows: [600], regions: [] }, boxes: [{ id: "field-1", kind: "field", field: moved, x: 0, y: 0, w: 1, h: 1 }] } } }]
      : []),
  ],
  fieldBoxes: { [factsCard]: { grid: { cols: [5000, 5000], rows: [600], regions: [] }, boxes: facts.map((field, i) => ({ id: `field-${i + 1}`, kind: "field", field, x: i, y: 0, w: 1, h: 1 })) } },
});

async function checkEditMode(
  page: Page,
  scope: Page | Locator,
  {
    api,
    factsCard,
    moved,
    movedValue,
    movedShown = movedValue,
    facts,
    factsValue,
    hidden,
  }: { api: RegExp; factsCard: string; moved: string; movedValue: string; movedShown?: string; facts: string; factsValue: string; hidden?: string },
) {
  const factsLocator = scope.locator(`[data-field-card="${factsCard}"]`);
  const card = scope.locator('[data-card-id="card-1"]');
  await expect(card).toBeVisible();
  await scope.getByRole("button", { name: "Edit", exact: true }).click();
  // The moved field's input is in the card, not in the field card.
  await expect(card.getByLabel(moved, { exact: true })).toBeVisible();
  await expect(factsLocator.getByLabel(moved, { exact: true })).toHaveCount(0);
  // A field no box shows has no input.
  if (hidden) await expect(scope.getByLabel(hidden, { exact: true })).toHaveCount(0);
  // Edits in two cards, one request.
  const writes: string[] = [];
  page.on("request", (request) => {
    if (api.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await card.getByLabel(moved, { exact: true }).fill(movedValue);
  await factsLocator.getByLabel(facts, { exact: true }).fill(factsValue);
  await scope.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByText(movedShown, { exact: true })).toBeVisible();
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);

  // Cancel discards both.
  await scope.getByRole("button", { name: "Edit", exact: true }).click();
  await card.getByLabel(moved, { exact: true }).fill("Discarded");
  await factsLocator.getByLabel(facts, { exact: true }).fill("Discarded too");
  await scope.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerDialog(page, "Discard");
  await expect(card.getByText(movedShown, { exact: true })).toBeVisible();
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
}

// The inventory item and staff pages have no page-wide Edit; a
// fact card's own Edit turns only that card into a form, so a field moved into
// a "This record" card stays text there. Save is one request; Cancel discards.
async function checkCardEdit(
  page: Page,
  { api, factsCard, moved, facts, factsValue, hidden }: { api: RegExp; factsCard: string; moved: string; facts: string; factsValue: string; hidden?: string },
) {
  const block = page.locator(`[data-block-id="${factsCard}"]`);
  const factsLocator = page.locator(`[data-field-card="${factsCard}"]`);
  const card = page.locator('[data-card-id="card-1"]');
  await expect(card).toBeVisible();
  await expect(page.locator(".page-heading").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await block.getByRole("button", { name: "Edit", exact: true }).first().click();
  await expect(factsLocator.getByLabel(facts, { exact: true })).toBeVisible();
  await expect(card.getByLabel(moved, { exact: true })).toHaveCount(0);
  if (hidden) await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (api.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await factsLocator.getByLabel(facts, { exact: true }).fill(factsValue);
  await block.getByRole("button", { name: "Save", exact: true }).click();
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
  await block.getByRole("button", { name: "Edit", exact: true }).first().click();
  await factsLocator.getByLabel(facts, { exact: true }).fill("Discarded");
  await block.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerDialog(page, "Discard");
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
}

test("inventory item fact card edits in place and follows the layout", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  expect((await putLayout(page, "inventory.detail", layoutWith("item-facts", ["name", "code"], "description"))).status).toBe(200);
  await page.reload();
  await checkCardEdit(page, {
    api: /\/api\/inventory\/items\/[^/]+$/,
    factsCard: "item-facts",
    moved: "Description",
    facts: "Code",
    factsValue: "CH-415",
    hidden: "Group",
  });
});

test("staff fact card edits in place and follows the layout", async ({ page }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await page.goto(`/#/staff/${member.id}`);
  expect((await putLayout(page, "staff.detail", layoutWith("staff-facts", ["name", "email"], "mobile"))).status).toBe(200);
  await page.reload();
  await checkCardEdit(page, {
    api: /\/api\/staff\/[^/]+$/,
    factsCard: "staff-facts",
    moved: "Mobile",
    facts: "Name",
    factsValue: "Jordan Example",
    hidden: "Secondary email (optional)",
  });
});

test("proposal page facts follow the layout (page)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal" });
  });
  await page.goto(`/#/proposals/${proposalId}`);
  expect((await putLayout(page, "proposals.detail", layoutWith("proposal-facts", ["title", "stage"], "notes"))).status).toBe(200);
  await page.reload();
  // The proposal's own page.
  const drawer = page.locator("#main-content");
  await checkEditMode(page, drawer, {
    api: /\/api\/proposals\/[^/]+$/,
    factsCard: "proposal-facts",
    moved: "Notes",
    movedValue: "Send with the tasting menu",
    facts: "Title",
    factsValue: "Gala proposal v2",
  });

  // With Notes in no box, Edit mode has no Notes input.
  expect((await putLayout(page, "proposals.detail", layoutWith("proposal-facts", ["title", "stage"]))).status).toBe(200);
  await page.reload();
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(drawer.getByLabel("Title", { exact: true })).toBeVisible();
  await expect(drawer.getByLabel("Notes", { exact: true })).toHaveCount(0);
});
