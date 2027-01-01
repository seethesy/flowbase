import { eq } from "drizzle-orm";
import { expect, test, type Page } from "../auth-fixture";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { fallGala, juniper, lead as leadFixture } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { smallTargets } from "../tap-targets";
import { proposalOptions, proposals, proposalVersions } from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/live-templates";
import { optionLinesOf } from "../../../shared/proposal-options";
import { structuredPricing } from "../../../shared/structured-document";
import { fullBar, GUESTS, pricedProposal } from "../../fixtures/proposal-options";

// Compare Options as the seeded Admin: a lead's proposal (v3, 100 guests, $5,060)
// beside two options of it. Invented names and prices.

const alder = {
  proposal: "f0000000-0000-4000-8000-000000000a41", v3: "a0000000-0000-4000-8000-000000000a43",
  garden: "b0000000-0000-4000-8000-000000000a44", lighter: "b0000000-0000-4000-8000-000000000a45",
};
const optionsPage = `/#/proposals/${alder.proposal}/options`;

async function seedOptions({ options = true } = {}) {
  const inquiry = leadFixture({ name: "Alder Example", eventName: "Alder anniversary", status: "pitching", eventDate: "2026-12-05", guestCount: GUESTS });
  await seedLeads([inquiry]);
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const template = await defaultPublishedTemplate(db, "proposal");
    const ids = { templateId: template.templateId, templateVersionId: template.id, templateVersion: template.number };
    const document = pricedProposal(ids);
    await db.insert(proposals).values({ id: alder.proposal, leadId: inquiry.id, title: "Alder anniversary proposal" });
    await db.insert(proposalVersions).values({
      id: alder.v3, proposalId: alder.proposal, number: 3, status: "ready", completedAt: new Date("2026-11-01T12:00:00Z"),
      pdf: { key: "proposal/synthetic/alder.pdf", fileName: "Alder anniversary - Proposal v3.pdf", contentType: "application/pdf", size: 1000 },
      document, templateVersionId: template.id, pricing: structuredPricing(document, document.adjustments!, GUESTS),
    });
    await db.update(proposals).set({ currentVersionId: alder.v3 }).where(eq(proposals.id, alder.proposal));
    if (!options) return;
    const garden = pricedProposal({ ...ids, drinks: [fullBar], rentals: [], fees: [{ id: "florals", name: "Garden florals", amountCents: 50_000 }] });
    await db.insert(proposalOptions).values([
      { id: alder.garden, proposalId: alder.proposal, name: "Garden stations", lines: optionLinesOf(garden, []), guestCount: GUESTS, createdAt: new Date("2026-11-02T12:00:00Z") },
      { id: alder.lighter, proposalId: alder.proposal, name: "Lighter bar", lines: optionLinesOf(pricedProposal({ ...ids, drinks: [] }), []), guestCount: GUESTS, createdAt: new Date("2026-11-03T12:00:00Z") },
    ]);
  });
}

const header = (page: Page) => page.locator('[data-page-header="proposals.options"]');
const cards = (page: Page) => page.getByRole("group", { name: "Options", exact: true });
const card = (page: Page, name: string) => cards(page).getByRole("button", { name: new RegExp(`^${name}`) });
const table = (page: Page) => page.getByRole("table", { name: "Comparison" });
const line = (page: Page, name: string) => table(page).locator("tr").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
const expectLine = (page: Page, name: string, sides: string[]) => expect(line(page, name).getByRole("cell")).toHaveText(sides);
const versions = () => browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, alder.proposal)).orderBy(proposalVersions.number));
const openOptions = async (page: Page, address = optionsPage) => {
  await page.goto(address);
  await expect(header(page).getByRole("heading", { name: "Compare Options", level: 1 })).toBeVisible();
};

test("More opens Compare Options from a lead's proposal, and an event's proposal doesn't have it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptions();
  await page.goto(`/#/proposals/${alder.proposal}`);
  await choose(page.locator('[data-page-header="proposals.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Compare Options" });
  await expect(header(page).getByRole("heading", { name: "Compare Options", level: 1 })).toBeVisible();
  await expect(header(page).getByRole("link", { name: "Alder anniversary" })).toBeVisible();
  await expect(header(page)).toContainText("100 guests");
  await expect(header(page).getByRole("link", { name: "Baseline: Proposal v3" })).toHaveAttribute("href", `#/proposals/${alder.proposal}`);

  // The same proposal, once its lead has an event.
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.update(proposals).set({ leadId: leadIdOf(fallGala().id) }).where(eq(proposals.id, alder.proposal)));
  await page.goto(`/#/proposals/${alder.proposal}`);
  await page.reload();
  const more = page.locator('[data-page-header="proposals.detail"]').getByRole("combobox", { name: "More", exact: true });
  await expect.poll(() => optionTexts(more)).toContain("History");
  expect(await optionTexts(more)).not.toContain("Compare Options");
});

test("a card for the current version and one for each option, and the chosen one compared line by line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptions();
  await openOptions(page);
  await expect(cards(page).locator(".option-card").first()).toHaveText("Current · v3$5,060$50.60 a guest");
  await expect(card(page, "Garden stations")).toHaveText("Garden stations$5,610+$550 · $56.10 a guest");
  await expect(card(page, "Lighter bar")).toHaveText("Lighter bar$4,070−$990 · $40.70 a guest");
  await expect(card(page, "Garden stations")).toHaveAttribute("aria-pressed", "true");
  await expect(table(page).getByRole("columnheader")).toHaveText(["Line", "Current · v3", "Garden stations", "Price Change"]);
  await expectLine(page, "Alcohol Package", ["Wine and beer · $900", "Full bar · $1,200", "+$300"]);
  await expectLine(page, "Ivory linen", ["10 × $30 · $300", "Not included", "−$300"]);
  await expectLine(page, "Garden florals", ["Not included", "$500", "+$500"]);
  await expectLine(page, "Cake table", ["$300", "$300", "No change"]);
  await expectLine(page, "Subtotal", ["$4,600", "$5,100", "+$500"]);
  await expectLine(page, "Service charge · 10%", ["$460", "$510", "+$50"]);
  await expectLine(page, "Total", ["$5,060", "$5,610", "+$550"]);
  await expectLine(page, "Per Guest", ["$50.60", "$56.10", "+$5.50"]);

  // Another card changes the third column and every price change.
  await card(page, "Lighter bar").click();
  await expect(table(page).getByRole("columnheader").nth(2)).toHaveText("Lighter bar");
  await expect(card(page, "Garden stations")).toHaveAttribute("aria-pressed", "false");
  await expectLine(page, "Wine and beer", ["$900", "Not included", "−$900"]);
  await expectLine(page, "Ivory linen", ["10 × $30 · $300", "10 × $30 · $300", "No change"]);
  await expectLine(page, "Total", ["$5,060", "$4,070", "−$990"]);

  // Changes Only leaves the lines that differ, and the totals.
  await page.getByRole("switch", { name: "Changes Only" }).click();
  await expect(table(page).getByRole("rowheader")).toHaveText(["Drinks", "Wine and beer", "Subtotal", "Service charge · 10%", "Total", "Per Guest"]);
  await page.getByRole("switch", { name: "Changes Only" }).click();
  await expect(line(page, "Cake table")).toBeVisible();
});

test("an option is made, renamed, duplicated and deleted, and the proposal's versions stay as they are", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptions({ options: false });
  const before = await versions();
  await openOptions(page);
  await expect(page.getByText("No options yet. Make one to see what a change would cost.")).toBeVisible();
  await header(page).getByRole("button", { name: "New Option" }).click();
  const form = page.getByRole("dialog", { name: "New Option" });
  await form.getByRole("textbox", { name: "Name" }).fill("Plated dinner");
  await form.getByRole("button", { name: "Create Option" }).click();
  await expect(card(page, "Plated dinner")).toHaveAttribute("aria-pressed", "true");
  await expectLine(page, "Total", ["$5,060", "$5,060", "No change"]);

  await choose(page.getByRole("combobox", { name: "Actions for Plated dinner" }), { label: "Rename" });
  const question = page.getByRole("alertdialog", { name: "Rename Option" });
  await question.getByRole("textbox", { name: "Name" }).fill("Plated supper");
  await question.getByRole("button", { name: "Save" }).click();
  await expect(card(page, "Plated supper")).toBeVisible();

  await choose(page.getByRole("combobox", { name: "Actions for Plated supper", exact: true }), { label: "Duplicate" });
  await expect(card(page, "Copy of Plated supper")).toHaveAttribute("aria-pressed", "true");

  await choose(page.getByRole("combobox", { name: "Actions for Copy of Plated supper" }), { label: "Delete" });
  await page.getByRole("alertdialog", { name: "Delete Copy of Plated supper?" }).getByRole("button", { name: "Delete" }).click();
  await expect(card(page, "Copy of Plated supper")).toHaveCount(0);
  await expect(card(page, "Plated supper")).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(card(page, "Plated supper")).toBeVisible();
  await expect(card(page, "Copy of Plated supper")).toHaveCount(0);
  expect(await versions()).toEqual(before);
});

test("on a phone the cards scroll sideways and each line is a block, with no sideways scroll of the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedOptions();
  await page.goto(optionsPage);
  await expect(card(page, "Garden stations")).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await expect.poll(() => cards(page).evaluate((row) => row.scrollWidth > row.clientWidth)).toBe(true);
  // A line's name, then each side and the change under it.
  await expect(async () => {
    const tops = await line(page, "Ivory linen").locator("th, td").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
    expect(tops).toHaveLength(4);
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    expect(new Set(tops).size).toBe(4);
  }).toPass({ timeout: 5_000 });
  await card(page, "Lighter bar").click();
  await expectLine(page, "Total", ["$5,060", "$4,070", "−$990"]);
  expect(await overflow()).toBeLessThanOrEqual(0);
  await expect.poll(() => page.evaluate(smallTargets, "#main-content")).toEqual([]);
});

test("Compare Options isn't crowded at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedOptions();
  await openOptions(page);
  await expect(line(page, "Total")).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(header(page).locator(".page-header-right"));
  await expectNoCrowdingInRow(cards(page));
  await expectNoCrowding(page.locator('#main-content [data-block-id="comparison"]').locator(".section-heading").first());
  await cancelEditing(page);
});
