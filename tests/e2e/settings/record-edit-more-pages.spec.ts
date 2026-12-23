import { test, expect, type Page } from "../auth-fixture";
import { chairs } from "../fixtures";
import { seedInventory } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { builtin, gridDoc, putLayout } from "./page-grid-helpers";
import { answerDialog } from "../dialog";
import { cancelRecord, editCard, editRecord, saveCard, saveRecord } from "../record-page";

// The inventory item page's facts edit in place and follow the page layout, as
// the client, venue and vendor pages do: a field moved into a "This record" card
// is edited there, a field no box shows has no input, and edits in two cards
// save in one request; Cancel discards them. The staff page's cards are changed
// one at a time instead.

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

// Page-wide Edit on the inventory item page (the header's
// Edit, Cancel and Save changes) follows the layout the same way: a
// moved field is edited in its "This record" card, a field no box shows has no
// input, edits in two cards save in one request, and Cancel discards them.
async function checkPageEdit(
  page: Page,
  { pageKey, api, factsCard, moved, movedValue, facts, factsValue, hidden }:
    { pageKey: string; api: RegExp; factsCard: string; moved: string; movedValue: string; facts: string; factsValue: string; hidden?: string },
) {
  const factsLocator = page.locator(`[data-field-card="${factsCard}"]`);
  const card = page.locator('[data-card-id="card-1"]');
  await expect(card).toBeVisible();
  await expect(page.locator(`[data-block-id="${factsCard}"]`).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await editRecord(page, pageKey);
  await expect(card.getByLabel(moved, { exact: true })).toBeVisible();
  await expect(factsLocator.getByLabel(moved, { exact: true })).toHaveCount(0);
  if (hidden) await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  const writes: string[] = [];
  page.on("request", (request) => {
    if (api.test(request.url()) && ["PUT", "PATCH"].includes(request.method())) writes.push(request.url());
  });
  await card.getByLabel(moved, { exact: true }).fill(movedValue);
  await factsLocator.getByLabel(facts, { exact: true }).fill(factsValue);
  await saveRecord(page, pageKey);
  await expect(card.getByText(movedValue, { exact: true })).toBeVisible();
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);

  await editRecord(page, pageKey);
  await card.getByLabel(moved, { exact: true }).fill("Discarded");
  await factsLocator.getByLabel(facts, { exact: true }).fill("Discarded too");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(card.getByText(movedValue, { exact: true })).toBeVisible();
  await expect(factsLocator.getByText(factsValue, { exact: true })).toBeVisible();
  expect(writes).toHaveLength(1);
}

test("the inventory item page's Edit edits in place and follows the layout", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await page.goto(`/#/inventory/${chairs().id}`);
  expect((await putLayout(page, "inventory.detail", layoutWith("item-facts", ["name", "code"], "description"))).status).toBe(200);
  await page.reload();
  await checkPageEdit(page, {
    pageKey: "inventory.detail",
    api: /\/api\/inventory\/items\/[^/]+$/,
    factsCard: "item-facts",
    moved: "Description",
    movedValue: "Stackable synthetic chair",
    facts: "Code",
    factsValue: "CH-415",
    hidden: "Group",
  });
});

// A profile's cards are each changed on their own: Contact's Edit shows every
// field it saves, whatever boxes the layout gives it, and the Admin's own card
// shows the new values.
test("the staff page's Contact edits all its fields, whatever its boxes, and a custom card shows them", async ({ page }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await page.goto(`/#/staff/${member.id}`);
  expect((await putLayout(page, "staff.detail", layoutWith("staff-facts", ["name", "mobile"], "address"))).status).toBe(200);
  await page.reload();
  const card = page.locator('[data-card-id="card-1"]');
  const contact = page.locator('[data-block-id="staff-facts"]');
  await expect(card).toBeVisible();
  await expect(contact.getByText("Address", { exact: true })).toHaveCount(0);
  await editCard(page, "staff-facts");
  await expect(card.getByRole("textbox")).toHaveCount(0);
  await contact.getByRole("textbox", { name: "Address", exact: true }).fill("12 Example Lane");
  await contact.getByRole("textbox", { name: "Phone", exact: true }).fill("202-555-0166");
  await saveCard(page, "staff-facts");
  await expect(card.getByText("12 Example Lane", { exact: true })).toBeVisible();
  await expect(contact.getByText("(202) 555-0166", { exact: true })).toBeVisible();
});
