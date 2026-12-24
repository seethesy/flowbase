import type { Locator } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, eventBasics, eventHeader, operationsHeader } from "../event-page";
import { seedUsers } from "../../../worker/db/seed";

// The record page header rule on the event pages. Beside the title and the
// status: Edit, Operations and More, nothing else. More lists the rest in a
// stable order, Archive last in red. Invented data only.
const actions = (header: Locator) =>
  header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
const more = (header: Locator) => header.getByRole("combobox", { name: "More", exact: true });
const training = () => ({
  ...fallGala(),
  id: "e0000000-0000-4000-8000-000000000825",
  title: "Server training",
  client: null,
  pocContactId: null,
  internal: true,
});

test("an event shows Edit, Operations and More; More lists Cards, Email, Invoice, Show on Marketing, History, then Archive in red", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.detail.edit", "events.detail.operations", "record-header.more"]);
  await expect(header.getByRole("combobox", { name: "Event Status" })).toBeVisible();
  // No Documents menu and no line of facts under the name.
  await expect(header.getByRole("combobox", { name: "Documents", exact: true })).toHaveCount(0);
  await expect(eventBasics(page)).toHaveCount(0);
  await expect(header).not.toContainText("120");
  await expect(header).not.toContainText("100 Garden Way");
  // Plain names: no count beside Cards, no date beside Invoice.
  // Cards and Invoice join once their own data has loaded.
  await expect.poll(() => optionTexts(more(header))).toEqual(["Cards", "Email", "Invoice", "Show on Marketing", "History", "Archive"]);
  // Archive is last and red.
  await more(header).click();
  const archive = page.getByRole("listbox", { name: "More" }).getByRole("option").last();
  await expect(archive).toHaveText("Archive");
  await expect(archive).toHaveClass(/fb-select-option--danger/);
  await expect(page.getByRole("listbox", { name: "More" }).getByRole("option", { name: "Email" })).not.toHaveClass(/fb-select-option--danger/);
  await page.keyboard.press("Escape");
  // 1280×800 with the editor open, the header's buttons don't crowd.
  await startEditing(page);
  await expectNoCrowding(header);
});

test("Operations opens the operations page, and each More item does what it says", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  // Email opens the draft card.
  await choose(more(header), { label: "Email" });
  const draft = page.getByRole("dialog", { name: "Draft an Email" });
  await expect(draft).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(draft).toHaveCount(0);
  // Cards opens the Cards list beside More.
  await choose(more(header), { label: "Cards" });
  await expect(page.getByRole("combobox", { name: "Cards", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Show on Marketing brings the event's Poster card and turns into Hide from Marketing.
  await expect(page.getByRole("heading", { name: "Poster", exact: true })).toHaveCount(0);
  await choose(more(header), { label: "Show on Marketing" });
  await expect(page.getByRole("heading", { name: "Poster", exact: true })).toBeVisible();
  await expect.poll(() => optionTexts(more(header))).toContain("Hide From Marketing");
  // Archive asks first.
  await choose(more(header), { label: "Archive" });
  const ask = page.getByRole("alertdialog", { name: "Archive Fall gala?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  // Operations is a link of its own.
  await header.getByRole("link", { name: "Operations", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/operations$`));
  // Invoice makes the event's invoice and opens it.
  await page.goto(`/#/events/${fallGala().id}`);
  await choose(more(eventHeader(page)), { label: "Invoice" });
  await expect(page).toHaveURL(/#\/sales\/invoices\/[0-9a-f-]+$/);
});

test("in Edit, Cancel and Save Changes take the place of every button", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await editEvent(page);
  expect(await actions(header)).toEqual(["events.detail.edit"]);
  await expect(header.locator('[data-header-action="events.detail.edit"]').getByRole("button")).toHaveText(["Cancel", "Save Changes"]);
  await cancelEvent(page);
  await expect(header.getByRole("link", { name: "Operations", exact: true })).toBeVisible();
  await expect(more(header)).toBeVisible();
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("an internal event shows Edit, Operations and More, and More has no Email or Invoice", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [training()] });
  await page.goto(`/#/events/${training().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Server training", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.detail.edit", "events.detail.operations", "record-header.more"]);
  await expect.poll(() => optionTexts(more(header))).toEqual(["Cards", "Show on Marketing", "History", "Archive"]);
});

test("an event's Operations page shows Edit and Open Event, which opens the event", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const header = operationsHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.operations.edit", "events.operations.open-event"]);
  await expect(more(header)).toHaveCount(0);
  await expect(header.getByRole("combobox", { name: "Documents", exact: true })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(header);
  // Out of the page editor, where a press on the link selects it.
  await cancelEditing(page);
  await header.getByRole("link", { name: "Open Event", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
});

databaseTest("a role without Clients read gets no Email in More, and no Edit or Archive without Events write", async ({ page }) => {
  // The event's production lead opens the event but not its client.
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await mockBrowserAuth(page, { userId: lead.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), productionLeadId: lead.id }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect.poll(() => optionTexts(more(header))).toEqual(["History"]);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("at 390 wide the header's buttons wrap under the title without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  for (const control of [header.getByRole("button", { name: "Edit", exact: true }), header.getByRole("link", { name: "Operations", exact: true }), more(header)]) {
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  expect(await header.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});
