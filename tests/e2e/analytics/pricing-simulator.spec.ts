import { asc, eq } from "drizzle-orm";
import { expect, test, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb, leadIdOf, seedInventory, seedRecords } from "../database";
import { choose } from "../dropdown";
import { chairs, fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { PDF_TYPE } from "../../../shared/proposals";
import * as s from "../../../worker/db/schema";

// The Pricing Simulator on Analytics › Operations: trying numbers on a real
// proposal changes nothing and sends nothing, from the pointer or the keyboard.
const gala = { ...fallGala(), guestCount: 100 };
const proposalId = "f1160000-0000-4000-8000-000000000001";
const versionId = "a1160000-0000-4000-8000-000000000001";
const inputs = ["Price Per Guest", "Guests", "Variable Cost Per Guest", "Fixed Cost"] as const;
type Input = (typeof inputs)[number];

const card = (page: Page) => page.locator("section.panel", { has: page.getByRole("heading", { name: "Pricing Simulator", exact: true }) });
const whatIf = (page: Page) => card(page).getByRole("group", { name: "What If", exact: true });
const slider = (page: Page, input: Input) => whatIf(page).getByRole("slider", { name: input, exact: true });
const box = (page: Page, input: Input) => whatIf(page).getByRole("spinbutton", { name: input, exact: true });
const cells = (page: Page, result: string) => card(page).locator(`[data-result="${result}"]`).getByRole("cell");
const reset = (page: Page) => whatIf(page).getByRole("button", { name: "Reset to the Quote" });

// A $5,000 proposal for 100 guests, whose event cost $20 a guest and $500 besides.
async function seedQuote() {
  await seedRecords({ clients: [juniper()], events: [gala] });
  await seedInventory({ items: [chairs()] });
  await browserDb(async (db) => {
    await db.insert(s.eventFinancials).values({ eventId: gala.id, costsComplete: true });
    await db.insert(s.eventCostLines).values([
      { eventId: gala.id, category: "Food", amountCents: 150_000 }, { eventId: gala.id, category: "Drinks", amountCents: 50_000 },
      { eventId: gala.id, category: "Staff", amountCents: 50_000 },
    ]);
    await db.insert(s.priceListItems).values({ name: "Seated dinner", category: "per_guest_rate", basis: "per_guest", amount: 5_000 });
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(gala.id), clientId: juniper().id, title: "Seated dinner", active: true });
    await db.insert(s.proposalVersions).values({
      id: versionId, proposalId, number: 1, status: "ready", completedAt: new Date("2026-10-23T14:00:00.000Z"),
      pdf: { key: `proposal/${proposalId}/v1/proposal.pdf`, fileName: "gala.pdf", contentType: PDF_TYPE, size: 10 },
      pricing: { lines: [{ id: "food", kind: "menu", section: "", name: "Seated dinner", notes: "", quantity: 100, unitPriceCents: 5_000 }], percentRows: [], subtotalCents: 500_000, totalCents: 500_000 },
    });
    await db.update(s.proposals).set({ currentVersionId: versionId }).where(eq(s.proposals.id, proposalId));
  });
}
// Everything a price, a cost or a quantity could be written to.
const records = () => browserDb(async (db) => ({
  proposals: await db.select().from(s.proposals).orderBy(asc(s.proposals.id)),
  versions: await db.select().from(s.proposalVersions).orderBy(asc(s.proposalVersions.id)),
  mappings: await db.select().from(s.proposalMappings),
  priceList: await db.select().from(s.priceListItems).orderBy(asc(s.priceListItems.id)),
  items: await db.select().from(s.masterInventoryItems).orderBy(asc(s.masterInventoryItems.id)),
  itemPrices: await db.select().from(s.inventoryRentalDetails).orderBy(asc(s.inventoryRentalDetails.itemId)),
  stock: await db.select().from(s.inventoryStock).orderBy(asc(s.inventoryStock.itemId), asc(s.inventoryStock.sectionId)),
  movements: await db.select().from(s.stockMovements),
  events: await db.select().from(s.events),
  financials: await db.select().from(s.eventFinancials),
  costs: await db.select().from(s.eventCostLines).orderBy(asc(s.eventCostLines.id)),
}));
async function open(page: Page) {
  await page.goto("/#/analytics/operations");
  await expect(card(page)).toBeVisible();
}
async function startFromProposal(page: Page) {
  await card(page).getByRole("radio", { name: "Proposal", exact: true }).click();
  await choose(card(page).getByRole("combobox", { name: "Proposal", exact: true }), proposalId);
  await expect(cells(page, "profit")).toHaveText(["$2,500", "$2,500"]);
}
async function expectBoxes(page: Page, values: string[]) {
  for (const [i, input] of inputs.entries()) await expect(box(page, input), input).toHaveValue(values[i]);
}

test("tried on a proposal, it shows both answers, resets to the quote, and changes and sends nothing", async ({ page }) => {
  await seedQuote();
  const before = await records();
  await open(page);
  const sent: { method: string; path: string }[] = [];
  page.on("request", (request) => sent.push({ method: request.method(), path: new URL(request.url()).pathname }));
  await startFromProposal(page);
  await expectBoxes(page, ["50", "100", "20", "500"]);
  await expect(reset(page)).toBeDisabled();

  await box(page, "Guests").fill("120");
  await expect(cells(page, "profit")).toHaveText(["$2,500", "$3,100 +$600 (+24%)"]);
  await box(page, "Variable Cost Per Guest").fill("22");
  await expect(cells(page, "profit")).toHaveText(["$2,500", "$2,860 +$360 (+14.4%)"]);
  await box(page, "Price Per Guest").fill("61.50");
  await box(page, "Fixed Cost").fill("750");
  await expect(cells(page, "fixedCost")).toHaveText(["$500", "$750 +$250 (+50%)"]);

  await reset(page).click();
  await expectBoxes(page, ["50", "100", "20", "500"]);
  for (const result of ["revenue", "variableCost", "fixedCost", "profit", "margin", "profitPerGuest"]) {
    const [original, now] = await cells(page, result).allTextContents();
    expect(now, result).toBe(original);
  }
  // Leaving the page would send anything it had kept back.
  await page.getByRole("navigation", { name: "Analytics Pages" }).getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();

  expect(sent.map(({ path }) => path)).toContain("/api/analytics/pricing-simulator/baseline");
  // The app's own use and time tracking runs on every page.
  const background = ["/api/app-usage/events", "/api/time/sessions"];
  expect(sent.filter(({ method, path }) => !["GET", "HEAD"].includes(method) && !background.includes(path))).toEqual([]);
  expect(await records()).toEqual(before);
});

test("every slider moves from the keyboard, and the box after it takes a typed number", async ({ page }) => {
  await seedQuote();
  await open(page);
  await startFromProposal(page);
  for (const [input, stepped, typed, spoken] of [
    ["Price Per Guest", "51", "62.50", "$62.50"], ["Guests", "101", "140", "140"], ["Variable Cost Per Guest", "20.25", "18.10", "$18.10"], ["Fixed Cost", "525", "640", "$640.00"],
  ] as const) {
    await slider(page, input).focus();
    await page.keyboard.press("ArrowRight");
    await expect(box(page, input), input).toHaveValue(stepped);
    await page.keyboard.press("Tab");
    await expect(box(page, input), input).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(typed);
    await expect(box(page, input), input).toHaveValue(typed);
    await expect(slider(page, input), input).toHaveAttribute("aria-valuetext", spoken);
  }
  // $62.50 less $18.10 for each of 140 guests, less $640.
  await expect(cells(page, "profit")).toHaveText(["$2,500", "$5,576 +$3,076 (+123%)"]);
  await reset(page).focus();
  await page.keyboard.press("Enter");
  await expectBoxes(page, ["50", "100", "20", "500"]);
});

test("its controls don't crowd at 1280×800, with the page editor open too, or on a phone", async ({ page }) => {
  await seedQuote();
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await startFromProposal(page);
  await expectNoCrowding(card(page));
  await startEditing(page);
  await expectNoCrowding(card(page));
  // The editor stops presses on the page but not the arrow keys, which reach the
  // card with every box and slider in it.
  await card(page).getByRole("radio", { name: "Event", exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(slider(page, "Fixed Cost")).toBeVisible();
  await expectNoCrowding(card(page));
  await cancelEditing(page);

  // The page draws its cards anew for a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await openCard(page, "pricing-simulator");
  await startFromProposal(page);
  await card(page).getByRole("radio", { name: "Typed Values", exact: true }).click();
  await expect(slider(page, "Fixed Cost")).toBeVisible();
  await expectNoCrowding(card(page));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
