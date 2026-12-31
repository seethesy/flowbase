import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import type { Locator, Page } from "@playwright/test";
import { seedUsers } from "../../../worker/db/seed";
import { browserDb, seedLeads, seedRecords, leadIdOf } from "../database";
import { glanceTile } from "../event-page";
import { fallGala, juniper, lead } from "../fixtures";
import { invoices, proposals } from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";
import { baseInvoiceContent } from "../../../shared/document-template";
import { cancelEditing, editorBar, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Sidebar headings, tabs and collapse button, and the breadcrumb, header and
// profile menu. seedUsers: each role full-time then part-time.
const salesperson = seedUsers.find((u) => u.role === "salesperson")!;
const partTimeStaff = seedUsers.find((u) => u.role === "part_time_staff")!;

const allHeadings = ["Dashboard", "Sales", "Events", "Staffing", "Compensation", "Inventory", "Kitchen", "Marketing", "Messages", "Documents"];
// Analytics, then Company settings, for those with a tab under them.
const withCompanySettings = [...allHeadings, "Analytics", "Company Settings"];
async function headings(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
  return page.getByRole("navigation", { name: "Main" }).getByRole("link").allTextContents();
}
const tabs = (page: Page, heading: string) =>
  page.getByRole("navigation", { name: `${heading} Pages` }).getByRole("link");

test("admin sees every heading and tab, and tabs deep-link", async ({ page, isMobile }) => {
  await page.goto("/#/sales/time-tracking");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Sales\s*\/\s*Time Tracking/);
  await expect(tabs(page, "Sales").filter({ hasText: "Time Tracking" })).toHaveAttribute("aria-current", "page");
  expect(await headings(page, isMobile)).toEqual(withCompanySettings);
  await expect(page.getByRole("link", { name: "Settings", exact: true })).toBeVisible();
  // An icon button named Help on a computer; a link with its words in the phone drawer.
  await expect(page.getByRole("link", { name: isMobile ? "Help & Resources" : "Help", exact: true })).toBeVisible();
});

test("a heading opens its first tab", async ({ page, isMobile }) => {
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Staffing", exact: true }).click();
  // Staffing opens on My schedule; Schedule holds the pinned Notes card.
  await expect(page).toHaveURL(/#\/staffing\/my-schedule$/);
  await expect(page.getByRole("heading", { name: "My Schedule", level: 1 })).toBeVisible();
  await expect(tabs(page, "Staffing")).toHaveText(["My Schedule", "Schedule", "Staff Directory", "SOPs", "Notes"]);
  await tabs(page, "Staffing").filter({ hasText: /^Schedule$/ }).click();
  await expect(page.getByRole("heading", { name: "Schedule", level: 1 })).toBeVisible();
  await expect(page.getByText("No pinned note. Pin one from a Notes tab.")).toBeVisible();
  // Marketing › Content is the photo gallery.
  await page.goto("/#/marketing");
  await expect(page.getByRole("heading", { name: "Content", level: 1 })).toBeVisible();
  // Documents is a live library, not a placeholder.
  await page.goto("/#/documents");
  await expect(page.getByRole("heading", { name: "Documents", level: 1 })).toBeVisible();
});

const salesTabs = ["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"];
const markedTabs = (page: Page) => page.getByRole("navigation", { name: "Sales Pages" }).locator('a[aria-current="page"]');

databaseTest("a salesperson sees every heading and all five Sales tabs", async ({ page, isMobile }) => {
  await mockBrowserAuth(page, { userId: salesperson.id });
  await page.goto("/#/leads");
  await expect(tabs(page, "Sales")).toHaveText(salesTabs);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Sales\s*\/\s*Leads/);
  expect(await headings(page, isMobile)).toEqual(withCompanySettings);
});

test("Sales opens on Pipeline, and each of its pages marks its own tab", async ({ page, isMobile }) => {
  const maya = lead({ name: "Maya Ortiz" });
  await seedLeads([maya]);
  await seedProposal();
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales", exact: true }).click();
  await expect(page).toHaveURL(/#\/sales\/pipeline$/);
  await expect(tabs(page, "Sales")).toHaveText(salesTabs);
  for (const [path, tab] of [
    ["/sales/pipeline", "Pipeline"], ["/leads", "Leads"], ["/proposals", "Proposals"], ["/sales/invoices", "Invoices"], ["/sales/time-tracking", "Time Tracking"],
    [`/leads/${maya.id}`, "Leads"], [`/proposals/${proposalId}`, "Proposals"],
  ]) {
    await page.goto(`/#${path}`);
    await expect(markedTabs(page), path).toHaveText([tab]);
  }
});

test("a Sales page without a tab opens from its address under Sales, with no tab marked", async ({ page, isMobile }) => {
  await seedRecords({ clients: [juniper()] });
  for (const [path, name] of [
    ["/sales/overview", "Overview"], ["/leads/contracts", "Contracts"], ["/leads/payment", "Payment"], ["/sales/past-events", "Past Events"],
    ["/sales/network", "Network"], ["/sales/analytics", "Analytics"], ["/sales/pricing", "Pricing"], ["/beos", "BEOs"],
  ]) {
    await page.goto(`/#${path}`);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    // Phones show a back arrow and the page's own title, and no trail.
    await expect(crumbs.locator("a:not(.phone-back)"), path).toHaveText(isMobile ? [] : ["Workspace", "Sales"]);
    const title = isMobile ? await page.getByRole("heading", { level: 1 }).first().innerText() : name;
    await expect(crumbs.locator('[aria-current="page"]'), path).toHaveText(title);
    await expect(tabs(page, "Sales"), path).toHaveText(salesTabs);
    await expect(markedTabs(page), path).toHaveCount(0);
  }
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("heading", { name: juniper().name, level: 1 })).toBeVisible();
  await expect(markedTabs(page)).toHaveCount(0);
  if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales", exact: true })).toHaveClass(/active/);
});

test("all five Sales tabs can be reached at 390 wide", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/sales/pipeline");
  for (const name of [...salesTabs].reverse()) {
    await tabs(page, "Sales").filter({ hasText: name }).click();
    await expect(markedTabs(page)).toHaveText([name]);
    // The marked tab is bolder, so wider: the bar can still show all of it.
    await markedTabs(page).scrollIntoViewIfNeeded();
    await expect(markedTabs(page)).toBeInViewport({ ratio: 0.99 });
  }
  // The tab bar scrolls on its own; the page doesn't.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the Sales tabs and lead rows on Pipeline and Leads don't crowd at 1280×800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedLeads([lead({ name: "Pat Pitch", status: "p_sent" }), lead({ name: "Iva Inquiry", status: "inquiry" })]);
  for (const [path, name] of [["/sales/pipeline", "Pat Pitch"], ["/leads", "Iva Inquiry"]]) {
    await page.goto(`/#${path}`);
    await expect(page.getByRole("row").filter({ hasText: name })).toBeVisible();
    await startEditing(page);
    await expectNoCrowding(page.getByRole("navigation", { name: "Sales Pages" }));
    await expectNoCrowding(page.locator('[data-block-id="lead-table"]').getByRole("row").filter({ hasText: name }));
    await cancelEditing(page);
  }
});

databaseTest("part-time staff only see the tabs they can open", async ({ page, isMobile }) => {
  await mockBrowserAuth(page, { userId: partTimeStaff.id });
  // Venues are on Network; they can't read clients.
  await page.goto("/#/sales/network?view=venues");
  await expect(page.getByRole("heading", { name: "Venues", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Clients" })).toHaveCount(0);
  // The section tab bar is omitted when Time Tracking is this role's only Sales tab.
  await expect(tabs(page, "Sales")).toHaveCount(0);
  await page.goto("/#/inventory");
  await expect(tabs(page, "Inventory")).toHaveText(["Inventory", "Bar Inventory", "Order", "Vendors", "Photos"]);
  await page.goto("/#/beos");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("BEOs");
  expect(await headings(page, isMobile)).toEqual(allHeadings);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sales", exact: true })).toHaveAttribute("href", "#/sales/time-tracking");
});

test("the button at the sidebar's foot collapses and expands it, by mouse and keyboard, and it is remembered", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones open the sidebar as a drawer instead.");
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  const sidebar = page.locator("aside.sidebar");
  await expect(sidebar).not.toHaveClass(/collapsed/);
  // No strip along the sidebar's edge: the button is the one control (its keyboard shortcut presses it).
  await expect(page.locator(".sidebar-edge")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /(Collapse|Expand) Sidebar/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Collapse Sidebar" }).click();
  await expect(sidebar).toHaveClass(/collapsed/);
  await page.reload();
  await expect(page.locator("aside.sidebar")).toHaveClass(/collapsed/);
  // By keyboard: Enter expands it, and the button keeps the focus, so Space collapses it again.
  await page.getByRole("button", { name: "Expand Sidebar" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
  await expect(page.getByRole("button", { name: "Collapse Sidebar" })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("aside.sidebar")).toHaveClass(/collapsed/);
  await page.getByRole("button", { name: "Expand Sidebar" }).click();
  await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
  await page.reload();
  await expect(page.locator("aside.sidebar")).not.toHaveClass(/collapsed/);
});

test("breadcrumb segments link back up the path", async ({ page, isMobile }) => {
  // Approvals left the Dashboard tabs; Tasks is under Dashboard.
  await page.goto("/#/tasks");
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
  // Phones hide the Workspace segment to save room.
  await expect(crumbs.getByRole("link")).toHaveText(isMobile ? ["Dashboard"] : ["Workspace", "Dashboard"]);
  await crumbs.getByRole("link", { name: "Dashboard" }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.locator("header .global-search-trigger kbd")).toHaveCount(0);
  await expect(page.locator("header").getByText("DEMO", { exact: true })).toHaveCount(0);
});

test("the profile menu closes on an outside click, Escape and navigation", async ({ page }) => {
  await page.goto("/");
  const menuButton = page.getByRole("button", { name: "Open Profile Menu" });
  const item = page.locator(".profile-dropdown").getByRole("link", { name: "Profile", exact: true });
  await menuButton.click();
  await expect(item).toBeVisible();
  await page.locator("main").click({ position: { x: 5, y: 5 } });
  await expect(item).toHaveCount(0);
  await menuButton.click();
  await page.keyboard.press("Escape");
  await expect(item).toHaveCount(0);
  await menuButton.click();
  await page.evaluate(() => (window.location.hash = "#/settings"));
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(item).toHaveCount(0);
});

// The breadcrumb says where a page lives, the same however it was
// reached; the back link names the page someone came from. Desktop only:
// phones show a back arrow and the page's name instead.
const crumbsOf = (page: Page) => page.getByRole("navigation", { name: "Breadcrumb" });
const crumbText = async (crumbs: Locator) => (await crumbs.innerText()).replace(/\s+/g, " ").trim();
const longTitle = "Synthetic holiday party for Northwind Traders, with dinner and dancing";
const proposalId = "f0000000-0000-4000-8000-000000008551";
const invoiceId = "e5400000-0000-4000-8000-000000008551";

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: longTitle }));
}

test("Company settings › Templates reads Workspace / Company settings / Templates from a proposal's editor, as from the sidebar", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page's name.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposal();
  await page.goto(`/#/proposals/${proposalId}/edit`);
  await expect(page.locator("#main-content h1").first()).toContainText(longTitle);
  // From the editor (a link to Company settings › Staff), then its Templates tab.
  await page.evaluate(() => (window.location.hash = "#/company-settings/staff"));
  await expect(page).toHaveURL(/#\/company-settings\/staff$/);
  await tabs(page, "Company Settings").filter({ hasText: "Templates" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/templates$/);
  const crumbs = crumbsOf(page);
  await expect(crumbs).toHaveText(/^\s*Workspace\s*\/\s*Company Settings\s*\/\s*Templates\s*$/);
  await expect(crumbs).not.toContainText(longTitle.slice(0, 20));
  const fromEditor = await crumbText(crumbs);
  // From the sidebar: the same breadcrumb. (The breadcrumb's own Company
  // settings crumb is a link too.)
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Company Settings", exact: true }).click();
  await tabs(page, "Company Settings").filter({ hasText: "Templates" }).click();
  await expect(page).toHaveURL(/#\/company-settings\/templates$/);
  await expect(crumbs).toHaveText(/^\s*Workspace\s*\/\s*Company Settings\s*\/\s*Templates\s*$/);
  expect(await crumbText(crumbs)).toBe(fromEditor);
  await expect(crumbs.getByRole("link")).toHaveText(["Workspace", "Company Settings"]);
});

test("a task's crumb is its title and an invoice's its number, on a direct visit and after a reload", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page's name.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  const taskId = await browserDb(async (db) => {
    await db.insert(invoices).values({ id: invoiceId, eventId: fallGala().id, number: "INV-8551", amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: invoiceId, content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" }, template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null }, eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com" });
    return createTask(db, null, taskInputSchema.parse({ title: "Synthetic load the truck", managerIds: [] }));
  });
  const crumbs = crumbsOf(page);
  const current = crumbs.locator('[aria-current="page"]');
  await page.goto(`/#/tasks/${taskId}`);
  await expect(current).toHaveText("Synthetic load the truck");
  await expect(crumbs.getByRole("link")).toHaveText(["Workspace", "Dashboard", "Tasks"]);
  await page.reload();
  await expect(current).toHaveText("Synthetic load the truck");
  await page.goto(`/#/sales/invoices/${invoiceId}`);
  await expect(current).toHaveText("INV-8551");
  await expect(crumbs.getByRole("link")).toHaveText(["Workspace", "Sales", "Invoices"]);
  await page.reload();
  await expect(current).toHaveText("INV-8551");
});

test("a record page's breadcrumb is the same from its list and from a link on another record", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page's name.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const crumbs = crumbsOf(page);
  const clientCrumbs = /^\s*Workspace\s*\/\s*Sales\s*\/\s*Network\s*\/\s*Juniper & Co\.\s*$/;
  // The client from its list, Network: the row opens it (its name
  // is not a link of its own).
  await page.goto("/#/sales/network");
  await page.locator("#main-content").getByRole("row", { name: /Juniper & Co\./ }).getByText("Juniper & Co.", { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(crumbs).toHaveText(clientCrumbs);
  const fromList = await crumbText(crumbs);
  // The client from its event's page: the same crumbs; the back link names the event.
  await page.goto(`/#/events/${fallGala().id}`);
  await glanceTile(page, "client").getByRole("link", { name: "Juniper & Co.", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  await expect(crumbs).toHaveText(clientCrumbs);
  expect(await crumbText(crumbs)).toBe(fromList);
  await expect(crumbs).not.toContainText("Fall gala");
  // The event from its list and from the client's page.
  const eventCrumbs = /^\s*Workspace\s*\/\s*Events\s*\/\s*Fall gala\s*$/;
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(crumbs).toHaveText(eventCrumbs);
  const direct = await crumbText(crumbs);
  await page.goto(`/#/clients/${juniper().id}`);
  await page.locator("#main-content").getByRole("link", { name: "Fall gala" }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}`));
  await expect(crumbs).toHaveText(eventCrumbs);
  expect(await crumbText(crumbs)).toBe(direct);
});

test("from the Lead chip and back, the event's back link still leads where it did", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.setViewportSize({ width: 1280, height: 800 });
  // A Pending event and the lead it was made from: one name for both.
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  const leadId = leadIdOf(fallGala().id);
  await page.goto(`/#/clients/${juniper().id}`);
  await page.locator("#main-content").getByRole("link", { name: "Fall gala" }).first().click();
  const chip = page.locator('.at-a-glance [data-glance="lead"]').getByRole("link");
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${leadId}$`));
  // The lead page's back link leads to its event.
  const back = page.locator("#main-content .back-link").first();
  await expect(back).toHaveText("← Fall gala");
  await back.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(back).toHaveText(`← ${juniper().name}`);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
});

test("at 1280×800 the proposal editor's breadcrumb fits on one line, clear of the search box", async ({ page, isMobile }) => {
  test.skip(isMobile, "Phones show a back arrow and the page's name.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedProposal();
  await page.goto(`/#/proposals/${proposalId}/edit`);
  const crumbs = crumbsOf(page);
  // The proposal's name, cut to 40 characters; the whole name on hover.
  const name = crumbs.locator(".crumb-name");
  await expect(name).toHaveText(`${longTitle.slice(0, 40).trimEnd()}…`);
  await expect(name).toHaveAttribute("title", longTitle);
  await expect(crumbs.locator('[aria-current="page"]')).toHaveText("Edit");
  // Workspace first; if the bar is too narrow, only the middle collapses to "…".
  await expect(crumbs.getByRole("link").first()).toHaveText("Workspace");
  await expect(crumbs.getByRole("link").last()).toHaveText(`${longTitle.slice(0, 40).trimEnd()}…`);
  // One line: every crumb on the same row, and the bar ends before the search box.
  const boxes = await crumbs.locator(".crumb").evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
  expect(new Set(boxes.map(Math.round)).size).toBe(1);
  const bar = (await crumbs.boundingBox())!;
  const search = (await page.getByRole("button", { name: "Search Anything" }).boundingBox())!;
  expect(bar.x + bar.width).toBeLessThanOrEqual(search.x);
  expect(await crumbs.evaluate((nav) => nav.scrollWidth <= nav.clientWidth + 1)).toBe(true);
  await expectNoCrowding(page.locator(".top-header"));
  // The editor-open check: the editor's top bar takes the header's place.
  await startEditing(page);
  await expectNoCrowding(editorBar(page));
});
