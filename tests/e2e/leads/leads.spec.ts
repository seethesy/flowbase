import { choose, optionTexts } from "../dropdown";
import { test, expect, signedInUser } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { chairs, juniper, lead } from "../fixtures";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { eq } from "drizzle-orm";
import { leads, listValues } from "../../../worker/db/schema";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

const maya = () => lead({ name: "Maya Ortiz", source: "Bark" });
const noah = () => lead({ name: "Noah Kim", source: "Thumbtack", channel: "collector", eventDate: null, needsReview: true });
const priya = () => lead({ name: "Priya Shah", source: "Referral", channel: "manual", status: "pitching", assignedSalespersonId: "a0000000-0000-4000-8000-000000000003" });
const leadRow = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
// Ctrl/Cmd+click on a row (outside Status and links) selects it.
// The cells: the warning triangle, Status, then Created.
const ctrlSelect = (page: import("@playwright/test").Page, name: string) =>
  leadRow(page, name).getByRole("cell").nth(2).click({ modifiers: ["ControlOrMeta"] });

test("Leads and Pipeline use the shared pager and carry over the old page size", async ({ page }) => {
  await seedLeads([
    ...Array.from({ length: 30 }, (_, index) => lead({ name: `Inquiry ${index + 1}` })),
    ...Array.from({ length: 30 }, (_, index) => lead({ name: `Sales lead ${index + 1}`, status: "negotiation" })),
  ]);
  await page.addInitScript((userId) => {
    localStorage.setItem(`flowbase.leads.page-size.${userId}`, "50");
  }, signedInUser.id);
  for (const route of ["/#/leads", "/#/sales/pipeline"]) {
    await page.goto(route);
    const pager = page.locator(".pagination");
    await expect(pager).toContainText("1–30 of 30 items");
    await expect(page.getByRole("combobox", { name: "Rows Per Page" })).toHaveAttribute("data-value", "50");
    await choose(page.getByRole("combobox", { name: "Rows Per Page" }), "10");
    await expect(pager).toContainText("1–10 of 30 items");
    await page.getByRole("button", { name: "Next Page" }).click();
    await expect(pager).toContainText("11–20 of 30 items");
    await expect(pager).toContainText("Page 2 of 3");
    await expect(pager.getByRole("button", { name: /^\d+$/ })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Rows Per Page" })).toHaveAttribute("data-value", "10");
  }
});

test("pipeline inbox filters by source, owner and status", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
  await expect(leadRow(page, "Noah Kim")).toBeVisible();
  await choose(page.getByLabel("Sources", { exact: true }), "Thumbtack");
  await expect(leadRow(page, "Noah Kim")).toBeVisible();
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
  await choose(page.getByLabel("Sources", { exact: true }), "Select All");
  await choose(page.getByLabel("Owners", { exact: true }), "unassigned");
  await expect(leadRow(page, "Priya Shah")).toHaveCount(0);
  await choose(page.getByLabel("Owners", { exact: true }), "Select All");
  await choose(page.getByLabel("Statuses", { exact: true }), ["Pitching"]);
  await expect(leadRow(page, "Priya Shah")).toBeVisible();
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
});

test("overview filters and sorts on both headings, keeping choices in the URL", async ({ page }) => {
  await seedLeads([
    lead({ name: "Zed", source: "Bark", receivedAt: "2026-10-01T14:00:00.000Z" }),
    lead({ name: "Amy", source: "Referral", receivedAt: "2026-10-03T14:00:00.000Z" }),
    lead({ name: "Middle", source: "Phone", receivedAt: "2026-10-02T14:00:00.000Z" }),
    lead({ name: "Sales Zed", source: "Bark", status: "negotiation", receivedAt: "2026-10-01T14:00:00.000Z" }),
    lead({ name: "Sales Amy", source: "Referral", status: "negotiation", receivedAt: "2026-10-03T14:00:00.000Z" }),
  ]);
  for (const route of ["/#/leads", "/#/sales/pipeline"]) {
    await page.goto(route);
    const rows = page.locator(".lead-pipeline-table tbody tr");
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Amy" : "Amy");
    await page.locator(".lead-pipeline-table").getByRole("button", { name: "Client" }).click();
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Amy" : "Amy");
    await page.locator(".lead-pipeline-table").getByRole("button", { name: "Client" }).click();
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Zed" : "Zed");
    await choose(page.getByRole("combobox", { name: "Sources" }), "Bark");
    await choose(page.getByRole("combobox", { name: "Sources" }), "Referral");
    await expect(rows).toHaveCount(2);
    await expect(page).toHaveURL(/sources=Bark%2CReferral|sources=Referral%2CBark/);
    await page.reload();
    await expect(rows).toHaveCount(2);
    await choose(page.getByRole("combobox", { name: "Sources" }), "Select All");
    await expect(rows).toHaveCount(route.includes("sales") ? 2 : 3);
  }
});

test("column drag keeps width after reload in Leads and Inventory", async ({ page }) => {
  await seedLeads([maya()]);
  await seedInventory({ items: [chairs()] });
  for (const [route, label] of [["/#/leads", "Client"], ["/#/inventory", "Item"]]) {
    await page.goto(route);
    const handle = page.getByRole("separator", { name: `Resize ${label}` }).first();
    const header = handle.locator("xpath=ancestor::th[1]");
    const other = header.locator("xpath=following-sibling::th[1]");
    await expect(handle).toBeVisible();
    const before = await header.evaluate((element) => element.getBoundingClientRect().width);
    const otherBefore = await other.evaluate((element) => element.getBoundingClientRect().width);
    const box = await handle.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + 90, box!.y + box!.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => header.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(before + 50);
    expect(Math.abs(await other.evaluate((element) => element.getBoundingClientRect().width) - otherBefore)).toBeLessThan(2);
    await page.reload();
    await expect.poll(() => header.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(before + 50);
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll("/", "\\/")}$`));
  }
});

// The owner filter is a filter dropdown like Statuses and Sources,
// with no "Owners" label in front of it, and still filters.
test("the owner filter has the same shape as Statuses and Sources and no label text", async ({ page }) => {
  await seedLeads([maya(), priya()]);
  await page.goto("/#/leads");
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
  const filters = page.locator(".filter-bar").first();
  await expect(filters.getByText("Owners", { exact: true })).toHaveCount(0);
  const owners = page.getByRole("combobox", { name: "Owners", exact: true });
  const statuses = page.getByRole("combobox", { name: "Statuses", exact: true });
  const sources = page.getByRole("combobox", { name: "Sources", exact: true });
  await expect(owners).toHaveText("All Owners");
  for (const filter of [owners, statuses, sources]) await expect(filter).toHaveClass(/fb-select--filter/);
  const [owner, status, source] = await Promise.all([owners, statuses, sources].map((filter) => filter.boundingBox()));
  expect(owner!.height).toBe(status!.height);
  expect(owner!.height).toBe(source!.height);
  const style = (filter: typeof owners) => filter.evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.borderRadius, css.fontSize, css.borderColor, css.backgroundColor].join("|");
  });
  expect(await style(owners)).toBe(await style(statuses));
  expect(await optionTexts(owners)).toEqual(expect.arrayContaining(["Deselect All", "Unassigned"]));
  await choose(owners, "unassigned");
  await expect(leadRow(page, "Priya Shah")).toHaveCount(0);
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
});

const selectionBar = (page: import("@playwright/test").Page) => page.getByRole("toolbar", { name: "Selected Rows" });
const salespeoplePanel = async (page: import("@playwright/test").Page) => {
  await selectionBar(page).getByRole("button", { name: "Salespeople" }).click();
  return page.getByRole("dialog", { name: "Salespeople" });
};
// Owners are active sales users.
const [firstSeller, secondSeller] = seedUsers.filter((user) => user.role === "salesperson");

test("a pick in the selection's Salespeople panel is saved to every selected lead", async ({ page }) => {
  const names = ["Maya Ortiz", "Noah Kim", "Priya Shah"];
  await seedLeads([lead({ name: names[0], assignedSalespersonId: firstSeller.id }), lead({ name: names[1] }), lead({ name: names[2] })]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  for (const name of names) await ctrlSelect(page, name);
  await expect(selectionBar(page).getByRole("button", { name: /Assign/ })).toHaveCount(0);
  const panel = await salespeoplePanel(page);
  await expect(panel).toContainText("Changes save as you pick");
  await expect(panel.getByRole("button", { name: /Assign/ })).toHaveCount(0);
  const tick = (seller: { name: string }) => panel.getByRole("checkbox", { name: seller.name });
  // On one of the three: partly ticked.
  await expect(tick(firstSeller)).toHaveJSProperty("indeterminate", true);
  await expect(tick(secondSeller)).not.toBeChecked();
  await expect(tick(secondSeller)).toHaveJSProperty("indeterminate", false);
  // A long list scrolls inside the panel.
  await expectNoCrowding(panel.locator(".search-input"));
  await expectNoCrowding(panel.getByRole("list"));

  await tick(secondSeller).click();
  await expect(panel).toContainText("Saved to 3 leads");
  await expect(tick(secondSeller)).toBeChecked();
  for (const name of names) await expect(leadRow(page, name)).toContainText(secondSeller.name);
  await expect(leadRow(page, names[0])).toContainText(firstSeller.name);
  await expect(selectionBar(page)).toContainText("3 Selected");

  // Taken off all three; who was on the first lead before stays.
  await tick(secondSeller).click();
  for (const name of names) await expect(leadRow(page, name)).not.toContainText(secondSeller.name);
  await expect(tick(secondSeller)).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(selectionBar(page)).toContainText("3 Selected");
  await page.reload();
  await expect(leadRow(page, names[0])).toContainText(firstSeller.name);
  for (const name of names) await expect(leadRow(page, name)).not.toContainText(secondSeller.name);
});

test("leads picked from the Unassigned filter stay listed until the Salespeople panel closes", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  await choose(page.getByLabel("Owners", { exact: true }), "unassigned");
  await ctrlSelect(page, "Maya Ortiz");
  await ctrlSelect(page, "Noah Kim");
  await expect(page).toHaveURL(/#\/leads\?owners=unassigned$/);
  await expect(selectionBar(page)).toContainText("2 Selected");
  const panel = await salespeoplePanel(page);
  for (const seller of [firstSeller, secondSeller]) {
    await panel.getByRole("checkbox", { name: seller.name }).click();
    await expect(panel).toContainText("Saved to 2 leads");
    await expect(leadRow(page, "Noah Kim")).toContainText(seller.name);
  }
  await page.keyboard.press("Escape");
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
  await expect(leadRow(page, "Noah Kim")).toHaveCount(0);
});

test("a refused salesperson change puts the tick back and says it was not saved", async ({ page }) => {
  await seedLeads([lead({ name: "Maya Ortiz", status: "negotiation" }), lead({ name: "Lou Lost", status: "lost", lostReason: "Booked elsewhere" })]);
  await page.goto("/#/sales/pipeline?status=negotiation%2Clost");
  for (const name of ["Maya Ortiz", "Lou Lost"])
    await leadRow(page, name).getByRole("cell").nth(3).click({ modifiers: ["ControlOrMeta"] });
  const panel = await salespeoplePanel(page);
  const tick = panel.getByRole("checkbox", { name: secondSeller.name });
  await tick.click();
  await expect(panel.getByRole("alert")).toContainText("The change was not saved. A lost lead can't be assigned.");
  await expect(tick).not.toBeChecked();
  await expect(leadRow(page, "Maya Ortiz")).not.toContainText(secondSeller.name);
});

test("a row click opens the lead, only Status edits in the table, and selecting doesn't navigate", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  const table = page.locator("table.lead-pipeline-table");
  // No Open column.
  await expect(table.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: "BEO" })).toBeVisible();
  // Status is the only control in a row besides links.
  await expect(leadRow(page, "Maya Ortiz").getByRole("textbox")).toHaveCount(0);
  await expect(leadRow(page, "Maya Ortiz").getByRole("combobox")).toHaveCount(1);
  // The BEO cell shows — when there's none.
  await expect(leadRow(page, "Maya Ortiz").getByRole("cell").last()).toHaveText("—");

  // Drag and Shift select instead of opening.
  const cell = (name: string) => leadRow(page, name).getByRole("cell").nth(2);
  await cell("Maya Ortiz").hover();
  await page.mouse.down();
  await cell("Noah Kim").hover();
  await page.mouse.up();
  await expect(selectionBar(page)).toContainText("2 Selected");
  await expect(page).toHaveURL(/#\/leads$/);
  await cell("Priya Shah").click({ modifiers: ["Shift"] });
  await expect(page).toHaveURL(/#\/leads$/);
  await selectionBar(page).getByRole("button", { name: "Clear Selection" }).click();

  // Opening the Status dropdown doesn't open the lead.
  await leadRow(page, "Maya Ortiz").getByRole("combobox").click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/leads$/);

  // A plain click anywhere else on the row opens the lead's page.
  await cell("Maya Ortiz").click();
  await expect(page).toHaveURL(/#\/leads\/[0-9a-f-]+$/);
});

// The Client column shows the lead's client as a bubble, else
// the contact, else nothing; Lead shows "Inquiry" or the event type instead of
// repeating the person's name. Warnings are a yellow row and a triangle at the
// far left, never words. Checked at 1280 with the editor open.
test("the lead tables show the lead's client, a warning triangle instead of badges, and Inquiry for no event name", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await seedLeads([
    lead({ name: "", email: "", phone: "", status: "negotiation", convertedClientId: juniper().id, eventName: "Juniper gala", needsReview: true }),
    lead({ name: "Tara Thumb", source: "Thumbtack", eventType: "" }),
    lead({ name: "", source: "Thumbtack", eventType: "Birthday" }),
  ]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/pipeline");
  const booked = page.getByRole("row").filter({ hasText: "Juniper gala" });
  await expect(booked.getByRole("link", { name: "Juniper & Co." })).toBeVisible();
  await expect(booked).not.toContainText("Unnamed lead");
  await expect(booked).not.toContainText("Needs Review");
  // No email or phone: Needs review, as a triangle on a yellow row.
  await expect(booked).toHaveClass(/lead-needs-review/);
  const triangle = booked.getByRole("img", { name: "Needs Review" });
  await expect(triangle).toBeVisible();
  await triangle.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("No Email or Phone");
  await expect(tip).toContainText("Open the record to dismiss.");
  await page.mouse.move(0, 0);
  // Keyboard focus shows it too.
  await triangle.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await triangle.blur();
  await startEditing(page);
  await expectNoCrowding(booked.getByRole("cell").first());
  await expectNoCrowding(booked.getByRole("cell").nth(1));
  await cancelEditing(page);

  await page.goto("/#/leads");
  const named = leadRow(page, "Tara Thumb");
  await expect(named.getByRole("img", { name: /review|duplicate/ })).toHaveCount(0);
  await expect(named).not.toHaveClass(/lead-needs-review/);
  await expect(named.getByRole("cell", { name: "Inquiry", exact: true })).toBeVisible();
  const nameless = page.getByRole("row").filter({ hasText: "Birthday" });
  await expect(nameless).not.toContainText("Unnamed lead");
  await expect(nameless.getByRole("cell", { name: "Birthday", exact: true })).toBeVisible();
});

// New lead is an add form: Source (starting as Phone) and Name in the
// Required box; the optional fields under Contact and Event, then Salespeople
// and Notes; the message under Name after the first press.
test("New lead asks for Source and Name, groups the rest under Contact and Event, and shows a missing name under it", async ({ page }) => {
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New Lead" });
  // No line under the title.
  await expect(form).not.toHaveAttribute("aria-describedby");
  await expect(form.getByText(/didn't arrive on its own/)).toHaveCount(0);
  await expect(form.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Lead"]);
  await expect(form.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Source\s*Required$/, /^Name\s*Required$/]);
  await expect(form.locator(".add-field__label").filter({ hasText: "*" })).toHaveCount(0);
  await expect(form.getByRole("combobox", { name: "Source", exact: true })).toHaveText(/Phone/);
  await expect(form.getByRole("region", { name: "Contact", exact: true }).locator(".add-field__label > :first-child")).toHaveText(["Phone", "Email"]);
  await expect(form.getByRole("region", { name: "Event", exact: true }).locator(".add-field__label > :first-child"))
    .toHaveText(["Event Date", "Guests", "Event Type", "Location", "Budget"]);
  await expect(form.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child"))
    .toHaveText(["Phone", "Email", "Event Date", "Guests", "Event Type", "Location", "Budget", "Salespeople", "Notes"]);

  await expect(form.locator(".add-field__error")).toHaveCount(0);
  await form.getByRole("button", { name: "Create Lead" }).click();
  await expect(form.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Enter the lead's name."]);
  await expect(form.getByRole("alert")).toHaveCount(1);
  await expect(form.getByRole("alert")).toHaveText(/^1 required field is empty\./);
  await expect(form.getByText("Fill in 1 required field")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
});

// Event type is picked from Company settings › Setup › Lists › Event types, never typed,
// and leaves out Internal (a lead is always a client event). The type is
// saved on the lead.
test("New lead's Event type offers the Event types list without Internal, and the lead keeps the chosen type", async ({ page }) => {
  // The list already holds the built-in Internal, last.
  await browserDb((db) => db.insert(listValues).values([
    { listKey: "event_type", label: "Barn dance", sortOrder: 10 },
  ]));
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New Lead" });
  const type = form.getByRole("combobox", { name: "Event Type", exact: true });
  expect(await optionTexts(type)).toEqual(["Not set", "Corporate", "Wedding", "Private", "Barn dance"]);
  await expect(form.getByRole("textbox", { name: "Event Type" })).toHaveCount(0);
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic Hollis");
  await choose(type, { label: "Barn dance" });
  await expect(type).toHaveText(/Barn dance/);
  await expect(form.getByText("Required fields filled")).toBeVisible();
  await form.getByRole("button", { name: "Create Lead" }).click();
  await expect(form).toHaveCount(0);

  const [row] = await browserDb((db) => db.select().from(leads).where(eq(leads.name, "Synthetic Hollis")));
  expect(row.eventType).toBe("Barn dance");
  expect(row.status).toBe("inquiry");
  expect(row.eventId).toBeNull();
  // With no event name the Lead column shows the chosen type.
  await expect(leadRow(page, "Synthetic Hollis").getByRole("cell", { name: "Barn dance", exact: true })).toBeVisible();
});

// At 1280×800: with the page editor open the New lead button doesn't
// crowd (the form is modal, so the editor can't stay open behind it); open,
// its Required box, Event part, labels and footer don't crowd.
test("New lead doesn't crowd at 1280×800, its button with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const opener = page.getByRole("button", { name: "New Lead", exact: true }).first();
  await startEditing(page);
  await expectNoCrowding(opener.locator(".."));
  await cancelEditing(page);
  await opener.click();
  const form = page.getByRole("dialog", { name: "New Lead" });
  await expectNoCrowding(form.getByRole("region", { name: "Required" }));
  await expectNoCrowding(form.getByRole("region", { name: "Contact", exact: true }));
  await expectNoCrowding(form.getByRole("region", { name: "Event", exact: true }));
  for (const label of await form.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(form.locator(".form-actions"));
  await expect(form.getByRole("button", { name: "Create Lead" })).toBeInViewport();
});
