import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";

// A linked record (event, client, venue, person) shows as a pale
// green bubble with its type's icon. A bubble opens its own record; a click
// elsewhere on a table row still opens the row's record. The browser runs in
// Los Angeles, like the calendar spec, to show New York dates.
test.use({ timezoneId: "America/Los_Angeles" });

const event = fallGala();
const client = juniper();
const bubble = (scope: Locator | Page, kind: string) =>
  scope.locator(`.record-bubble[data-record-kind="${kind}"]`);

test("the events table shows the event and client as bubbles; a bubble opens its record, the rest of the row opens the event", async ({ page }) => {
  await seedRecords({ clients: [client], events: [event] });
  await page.goto(`/#/events/overview?date=${event.date}`);
  const row = page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ });
  await expect(row).toBeVisible();
  await expect(bubble(row, "event")).toContainText("Fall gala");
  await expect(bubble(row, "event").locator(".record-bubble__icon")).toBeVisible();
  const clientBubble = bubble(row, "client");
  await expect(clientBubble).toHaveText(client.name);
  await expect(clientBubble).toHaveAttribute("href", new RegExp(`/clients/${client.id}$`));
  // The bubble's look: pale green, fully rounded.
  const look = await clientBubble.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, radius: parseFloat(style.borderTopLeftRadius) };
  });
  expect(look.background).toBe("rgb(238, 246, 240)");
  expect(look.radius).toBeGreaterThan(8);
  // A bubble opens its own record.
  await clientBubble.click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${client.id}`));
  await page.goBack();
  // A click elsewhere on the row opens the event.
  await page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ }).getByRole("cell", { name: "Gala", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}`));
});

test("the event page shows its client as a bubble, reachable from the keyboard", async ({ page }) => {
  await seedRecords({ clients: [client], events: [event] });
  await page.goto(`/#/events/${event.id}`);
  const clientBubble = bubble(page, "client").first();
  await expect(clientBubble).toHaveText(client.name);
  await clientBubble.focus();
  await expect(clientBubble).toBeFocused();
  const outline = await clientBubble.evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).not.toBe("none");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/clients/${client.id}`));
});

test("the staff directory shows each name as a person bubble that opens the profile", async ({ page }) => {
  const person = seedUsers.find((user) => user.role === "staff")!;
  await page.goto("/#/staff");
  const row = page.getByRole("row", { name: new RegExp(person.name.replace(/[()]/g, "\\$&")) });
  const personBubble = bubble(row, "person");
  await expect(personBubble).toHaveText(person.name);
  await personBubble.click();
  await expect(page).toHaveURL(new RegExp(`#/staff/${person.id}`));
});

test("a long name wraps inside a narrow bubble instead of spilling over", async ({ page }) => {
  await seedRecords({ clients: [{ ...client, name: "Juniper & Co. Garden Restoration Society of the Northern Valley" }], events: [event] });
  await page.goto(`/#/events/overview?date=${event.date}`);
  const clientBubble = bubble(page.locator(".calendar-events-table"), "client").first();
  await expect(clientBubble).toContainText("Northern Valley");
  const box = await clientBubble.evaluate((element) => {
    const holder = document.createElement("div");
    holder.style.width = "200px";
    element.parentElement!.append(holder);
    holder.append(element);
    const rect = element.getBoundingClientRect();
    return { width: rect.width, height: rect.height,
      lineHeight: parseFloat(getComputedStyle(element).lineHeight) || 16, hidden: element.scrollWidth - element.clientWidth };
  });
  expect(box.width).toBeLessThanOrEqual(200);
  expect(box.height).toBeGreaterThan(box.lineHeight * 1.5);
  expect(box.hidden).toBeLessThanOrEqual(1);
});

test("1280×800 with the editor open: the event page's Client and Venue bubbles aren't crowded", async ({ page }) => {
  await seedRecords({ clients: [client], events: [event] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${event.id}`);
  const clientBubble = bubble(page, "client").first();
  await expect(clientBubble).toBeVisible();
  await startEditing(page);
  await expect(clientBubble).toBeVisible();
  await expectNoCrowding(clientBubble.locator("xpath=.."));
});

test("1280×800 with the editor open: the events table's Client bubble isn't crowded", async ({ page }) => {
  await seedRecords({ clients: [client], events: [event] });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/overview?date=${event.date}`);
  await expect(bubble(page.locator(".calendar-events-table"), "client").first()).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(page.locator(".calendar-events-table").getByRole("row", { name: /Fall gala/ }).getByRole("cell").filter({ has: bubble(page, "client") }));
});
