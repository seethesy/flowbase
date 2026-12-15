import { test, expect, mockBrowserAuth } from "../auth-fixture";
import type { Page } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { startEditing, saveAndExit, addCard, setCardHeading, cancelEditing } from "../live-edit";
import { crowdingIn, expectNoCrowding } from "../no-crowding";

// On the real Worker and database: Sales, Marketing, Documents and
// These headings open on an Overview tab that starts empty, an Admin adds a card there
// in live edit that everyone then sees, and the other tabs keep their URLs.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} pages` }).getByRole("link");

test("each heading opens on its Overview, and the old tabs keep their URLs", async ({ page, isMobile }) => {
  for (const [heading, url, rest] of [
    // Leads and Proposals moved to the Leads heading; Pricing is new.
    // Past Events, Network and Analytics; Marketing's areas.
    ["Sales", "/sales/overview", ["Pipeline", "Past Events", "Invoices", "Network", "Analytics", "Pricing", "Time Tracking"]],
    // Influencers, Content (was Photos), Partners, Events and Orders.
    ["Marketing", "/marketing/overview", ["Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]],
    // Notes last on Marketing and Documents.
    ["Documents", "/documents/overview", ["Documents", "Templates", "Notes", "BEOs"]],
  ] as const) {
    await page.goto("/");
    if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: heading, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#${url}$`));
    await expect(tabs(page, heading)).toHaveText(["Overview", ...rest]);
    await expect(tabs(page, heading).filter({ hasText: "Overview" })).toHaveAttribute("aria-current", "page");
    // Sales › Overview shows its tiles (the late-stage leads table is
    // Sales › Pipeline), Marketing's has the shared Notes card;
    // Documents starts with the pinned Notes card, empty until a doc
    // is pinned.
    if (heading === "Sales") await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();
    else if (heading === "Marketing") await expect(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
    else await expect(page.getByText("No pinned note. Pin one from a Notes tab.")).toBeVisible();
  }
  // The Sales tracker is under Analytics now.
  await page.goto("/#/sales/analytics");
  await expect(tabs(page, "Sales").filter({ hasText: "Analytics" })).toHaveAttribute("aria-current", "page");
  await page.goto("/#/documents");
  await expect(page.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
  await page.goto("/#/sales/time-tracking");
  await expect(tabs(page, "Sales").filter({ hasText: "Time Tracking" })).toHaveAttribute("aria-current", "page");
  await page.goto("/#/marketing");
  await expect(tabs(page, "Marketing").filter({ hasText: "Content" })).toHaveAttribute("aria-current", "page");
});

test("an Admin adds a card to the Sales overview that everyone sees", async ({ page, browser }) => {
  await page.goto("/#/sales/overview");
  // The tiles are there from the start; the card goes around them.
  await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();
  await startEditing(page);
  // The tiles and Needs action fill the grid, so Add card puts the card in a
  // new row, selected with its Content tab open.
  const builder = await addCard(page);
  await setCardHeading(builder, "Pipeline at a glance");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client" }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Booked this month/ })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/sales/overview");
  await expect(other.getByRole("heading", { name: "Pipeline at a glance" })).toBeVisible();
  await expect(other.getByRole("toolbar", { name: "Page layout" })).toHaveCount(0);
  await context.close();
});

// Each Marketing area is its own page; a card added on one shows
// there for everyone with marketing.read, and on no other tab. Every tab but
// Notes starts with the shared Notes card.
test("an Admin adds a card to Marketing › Socials only", async ({ page, browser }) => {
  for (const area of ["socials", "influencers", "partners", "events", "orders", "seo", "website", "analytics"]) {
    await page.goto(`/#/marketing/${area}`);
    await expect(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
  }
  await page.goto("/#/marketing");
  await expect(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
  await page.goto("/#/marketing/socials");
  await startEditing(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Posting plan");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client" }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Posting plan" })).toBeVisible();
  await page.goto("/#/marketing/events");
  await expect(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Posting plan" })).toHaveCount(0);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/marketing/socials");
  await expect(other.getByRole("heading", { name: "Posting plan" })).toBeVisible();
  await context.close();
});

// Anyone who sees Marketing types in a tab's Notes, and everyone
// sees the saved text with who saved it.
test("a salesperson types Marketing › SEO notes that an Admin then sees", async ({ page, browser }) => {
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/marketing/seo");
  await other.getByRole("textbox", { name: "Notes" }).fill("Refresh the wedding page keywords.");
  await other.getByRole("button", { name: "Save notes" }).click();
  await expect(other.getByRole("status").filter({ hasText: "Notes saved." })).toBeVisible();
  await context.close();

  await page.goto("/#/marketing/seo");
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Refresh the wedding page keywords.");
  await expect(page.getByText(`Last saved by ${salesperson.name}`)).toBeVisible();
  // Each tab keeps its own notes.
  await page.goto("/#/marketing/socials");
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("");
});

// Marketing analytics is one page in two places.
test("Marketing › Analytics and Sales › Analytics › Marketing analytics share a page", async ({ page }) => {
  await page.goto("/#/sales/analytics");
  await page.getByRole("tab", { name: "Marketing analytics" }).click();
  await expect(page).toHaveURL(/#\/sales\/analytics\?view=marketing$/);
  await expect(page.getByRole("heading", { name: "Marketing analytics", level: 1 })).toBeVisible();
  await page.goto("/#/marketing/analytics");
  await expect(page.getByRole("heading", { name: "Marketing analytics", level: 1 })).toBeVisible();
  await expect(tabs(page, "Marketing").filter({ hasText: "Analytics" })).toHaveAttribute("aria-current", "page");
});

// The old Movies and Other Events addresses open Events, whose
// note is its own and stays after a reload; the new tabs say what will be there.
test("Movies and Other Events open Marketing › Events, which keeps its own note", async ({ page }) => {
  for (const old of ["movies", "other-events"]) {
    await page.goto(`/#/marketing/${old}`);
    await expect(page).toHaveURL(/#\/marketing\/events$/);
    await expect(tabs(page, "Marketing").filter({ hasText: "Events" })).toHaveAttribute("aria-current", "page");
  }
  // The tab now holds the events table; empty until an event is flagged.
  await expect(page.getByText("No marketing events yet")).toBeVisible();
  await page.getByRole("textbox", { name: "Notes" }).fill("Friday movie night: popcorn bar.");
  await page.getByRole("button", { name: "Save notes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Notes saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("Friday movie night: popcorn bar.");
  for (const area of ["orders", "overview"]) {
    await page.goto(`/#/marketing/${area}`);
    await expect(page.getByRole("textbox", { name: "Notes" })).toHaveValue("");
  }
});

// Marketing Overview with the editor open at 1280×800: the eleven
// tabs (the row scrolls sideways, so none may overlap or touch) and the Notes
// card stay clear of each other.
test("Marketing › Overview at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/overview");
  await expect(tabs(page, "Marketing")).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]);
  await startEditing(page);
  await expect(page.getByRole("textbox", { name: "Notes" })).toBeVisible();
  expect((await crowdingIn(page.getByRole("navigation", { name: "Marketing pages" }))).filter((problem) => problem.kind !== "outside")).toEqual([]);
  await expectNoCrowding(page.locator(".area-notes"));
  await cancelEditing(page);
});
