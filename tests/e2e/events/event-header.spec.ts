import type { Locator } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose, optionTexts } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, eventHeader } from "../event-page";
import { seedUsers } from "../../../worker/db/seed";

// FLOW-825: the record page header rule on the event pages. Beside the title
// and the status: Edit, Documents and More, nothing else. More lists the rest
// in a stable order, Archive last in red. Invented data only.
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

test("AC1, AC5: an event shows Edit, Documents and More; More lists Operations, Photos and videos, Email, Cards, then Archive in red", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.detail.edit", "events.docs.menu", "record-header.more"]);
  await expect(header.getByRole("combobox", { name: "Event status" })).toBeVisible();
  const items = await optionTexts(more(header));
  expect(items).toHaveLength(5);
  expect(items.slice(0, 3)).toEqual(["Operations", "Photos and videos", "Email"]);
  expect(items[3]).toMatch(/^Cards · \d+ of \d+$/);
  expect(items[4]).toBe("Archive");
  // AC5: Archive is last and red.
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

test("AC4: each action that left the header does the same from More", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  // Email opens the draft card.
  await choose(more(header), { label: "Email" });
  const draft = page.getByRole("dialog", { name: "Draft an email" });
  await expect(draft).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(draft).toHaveCount(0);
  // Cards opens the Cards list beside More.
  await choose(more(header), { label: (await optionTexts(more(header))).find((text) => text.startsWith("Cards"))! });
  await expect(page.getByRole("combobox", { name: "Cards", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  // Archive asks first.
  await choose(more(header), { label: "Archive" });
  const ask = page.getByRole("alertdialog", { name: "Archive Fall gala?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Cancel" }).click();
  // Photos and videos opens the event's album; Operations its operations page.
  await choose(more(header), { label: "Photos and videos" });
  await expect(page).toHaveURL(new RegExp(`#/marketing\\?album=event%3A${fallGala().id}`));
  await page.goto(`/#/events/${fallGala().id}`);
  await choose(more(eventHeader(page)), { label: "Operations" });
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/operations$`));
});

test("AC6: in Edit, Cancel and Save changes replace Edit, and Documents and More stay", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await editEvent(page);
  expect(await actions(header)).toEqual(["events.detail.edit", "events.docs.menu", "record-header.more"]);
  await expect(header.locator('[data-header-action="events.detail.edit"]').getByRole("button")).toHaveText(["Cancel", "Save changes"]);
  await expect(header.getByRole("combobox", { name: "Documents", exact: true })).toBeVisible();
  await expect(more(header)).toBeVisible();
  await cancelEvent(page);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
});

test("AC2: an internal event shows Edit, Documents and More, and More has no Email", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [training()] });
  await page.goto(`/#/events/${training().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Server training", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.detail.edit", "events.docs.menu", "record-header.more"]);
  const items = await optionTexts(more(header));
  expect(items).not.toContain("Email");
  expect(items.slice(0, 2)).toEqual(["Operations", "Photos and videos"]);
  expect(items.at(-1)).toBe("Archive");
});

test("AC3: Event operations shows Edit, Documents and More; More › Open event opens the event", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  const header = page.locator('[data-page-header="events.operations"]');
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  expect(await actions(header)).toEqual(["events.operations.edit-lead", "events.docs.menu", "record-header.more"]);
  // Edit is the former Edit lead: it turns the lead cards into inputs.
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(header.getByRole("button", { name: "Edit lead", exact: true })).toHaveCount(0);
  expect(await optionTexts(more(header))).toEqual(["Open event"]);
  await startEditing(page);
  await expectNoCrowding(header);
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await choose(more(page.locator('[data-page-header="events.operations"]')), { label: "Open event" });
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
});

databaseTest("AC7: a role without Clients read gets no Email in More, and no Edit or Archive without Events write", async ({ page }) => {
  // The event's production lead opens the event but not its client.
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await mockBrowserAuth(page, { userId: lead.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), productionLeadId: lead.id }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  const items = await optionTexts(more(header));
  expect(items).toEqual(["Operations", "Photos and videos"]);
  await expect(header.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("at 390 wide the header's buttons wrap under the title without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const header = eventHeader(page);
  await expect(header.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  for (const control of [header.getByRole("button", { name: "Edit", exact: true }), header.getByRole("combobox", { name: "Documents", exact: true }), more(header)]) {
    await expect(control).toBeVisible();
    const box = (await control.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390);
  }
  expect(await header.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});
