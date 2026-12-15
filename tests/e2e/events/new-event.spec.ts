import { setTime } from "../time-input";
import { eq } from "drizzle-orm";
import { utcToBusinessTime } from "../../../shared/time";
import { expectNoCrowding } from "../no-crowding";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { events } from "../../../worker/db/schema";

// New event on Events › Overview, hidden from roles that can't create
// events. A lead and its event are one record, so there is no
// lead to pick.

// A Required box (Title, Date, Start time) and an Optional group
// (Client, End time, Venue, Address); a new event starts Closed.
test("New event creates a Closed event from the required fields, picking the client by a contact's name", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();

  const form = page.getByRole("dialog", { name: "New event" });
  // No line under the title.
  await expect(form.getByText("Fill in the required fields. The rest is optional and can wait.")).toHaveCount(0);
  await expect(form).not.toHaveAttribute("aria-describedby");
  // Opening it shows no error, and Cancel then Create event sit in the footer.
  await expect(form.getByText(/Fill in \d+ required field/)).toHaveCount(0);
  await expect(form.getByRole("alert")).toHaveCount(0);
  await expect(form.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create event"]);
  // Exactly these fields.
  await expect(form.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Title\s*Required$/, /^Date\s*Required$/, /^Start time\s*Required$/]);
  await expect(form.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child")).toHaveText(["Client", "Salespeople", "End time", "Venue", "Address"]);
  await expect(form.getByText("Point of contact", { exact: true })).toHaveCount(0);
  await expect(form.getByRole("combobox", { name: "Status" })).toHaveCount(0);

  await form.getByRole("textbox", { name: "Title" }).fill("Walk-in luncheon");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  // 7, Tab, 30, Tab, P.
  await form.getByRole("combobox", { name: "Start time hour" }).click();
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  await page.keyboard.type("30");
  await page.keyboard.press("Tab");
  await page.keyboard.press("p");
  await expect(form.getByText("Required fields filled")).toBeVisible();
  // Typing a contact's name finds their client.
  await form.getByRole("combobox", { name: "Client" }).click();
  await page.locator(".fb-select-search").last().fill("Olivia");
  await page.getByRole("listbox").last().getByRole("option", { name: juniper().name, exact: true }).click();
  // The chosen client shows as its bubble with ×.
  await expect(form.locator(".picked-bubble .record-bubble")).toHaveText(juniper().name);
  await expect(form.getByRole("combobox", { name: "Client" })).toHaveCount(0);
  await form.getByRole("button", { name: "Create event" }).click();

  await expect(page.getByRole("heading", { name: "Walk-in luncheon", level: 1 })).toBeVisible();
  const [row] = await browserDb((db) => db.select().from(events).where(eq(events.title, "Walk-in luncheon")));
  expect(row.leadId).toBeNull();
  expect(row.status).toBe("closed");
  expect(row.clientId).toBe(juniper().id);
  expect(utcToBusinessTime(row.startsAt).time).toBe("19:30");
});

test("Create event with Title and Date empty marks both, shows the banner and focuses Title", async ({ page }) => {
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await setTime(form, "Start time", "18:00");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(form.getByText("Give the event a title.")).toBeVisible();
  await expect(form.getByText("Pick a date.")).toBeVisible();
  await expect(form.getByRole("alert").filter({ hasText: "2 required fields are empty." })).toBeVisible();
  await expect(form.getByText("Fill in 2 required fields")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Title" })).toBeFocused();
  expect(await browserDb((db) => db.select().from(events))).toHaveLength(0);
});

test("Create event with every required field empty marks Title, Date and Start time, and nothing was red before", async ({ page }) => {
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await expect(form.locator(".add-field.is-invalid")).toHaveCount(0);
  await expect(form.locator(".add-field__error")).toHaveCount(0);
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(form.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Give the event a title.", "Pick a date.", "Pick a start time."]);
  await expect(form.getByRole("alert").filter({ hasText: "3 required fields are empty." })).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Title" })).toBeFocused();
});

// Salespeople and Address keep their hints behind ⓘ; a chosen client
// and venue show as bubbles, and × clears them.
test("New event's hints sit behind ⓘ and a chosen client clears with ×", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await expect(form.getByText("Leave empty to use the venue's address.")).toBeHidden();
  await expect(form.getByText("Leave empty to use the client's salesperson.", { exact: false })).toBeHidden();
  await form.getByRole("button", { name: "About Address" }).hover();
  await expect(form.getByText("Leave empty to use the venue's address.")).toBeVisible();
  await expect(form.getByRole("button", { name: "About Address" })).toHaveAccessibleDescription("Leave empty to use the venue's address.");
  await form.getByRole("button", { name: "About Salespeople" }).hover();
  await expect(form.getByText("Leave empty to use the client's salesperson.", { exact: false })).toBeVisible();

  await form.getByRole("combobox", { name: "Client" }).click();
  await page.getByRole("listbox").last().getByRole("option", { name: juniper().name, exact: true }).click();
  await expect(form.locator(".picked-bubble")).toContainText(juniper().name);
  await form.getByRole("button", { name: `Remove ${juniper().name}` }).click();
  await expect(form.locator(".picked-bubble")).toHaveCount(0);
  await expect(form.getByRole("combobox", { name: "Client" })).toBeVisible();
});

test("a start time with only the hour blocks Create event and focuses the minute box", async ({ page }) => {
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await form.getByRole("textbox", { name: "Title" }).fill("Hour only");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-02");
  await form.getByRole("combobox", { name: "Start time hour" }).fill("7");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(form.getByRole("combobox", { name: "Start time minute" })).toBeFocused();
  await expect(form.getByText("Pick the hour, minute and AM or PM")).toBeVisible();
  expect(await browserDb((db) => db.select().from(events))).toHaveLength(0);
});

// The form at 1280×800: the required box, the time controls and
// the footer don't crowd. (It is a modal drawer, so the page editor can't be
// open behind it.)
test("the New event form doesn't crowd at 1280×800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await expect(form.getByRole("region", { name: "Required" })).toBeVisible();
  for (const label of await form.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(form.getByRole("group", { name: "Start time", exact: true }));
  await expectNoCrowding(form.getByRole("group", { name: "End time", exact: true }));
  await expectNoCrowding(form.locator(".form-actions"));
  await expect(form.getByRole("button", { name: "Create event" })).toBeInViewport();
});

databaseTest("a role without events.write sees no New event button", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto("/#/events/overview");
  await expect(page.getByRole("heading", { name: "Events calendar", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New event" })).toHaveCount(0);
});

// The client is optional, and New client makes one and picks it.
test("saves an event with no client, then attaches a client made from the form", async ({ page }) => {
  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  const form = page.getByRole("dialog", { name: "New event" });
  await form.getByRole("textbox", { name: "Title" }).fill("Open house");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-09");
  await setTime(form, "Start time", "10:00");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("heading", { name: "Open house", level: 1 })).toBeVisible();
  const [saved] = await browserDb((db) => db.select().from(events).where(eq(events.title, "Open house")));
  expect(saved.clientId).toBeNull();

  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New event" }).click();
  await form.getByRole("textbox", { name: "Title" }).fill("Garden brunch");
  await form.getByLabel("Date", { exact: true }).fill("2027-04-10");
  await setTime(form, "Start time", "11:00");
  // "New client" makes a client and selects it.
  await form.getByRole("button", { name: "New client", exact: true }).click();
  await form.getByLabel("Client name").fill("Maple Synthetic Co.");
  await form.getByLabel("Client email").fill("maple@example.test");
  await form.getByRole("button", { name: "Add client" }).click();
  await expect(form.getByRole("button", { name: "New client", exact: true })).toBeVisible();
  await expect(form.locator(".picked-bubble")).toContainText("Maple Synthetic Co.");
  await form.getByRole("button", { name: "Create event" }).click();
  await expect(page.getByRole("heading", { name: "Garden brunch", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Maple Synthetic Co." }).first()).toBeVisible();
});
