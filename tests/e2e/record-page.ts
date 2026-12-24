import { expect, type Page } from "@playwright/test";

// Page-wide Edit on a record page (the client, venue and vendor pages; the
// event page's own helpers are in event-page.ts): one Edit in the header turns
// every card's stored fields into inputs; Cancel and Save changes take its
// place while editing (Save Changes on a lead), and no card has its own Edit, Save or Cancel.
export const recordHeader = (page: Page, pageKey: string) => page.locator(`[data-page-header="${pageKey}"]`);
export const block = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`).first();

export async function editRecord(page: Page, pageKey: string) {
  await recordHeader(page, pageKey).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(recordHeader(page, pageKey).getByRole("button", { name: /^Save changes$/i })).toBeVisible();
}

export async function saveRecord(page: Page, pageKey: string) {
  await recordHeader(page, pageKey).getByRole("button", { name: /^Save changes$/i }).click();
  await expect(recordHeader(page, pageKey).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
}

export async function cancelRecord(page: Page, pageKey: string) {
  await recordHeader(page, pageKey).getByRole("button", { name: "Cancel", exact: true }).click();
}

// Edit's place in the header holds Cancel and Save changes, in that order.
export async function expectEditing(page: Page, pageKey: string) {
  await expect(recordHeader(page, pageKey).locator(`[data-header-action="${pageKey}.edit"]`).getByRole("button"))
    .toHaveText(["Cancel", "Save changes"]);
}

// A person's profile has no page-wide Edit: each card the viewer may change has
// its own pencil ("Edit contact"), which turns that card alone into a form with
// Cancel and Save.
export const profileCards = { contact: "staff-facts", work: "staff-positions", proposals: "staff-proposal" };
export const cardPencil = (page: Page, id: string) => block(page, id).getByRole("button", { name: /^Edit / });
export async function editCard(page: Page, id: string) {
  await cardPencil(page, id).click();
  await expect(block(page, id).getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
}
export async function saveCard(page: Page, id: string, name = "Save") {
  await block(page, id).getByRole("button", { name, exact: true }).click();
  await expect(cardPencil(page, id)).toBeVisible();
}

// No card shows its own Edit, Save or Cancel.
export async function expectNoCardEdit(page: Page, blocks: string[]) {
  for (const id of blocks)
    for (const name of ["Edit", "Save", "Cancel"])
      await expect(block(page, id).getByRole("button", { name, exact: true }), `${name} in ${id}`).toHaveCount(0);
}

// On a phone, each box of a page in Edit is as wide as the field it is in, and
// the page doesn't scroll sideways.
export async function expectFullWidthBoxes(page: Page) {
  const narrow = await page.locator(".at-a-glance[data-editing] .edit-box").evaluateAll((nodes) => nodes.flatMap((node) => {
    const [box, tile] = [node.lastElementChild!.matches("small") ? node.children[1] : node.lastElementChild!, node.closest(".glance-tile")!].map((each) => each.getBoundingClientRect());
    return box.width >= tile.width - 1 ? [] : [`${node.firstElementChild!.textContent}: ${box.width} of ${tile.width}`];
  }));
  expect(narrow).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}
