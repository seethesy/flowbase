import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { juniper } from "../fixtures";
import { seedRecords } from "../database";
import { builtin, edit, editBlock, gridDoc, putLayout, save, viewBlock } from "./page-grid-helpers";
import { cancelEditing, openPanel, saveAndExit, startEditing } from "../live-edit";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { openAs } from "../notes-card";

// Arranging the sidebar on Developer › Navigation, as the Software Engineer who
// opens it, and hiding things from Admin's own normal view, on the real Worker
// and database.
test.use({ signInAs: "software_engineer" });
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" });
const salesTabs = (page: Page) => page.getByRole("navigation", { name: "Sales Pages" });
const tabNames = async (page: Page) => {
  await expect(salesTabs(page).getByRole("link").first()).toBeVisible();
  return (await salesTabs(page).getByRole("link").allTextContents()).map((text) => text.replace(/Hidden$/, "").trim());
};
async function openNavigation(page: Page) {
  await page.goto("/#/developer/navigation");
  await expect(page.getByRole("list", { name: "Sidebar Headings" })).toBeVisible();
}
async function saveNavigation(page: Page) {
  await page.getByRole("button", { name: "Save Navigation" }).click();
  await expect(page.getByRole("button", { name: "Save Navigation" })).toBeDisabled();
}
// The API as the signed-in browser user.
async function api(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ method, path, body }) => {
      const token = JSON.parse(localStorage.getItem("sb-test-auth-token") ?? "{}").access_token as string;
      const response = await fetch(path, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, body: (await response.json().catch(() => null)) as unknown };
    },
    { method, path, body },
  );
}
const salesTabRow = (page: Page, label: string) =>
  page
    .getByRole("list", { name: "Tabs Under Sales" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("textbox", { name: `Name of Sales › ${label}`, exact: true }) });
async function addSalesTab(page: Page, name: string) {
  await page.getByRole("button", { name: "Add Tab Under Sales" }).click();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).fill(name);
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).press("Enter");
}
async function asSalesperson(page: Page, path: string) {
  const context = await page.context().browser()!.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto(path);
  return { other, close: () => context.close() };
}

test("a Software Engineer adds a Vendors notes tab under Sales with a note; everyone who sees Sales gets it", async ({ page }) => {
  await openNavigation(page);
  await page.getByRole("button", { name: "Add Tab Under Sales" }).click();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).fill("Vendors notes");
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Sidebar Preview" })).toContainText("Vendors notes");
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await salesTabs(page).getByRole("link", { name: "Vendors notes" }).click();
  await expect(page).toHaveURL(/#\/sales\/p\/vendors-notes$/);
  await expect(page.getByRole("heading", { name: "Vendors notes" })).toBeVisible();
  await edit(page);
  await (await openPanel(page, "Add")).getByRole("button", { name: "Note", exact: true }).click();
  // The blank page has an empty cell: the note goes there.
  await page.getByRole("button", { name: /^Place Here: Empty/ }).first().click();
  // A canvas text opens for typing on a double click.
  await page.getByRole("textbox", { name: "Note Text" }).last().dblclick();
  await page.getByRole("textbox", { name: "Note Text" }).last().fill("Call the linen vendor by Friday");
  await save(page);
  await expect(page.getByText("Call the linen vendor by Friday")).toBeVisible();

  const { other, close } = await asSalesperson(page, "/#/sales/overview");
  await salesTabs(other).getByRole("link", { name: "Vendors notes" }).click();
  await expect(other.getByText("Call the linen vendor by Friday")).toBeVisible();
  await expect(other.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Vendors notes");
  await close();
});

test("reordering Sales tabs with the keyboard changes the order and the heading's first tab for everyone", async ({ page }) => {
  await page.goto("/#/sales/overview");
  const before = await tabNames(page);
  expect(before).toEqual(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
  await openNavigation(page);
  const down = page.getByRole("button", { name: "Move Sales › Pipeline Down" });
  await down.focus();
  await page.keyboard.press("Enter");
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  const after = await tabNames(page);
  expect(after.slice(0, 2)).toEqual(["Leads", "Pipeline"]);

  const { other, close } = await asSalesperson(page, "/#/events/overview");
  await sidebar(other).getByRole("link", { name: "Sales" }).click();
  await expect(other).toHaveURL(/#\/leads$/);
  await close();
});

test("hiding a tab hides it for everyone and Show brings it back; Discard changes drops unsaved ones", async ({ page }) => {
  await openNavigation(page);
  await page.getByRole("button", { name: "Hide Sales › Proposals" }).click();
  await expect(page.getByRole("complementary", { name: "Sidebar Preview" })).not.toContainText("Proposals");
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await expect(salesTabs(page).getByRole("link", { name: "Proposals" })).toHaveCount(0);

  const { other, close } = await asSalesperson(page, "/#/proposals");
  await expect(other.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  await close();

  await openNavigation(page);
  await page.getByRole("button", { name: "Show Sales › Proposals" }).click();
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await expect(salesTabs(page).getByRole("link", { name: "Proposals" })).toBeVisible();

  await openNavigation(page);
  await page.getByRole("button", { name: "Hide Sales › Invoices" }).click();
  await page.getByRole("button", { name: "Discard Changes" }).click();
  await expect(page.getByRole("button", { name: "Hide Sales › Invoices" })).toBeVisible();
  await page.goto("/#/sales/overview");
  await expect(salesTabs(page).getByRole("link", { name: "Invoices" })).toBeVisible();
});

test("a Software Engineer adds and renames a heading of their own, and moves it up", async ({ page }) => {
  await openNavigation(page);
  await page.getByRole("button", { name: "Add Heading" }).click();
  await page.getByRole("textbox", { name: "New Heading" }).fill("Partners");
  await page.getByRole("textbox", { name: "New Heading" }).press("Enter");
  await page.getByRole("textbox", { name: "Name of Partners", exact: true }).fill("Vendor partners");
  await page.getByRole("textbox", { name: "Name of Partners", exact: true }).press("Enter");
  await expect(page.getByRole("complementary", { name: "Sidebar Preview" })).toContainText("Vendor partners");
  await page.getByRole("button", { name: "Move Vendor partners Up", exact: true }).click();
  await saveNavigation(page);
  await page.goto("/#/events/overview");
  await sidebar(page).getByRole("link", { name: "Vendor partners" }).click();
  // The address keeps the id it was created with.
  await expect(page).toHaveURL(/#\/partners\/p\/overview$/);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
});

test("Proposals moves under Events with a receipt icon; its page and wording stay", async ({ page }) => {
  await openNavigation(page);
  await choose(page.getByRole("combobox", { name: "Heading for Sales › Proposals" }), { label: "Events" });
  await page.getByRole("button", { name: "Icon for Events › Proposals" }).click();
  const picker = page.getByRole("dialog", { name: "Icon for Events › Proposals" });
  await picker.getByRole("searchbox", { name: "Search icons" }).fill("rece");
  await picker.getByRole("button", { name: "Receipt" }).click();
  await saveNavigation(page);
  await page.goto("/#/events/overview");
  const events = page.getByRole("navigation", { name: "Events Pages" });
  const proposals = events.getByRole("link", { name: "Proposals" });
  await expect(proposals).toBeVisible();
  await expect(proposals.locator(".section-tab-icon")).toBeVisible();
  await proposals.click();
  await expect(page).toHaveURL(/#\/proposals$/);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Events");
});

test("Visible to hides a tab from a role; Settings can't be hidden", async ({ page }) => {
  await openNavigation(page);
  await expect(page.getByRole("button", { name: "Hide Settings", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide Dashboard", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Visible to: Sales › Proposals" }).click();
  await page.getByRole("group", { name: "Visible to Sales › Proposals" }).getByRole("checkbox", { name: /^Salesperson/ }).uncheck();
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await expect(salesTabs(page).getByRole("link", { name: "Proposals" })).toBeVisible();
  const { other, close } = await asSalesperson(page, "/#/sales/overview");
  await expect(salesTabs(other).getByRole("link", { name: "Pipeline" })).toBeVisible();
  await expect(salesTabs(other).getByRole("link", { name: "Proposals" })).toHaveCount(0);
  await close();
});

test("Marketing › SEO hidden from Admin is gone from their normal view, and dimmed with Hidden in live edit", async ({ page: engineer, browser }) => {
  await openNavigation(engineer);
  await engineer.getByRole("button", { name: "Visible to: Marketing › SEO" }).click();
  await engineer.getByRole("group", { name: "Visible to Marketing › SEO" }).getByRole("checkbox", { name: /^Admin/ }).uncheck();
  await saveNavigation(engineer);
  const page = await openAs(browser, "admin");
  await page.goto("/#/marketing/overview");
  const marketing = page.getByRole("navigation", { name: "Marketing Pages" });
  await expect(marketing.getByRole("link", { name: "SEO" })).toHaveCount(0);
  await page.goto("/#/marketing/seo");
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  await page.getByRole("button", { name: "Show in Live Edit" }).click();
  const seo = page.getByRole("navigation", { name: "Marketing Pages" }).getByRole("link", { name: /^SEO/ });
  await expect(seo).toHaveClass(/nav-is-hidden/);
  await expect(seo).toContainText("Hidden");
  await cancelEditing(page);
  await page.goto("/#/marketing/overview");
  await expect(page.getByRole("navigation", { name: "Marketing Pages" }).getByRole("link", { name: /^SEO/ })).toHaveCount(0);

  // Other roles still see it.
  const marketer = seedUsers.find((user) => user.role === "marketing")!;
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: marketer.id });
  await other.goto("/#/marketing/overview");
  await expect(other.getByRole("navigation", { name: "Marketing Pages" }).getByRole("link", { name: "SEO" })).toBeVisible();
  await context.close();
  await page.context().close();
});

test.describe("for an Admin", () => {
  test.use({ signInAs: "admin" });

  test("a block hidden from Admin shows dimmed in live edit and not in normal view", async ({ page }) => {
    await seedRecords({ clients: [juniper()] });
    await page.goto(`/#/clients/${juniper().id}`);
    const doc = gridDoc([10000], [5000, 5000], [
      builtin("client-facts", 0, 0),
      builtin("contacts", 0, 1, 1, 1, { visibleTo: ["sales_manager"] }),
    ]);
    expect((await putLayout(page, "clients.detail", doc)).status).toBe(200);
    await page.reload();
    await expect(viewBlock(page, "clients.detail", "client-facts")).toBeVisible();
    await expect(viewBlock(page, "clients.detail", "contacts")).toHaveCount(0);
    await edit(page);
    const hidden = editBlock(page, "clients.detail", "contacts");
    await expect(hidden).toHaveClass(/is-hidden-from/);
    await expect(hidden.getByText("Hidden", { exact: true })).toBeVisible();
  });
});

test("with no saved icon choice, Sales shows Trending up at 1280 × 800", async ({ page, isMobile }) => {
  test.skip(isMobile, "The sidebar is the desktop menu.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const sales = sidebar(page).getByRole("link", { name: "Sales", exact: true });
  await expect(sales.locator("svg.lucide-trending-up")).toBeVisible();
  await expectNoCrowding(sales);
  // The sidebar is gone while editing, so there is no icon to check there.
  await startEditing(page);
  await expect(sidebar(page)).toHaveCount(0);
  await cancelEditing(page);
  await expect(sales.locator("svg.lucide-trending-up")).toBeVisible();
});

test("a Software Engineer gives Contracts, a page without a tab, one under Sales, and takes it away again", async ({ page }) => {
  await openNavigation(page);
  await expect(salesTabRow(page, "Contracts")).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Add a Page of Sales As a Tab" }), { label: "Contracts" });
  await expect(salesTabRow(page, "Contracts")).toBeVisible();
  await saveNavigation(page);

  const { other, close } = await asSalesperson(page, "/#/leads/contracts");
  await expect(salesTabs(other).getByRole("link")).toHaveText(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking", "Contracts"]);
  await expect(salesTabs(other).getByRole("link", { name: "Contracts" })).toHaveAttribute("aria-current", "page");
  await close();

  await openNavigation(page);
  await page.getByRole("button", { name: "Remove the Tab Sales › Contracts" }).click();
  await saveNavigation(page);
  await page.goto("/#/leads/contracts");
  await expect(page.getByRole("heading", { name: "Contracts", level: 1 })).toBeVisible();
  await expect(salesTabs(page).getByRole("link")).toHaveText(["Pipeline", "Leads", "Proposals", "Invoices", "Time Tracking"]);
});

test("hidden from every role with live edit's eye, Settings reads Hidden for everyone; Show there turns it back on in both", async ({ page }) => {
  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Proposals" }).click();
  const popover = page.getByRole("dialog", { name: "Who Sees Sales › Proposals" });
  for (const box of await popover.getByRole("checkbox").all()) if ((await box.isEnabled()) && (await box.isChecked())) await box.uncheck();
  await saveAndExit(page);
  // No page reload: the app moves to Developer › Navigation in place.
  await page.evaluate(() => {
    window.location.hash = "#/developer/navigation";
  });
  await expect(page.getByRole("list", { name: "Sidebar Headings" })).toBeVisible();
  await expect(salesTabRow(page, "Proposals")).toContainText("Hidden for everyone");
  await expect(page.getByRole("complementary", { name: "Sidebar Preview" })).not.toContainText("Proposals");
  await salesTabRow(page, "Proposals").getByRole("button", { name: "Show Sales › Proposals" }).click();
  await expect(salesTabRow(page, "Proposals")).not.toContainText("Hidden for everyone");
  await saveNavigation(page);

  await page.goto("/#/sales/overview");
  await startEditing(page);
  await page.getByRole("button", { name: "Who Sees Sales › Proposals" }).click();
  await expect(popover.getByRole("checkbox", { name: /^Admin/ })).toBeChecked();
  await expect(popover.getByRole("checkbox", { name: /^Salesperson/ })).toBeChecked();
  await cancelEditing(page);
});

test("a row hidden from some roles says who sees it", async ({ page }) => {
  await openNavigation(page);
  await page.getByRole("button", { name: "Visible to: Sales › Proposals" }).click();
  await page.getByRole("group", { name: "Visible to Sales › Proposals" }).getByRole("checkbox", { name: /^Salesperson/ }).uncheck();
  await expect(salesTabRow(page, "Proposals")).toContainText(/Visible to Admin/);
  await expect(salesTabRow(page, "Proposals").locator(".nav-settings-seen")).not.toContainText("Salesperson");
});

test("a change saved elsewhere while Settings has unsaved edits stops Save with Reload; nothing is overwritten", async ({ page }) => {
  await openNavigation(page);
  await page.getByRole("button", { name: "Hide Sales › Invoices" }).click();
  // Meanwhile another browser hides Proposals from Salesperson.
  const before = (await api(page, "GET", "/api/permissions/navigation")).body as { hidden: Record<string, string[]> };
  const elsewhere = { ...before.hidden, salesperson: [...before.hidden.salesperson, "sales.proposals"] };
  expect((await api(page, "PUT", "/api/permissions/navigation", { hidden: elsewhere })).status).toBe(200);

  await page.getByRole("button", { name: "Save Navigation" }).click();
  const notice = page.getByRole("alert").filter({ hasText: "changed elsewhere" });
  await expect(notice).toBeVisible();
  const after = (await api(page, "GET", "/api/permissions/navigation")).body as { hidden: Record<string, string[]> };
  expect(after.hidden.salesperson).toContain("sales.proposals");
  expect(after.hidden.admin).not.toContain("sales.invoices");

  await notice.getByRole("button", { name: "Reload" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hide Sales › Invoices" })).toBeVisible();
  await expect(salesTabRow(page, "Proposals").locator(".nav-settings-seen")).toContainText("Visible to");
  await expect(page.getByRole("button", { name: "Save Navigation" })).toBeDisabled();
});

test("a new tab named like a built-in moved under another heading is caught before Save", async ({ page }) => {
  await openNavigation(page);
  await choose(page.getByRole("combobox", { name: "Heading for Sales › Invoices" }), { label: "Events" });
  await page.getByRole("button", { name: "Add Tab Under Sales" }).click();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).fill("Invoices");
  await expect(page.getByRole("alert").filter({ hasText: "A tab called Invoices already exists under Events" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).fill("Invoice notes");
  await expect(page.getByRole("button", { name: "Add", exact: true })).toBeEnabled();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).press("Enter");
  await saveNavigation(page);
  await expect(page.getByText(/is already a tab/)).toHaveCount(0);
});

test("a Software Engineer deletes a tab of their own: gone from the sidebar, Settings and its page layout; built-ins have no Delete", async ({ page }) => {
  await openNavigation(page);
  await expect(page.getByRole("button", { name: "Delete Sales › Proposals" })).toHaveCount(0);
  await addSalesTab(page, "Vendors list");
  await saveNavigation(page);
  expect((await putLayout(page, "custom.sales.vendors-list", gridDoc([10000], [5000], []))).status).toBe(200);

  await openNavigation(page);
  await page.getByRole("button", { name: "Delete Sales › Vendors list" }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Delete the tab Vendors list?");
  await expect(confirm).toContainText("This can't be undone.");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Name of Sales › Vendors list" })).toHaveCount(0);
  await saveNavigation(page);

  await page.goto("/#/sales/overview");
  await expect(salesTabs(page).getByRole("link", { name: "Vendors list" })).toHaveCount(0);
  await openNavigation(page);
  await expect(page.getByRole("textbox", { name: "Name of Sales › Vendors list" })).toHaveCount(0);
  expect((await api(page, "GET", "/api/layout/custom.sales.vendors-list")).body).toBeNull();
});

test("renaming a tab of their own moves its address, page and who sees it; a taken name is refused", async ({ page }) => {
  await openNavigation(page);
  await addSalesTab(page, "Vendors list");
  await page.getByRole("button", { name: "Visible to: Sales › Vendors list" }).click();
  await page.getByRole("group", { name: "Visible to Sales › Vendors list" }).getByRole("checkbox", { name: /^Salesperson/ }).uncheck();
  await saveNavigation(page);
  expect((await putLayout(page, "custom.sales.vendors-list", gridDoc([10000], [5000], []))).status).toBe(200);

  await openNavigation(page);
  const name = page.getByRole("textbox", { name: "Name of Sales › Vendors list" });
  await name.fill("Proposals");
  await name.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "A tab called Proposals already exists under Sales" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Navigation" })).toBeDisabled();
  await name.fill("Suppliers");
  await name.press("Enter");
  await saveNavigation(page);

  await page.goto("/#/sales/overview");
  await salesTabs(page).getByRole("link", { name: "Suppliers" }).click();
  await expect(page).toHaveURL(/#\/sales\/p\/suppliers$/);
  await expect(page.getByRole("heading", { name: "Suppliers" })).toBeVisible();
  expect((await api(page, "GET", "/api/layout/custom.sales.suppliers")).body).not.toBeNull();
  expect((await api(page, "GET", "/api/layout/custom.sales.vendors-list")).body).toBeNull();
  // The old address no longer finds the page (no forwarding).
  await page.goto("/#/sales/p/vendors-list");
  await expect(page.getByRole("heading", { name: "Page Not Found" })).toBeVisible();

  const { other, close } = await asSalesperson(page, "/#/sales/overview");
  await expect(salesTabs(other).getByRole("link", { name: "Pipeline" })).toBeVisible();
  await expect(salesTabs(other).getByRole("link", { name: "Suppliers" })).toHaveCount(0);
  await close();
});

test("renaming a built-in tab changes only its label; its address stays", async ({ page }) => {
  await openNavigation(page);
  const name = page.getByRole("textbox", { name: "Name of Sales › Proposals" });
  await expect(name).toHaveAttribute("title", /address stays \/proposals/);
  await name.fill("Price List");
  await name.press("Enter");
  await saveNavigation(page);
  await page.goto("/#/sales/overview");
  await salesTabs(page).getByRole("link", { name: "Price List" }).click();
  await expect(page).toHaveURL(/#\/proposals$/);
});

test("Developer › Navigation's rows fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openNavigation(page);
  // The new-tab field with a clash under it, at 1280 wide.
  await page.getByRole("button", { name: "Add Tab Under Sales" }).click();
  await page.getByRole("textbox", { name: "New Tab Under Sales" }).fill("Invoices");
  await expect(page.getByRole("alert").filter({ hasText: "already exists" })).toBeVisible();
  await expectNoCrowding(page.locator(".nav-settings-new"));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  // Saved first: opening the editor draws the page again, so unsaved rows go.
  await addSalesTab(page, "Vendors list");
  await choose(page.getByRole("combobox", { name: "Add a Page of Sales As a Tab" }), { label: "Contracts" });
  await expectNoCrowding(page.locator(".nav-settings-adds", { has: page.getByRole("button", { name: "Add Tab Under Sales" }) }));
  await page.getByRole("button", { name: "Hide Sales › Proposals" }).click();
  await saveNavigation(page);
  await startEditing(page);
  // By attribute: the editor may take the page's controls out of the accessibility tree.
  const row = (label: string) => page.locator(".nav-settings-row", { has: page.locator(`input[aria-label="Name of Sales › ${label}"]`) });
  await expect(row("Vendors list").locator('button[aria-label="Delete Sales › Vendors list"]')).toBeVisible();
  await expect(row("Proposals")).toContainText("Hidden for everyone");
  for (const label of ["Vendors list", "Contracts", "Proposals"]) await expectNoCrowding(row(label));
  // A page without a tab has its own row under the heading's tabs.
  await expectNoCrowding(page.locator(".nav-settings-row", { has: page.locator('button[aria-label="Visible to: Sales › Network"]') }));
});
