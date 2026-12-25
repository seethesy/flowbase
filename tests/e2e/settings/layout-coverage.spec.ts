import { readFile } from "node:fs/promises";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { pageLoaded } from "../loading";
import { fallGala, juniper, lead } from "../fixtures";
import { seedLeads, seedRecords } from "../database";
import { addColumn, dragPoint, viewBlock } from "./page-grid-helpers";
import { cancelRecord, editRecord } from "../record-page";
import { editPage, editorBar, saveAndExit, tool, tableSettings, blockTab, addCard, addTile, cardContent, inspector, inspectorTab, select, setCardHeading, styleSection } from "../live-edit";

// A record page's field card lists and adds its fields in its
// block's Content tab.
async function fieldCardContent(page: Page, pageKey: string, blockId: string, name: string) {
  await select(page, page.locator(`[data-grid-key="page:${pageKey}"][data-block-id="${blockId}"]`), name);
  return inspectorTab(page, "Content");
}

// The layout features left without Playwright coverage, on the
// real Worker and database: drag and resize, colors, restricted roles, the event
// and record pages, and custom cards.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;

const csvHeader = async (download: import("@playwright/test").Download) =>
  (await readFile((await download.path())!, "utf8")).split(/\r?\n/)[0];
const edit = (page: Page) => editPage(page).click();
const save = async (page: Page) => {
  await saveAndExit(page);
};
async function asUser(browser: import("@playwright/test").Browser, userId: string) {
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId });
  return { page: other, close: () => context.close() };
}

test("an Admin moves and resizes a built-in card, saves, and another user sees it", async ({ page, browser }) => {
  await page.goto("/#/sales/network?view=venues");
  await edit(page);
  // Page grid: a second column in List's row halves it;
  // List then moves into the new column by dragging it.
  const frame = page.locator('[data-grid-key="page:venues.list"][data-block-id="list"]');
  await expect(frame).toBeVisible();
  const before = (await frame.boundingBox())!;
  const rowNumber = /, row (\d+)/.exec((await frame.getAttribute("aria-label")) ?? "")?.[1] ?? "1";
  await addColumn(page, rowNumber);
  const resized = (await frame.boundingBox())!;
  expect(resized.width).toBeLessThan(before.width * 0.75);
  // From the frame's own edge, clear of the card's controls, to the empty cell.
  await frame.scrollIntoViewIfNeeded();
  const at = (await frame.boundingBox())!;
  const from = await dragPoint(frame);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 4 + at.width / 2, at.y + at.height / 2, { steps: 5 });
  await page.mouse.move(at.x + at.width * 1.5, at.y + at.height / 2, { steps: 5 });
  await page.mouse.up();
  const moved = (await frame.boundingBox())!;
  expect(moved.x).toBeGreaterThan(resized.x + 20);
  await save(page);

  const saved = page.locator('[data-block-id="list"]');
  await expect(saved).toHaveAttribute("style", /grid-column: 2 \/ span 1;/);
  const other = await asUser(browser, salesperson.id);
  await other.page.goto("/#/sales/network?view=venues");
  await expect(other.page.locator('[data-block-id="list"]')).toHaveAttribute("style", /grid-column: 2 \/ span 1;/);
  await other.close();
});

test("an Admin colors a custom card and a field box, everyone sees them, Default restores the look", async ({ page, browser }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  const url = `/#/staff/${member.id}`;
  await page.goto(url);
  await edit(page);

  // A single field box.
  const boxStyle = await blockTab(page, "Address", "Style");
  await boxStyle.getByRole("button", { name: "Pick Background Color", exact: true }).click();
  await boxStyle.getByRole("button", { name: "Background Color: Soft Green" }).dispatchEvent("click");
  await styleSection(boxStyle, "Text");
  await boxStyle.getByRole("button", { name: "Pick Text Color", exact: true }).click();
  await boxStyle.getByRole("button", { name: "Text Color: Brand Green" }).dispatchEvent("click");

  // A custom card, with its own background.
  // A Fields organizer (no more "Display as").
  const builder = await addCard(page, "Fields");
  await setCardHeading(builder, "Client snapshot");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "record");
  // One Fields picker for Table and Boxes.
  await builder.getByRole("checkbox", { name: "Show Name", exact: true }).check();
  const cardStyle = await blockTab(page, "Client snapshot", "Style");
  await cardStyle.getByRole("button", { name: "Pick Background Color", exact: true }).click();
  await cardStyle.getByRole("button", { name: "Background Color: Soft Green" }).click();
  await save(page);

  const colored = (p: Page) => p.locator('[data-field-card="staff-facts"] .layout-styled-bg');
  await expect(colored(page)).toHaveCount(1);
  const other = await asUser(browser, salesperson.id);
  await other.page.goto(url);
  await expect(other.page.getByRole("heading", { name: "Client snapshot" })).toBeVisible();
  await expect(colored(other.page)).toHaveCount(1);
  await other.close();

  // Default on the box restores its look.
  await edit(page);
  const again = await blockTab(page, "Address", "Style");
  await again.getByRole("button", { name: "Pick Background Color", exact: true }).click();
  await again.getByRole("group", { name: "Background Color Picker", exact: true }).getByRole("button", { name: "Default" }).dispatchEvent("click");
  await styleSection(again, "Text");
  await again.getByRole("button", { name: "Pick Text Color", exact: true }).click();
  await again.getByRole("group", { name: "Text Color Picker", exact: true }).getByRole("button", { name: "Default" }).dispatchEvent("click");
  await save(page);
  await expect(colored(page)).toHaveCount(0);
});

test("a role that can't read a column never gets it, and Export CSV matches the visible columns", async ({ page, browser }) => {
  await page.goto("/#/staff");
  await edit(page);
  const picker = await tableSettings(page);
  // Notes is readable by full-time staff and above only.
  await picker.getByRole("checkbox", { name: "Show Notes" }).click();
  await save(page);
  await expect(page.getByRole("columnheader", { name: "Notes" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const header = await csvHeader(await download);
  expect(header).toContain("Notes");

  const other = await asUser(browser, partTime.id);
  await other.page.goto("/#/staff");
  await expect(other.page.getByRole("columnheader", { name: "Name" })).toBeVisible();
  await expect(other.page.getByRole("columnheader", { name: "Notes" })).toHaveCount(0);
  const otherDownload = other.page.waitForEvent("download");
  await other.page.getByRole("button", { name: "Export CSV" }).click();
  const otherHeader = await csvHeader(await otherDownload);
  expect(otherHeader).not.toContain("Notes");
  await other.close();
});

test("client page: hide a field with Edit mode matching, required fields can go too, text persists and deletes", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto(`/#/clients/${juniper().id}`);
  const facts = page.locator('[data-block-id="client-facts"]').first();
  await editRecord(page, "clients.detail");
  await expect(facts.getByRole("combobox", { name: /Salespeople/ }).first()).toBeVisible();
  await cancelRecord(page, "clients.detail");

  await edit(page);
  // The selected box's mini toolbar holds its Delete.
  await expect(await tool(page, "Name", "Hide Name")).toHaveCount(1);
  await expect(page.getByRole("toolbar", { name: "Name Tools" }).getByRole("button", { name: "Delete Name", exact: true })).toHaveCount(1);
  await (await tool(page, "Salespeople", "Hide Salespeople")).click();
  // A heading inside the card, and a note on the page.
  // From the card's Content tab, into its first empty cell at once.
  await (await fieldCardContent(page, "clients.detail", "client-facts", "Client Facts")).getByRole("button", { name: "+ Add Text" }).click();
  await inspector(page).getByRole("menu", { name: "Text to Add" }).getByRole("menuitem", { name: "Heading", exact: true }).click();
  // A canvas text opens for typing on a double click.
  await page.getByRole("textbox", { name: "Heading Text" }).first().dblclick();
  await page.getByRole("textbox", { name: "Heading Text" }).first().fill("Billing facts");
  await addTile(page, "Note");
  // The new Note organizer's title, in its Content tab.
  await setCardHeading(inspector(page).getByRole("group", { name: "Card Content" }), "Load-in notes");
  // A canvas text opens for typing on a double click.
  await page.getByRole("textbox", { name: "Note Text" }).last().dblclick();
  await page.getByRole("textbox", { name: "Note Text" }).last().fill("Confirm the load-in window");
  await save(page);
  await expect(page.getByRole("heading", { name: "Billing facts" })).toBeVisible();
  await expect(page.getByText("Confirm the load-in window")).toBeVisible();

  // Persist across a reload.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Billing facts" })).toBeVisible();
  await expect(page.getByText("Confirm the load-in window")).toBeVisible();

  // Edit mode matches: no Salespeople input, Type stays (in place).
  await editRecord(page, "clients.detail");
  await expect(facts.getByRole("combobox", { name: /Salespeople/ })).toHaveCount(0);
  await expect(facts.getByRole("combobox", { name: "Type", exact: true })).toBeVisible();
  await cancelRecord(page, "clients.detail");

  // Delete both texts.
  await edit(page);
  // The Note is an organizer, by its title.
  await (await tool(page, "Load-in notes", "Delete Load-in notes")).click();
  await page.getByRole("dialog", { name: "Delete Load-in notes?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await (await tool(page, "Heading", "Delete Heading")).click();
  await page.getByRole("dialog", { name: "Delete Heading?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await save(page);
  await expect(page.getByRole("heading", { name: "Billing facts" })).toHaveCount(0);
  await expect(page.getByText("Confirm the load-in window")).toHaveCount(0);
});

test("a restricted role never sees a field box it can't read", async ({ page, browser }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await page.goto(`/#/staff/${member.id}`);
  await edit(page);
  // From the card's Content tab, into its first empty cell (or a
  // new row at the bottom) at once.
  await (await fieldCardContent(page, "staff.detail", "staff-facts", "Contact")).getByRole("button", { name: "+ Add a Field" }).click();
  await inspector(page).getByRole("menu", { name: "Fields to Add" }).getByRole("menuitem", { name: "Notes", exact: true }).click();
  await save(page);
  await expect(page.locator('[data-field-card="staff-facts"]').getByText("Notes", { exact: true })).toBeVisible();

  const other = await asUser(browser, partTime.id);
  await other.page.goto(`/#/staff/${member.id}`);
  await expect(other.page.locator('[data-field-card="staff-facts"]')).toBeVisible();
  await expect(other.page.locator('[data-field-card="staff-facts"]').getByText("Notes", { exact: true })).toHaveCount(0);
  await other.close();
});

test("Dashboard: an Unassigned leads card works for an Admin and a Salesperson", async ({ page, browser }) => {
  await seedLeads([
    lead({ name: "Nobody Owns Me", assignedSalespersonId: null }),
    lead({ name: "Owned By Sam", assignedSalespersonId: salesperson.id }),
  ]);
  await page.goto("/#/");
  await edit(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Unassigned leads");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("button", { name: "Add Filter" }).click();
  // The Salespeople list is empty when nobody owns the lead.
  await choose(builder.getByRole("combobox", { name: "Filter Field" }), { label: "Salespeople" });
  await choose(builder.getByRole("combobox", { name: "Filter Operator" }), { label: "is empty" });
  await builder.getByRole("checkbox", { name: "Show Client", exact: true }).check();
  await save(page);
  const card = page.locator("[data-card-id]").filter({ has: page.getByRole("heading", { name: "Unassigned leads" }) });
  await expect(card.getByText("Nobody Owns Me")).toBeVisible();
  await expect(card.getByText("Owned By Sam")).toHaveCount(0);

  const other = await asUser(browser, salesperson.id);
  await other.page.goto("/#/");
  const theirs = other.page.locator("[data-card-id]").filter({ has: other.page.getByRole("heading", { name: "Unassigned leads" }) });
  await expect(theirs).toBeVisible();
  await expect(theirs.getByText("Owned By Sam")).toHaveCount(0);
  await other.close();
});

test("a This record 2 × 2 Boxes card and an event's Tasks related list: add, edit, Cancel, delete", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await edit(page);
  let builder = await addCard(page, "Fields");
  await setCardHeading(builder, "This client");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "record");
  for (const field of ["Name", "Type", "Notes", "Created"])
    await builder.getByRole("checkbox", { name: `Show ${field}`, exact: true }).check();
  await save(page);
  const card = page.locator("[data-card-id]").filter({ has: page.getByRole("heading", { name: "This client" }) });
  await expect(card.getByText(juniper().name)).toBeVisible();

  // An edit applies at once; Undo takes it back.
  await edit(page);
  builder = await cardContent(page, "This client");
  await setCardHeading(builder, "Renamed card");
  await expect(page.getByRole("group", { name: "Page Grid" }).getByRole("heading", { name: "Renamed card" })).toBeVisible();
  await editorBar(page).getByRole("button", { name: "Undo", exact: true }).click();
  await expect(builder.getByLabel("Title", { exact: true })).toHaveValue("This client");
  await setCardHeading(builder, "Our client");
  await save(page);
  await expect(page.getByRole("heading", { name: "Our client" })).toBeVisible();

  // Delete it.
  await edit(page);
  await (await tool(page, "Our client", "Delete Our client")).click();
  await page.getByRole("dialog", { name: "Delete Our client?", exact: true }).getByRole("button", { name: "Confirm", exact: true }).click();
  await save(page);
  await expect(page.getByRole("heading", { name: "Our client" })).toHaveCount(0);

  // An event's related Tasks list. The client's page stays until the event's is
  // there, and the event's replaces its loading one and the editor's message
  // with it, so the editor opens only once the event is drawn.
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { level: 1, name: fallGala().title })).toBeVisible();
  await expect(viewBlock(page, "events.detail", "at-a-glance")).toBeVisible();
  await pageLoaded(page);
  await edit(page);
  builder = await addCard(page);
  await setCardHeading(builder, "Event Tasks");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "related:tasks");
  await builder.getByRole("checkbox", { name: /^Show / }).first().check();
  await save(page);
  await expect(page.getByRole("heading", { name: "Event Tasks" })).toBeVisible();
});
