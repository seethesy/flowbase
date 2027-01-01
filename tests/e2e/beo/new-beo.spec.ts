import { eq } from "drizzle-orm";
import { choose, optionTexts } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { test, expect, databaseTest, mockBrowserAuth } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { addLocalDays, utcToBusinessTime } from "../../../shared/time";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// New BEO on the BEOs tab for an event without one creates the BEO
// and opens it; an event that has one is listed but can't be picked. The
// chosen event shows as its bubble.
test("New BEO creates the event's BEO and opens it; an event with a BEO can't be picked", async ({ page }) => {
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const open = { ...fallGala(), date };
  const done = { ...fallGala(), id: "e0000000-0000-4000-8000-000000003361", title: "Fall gala rehearsal", date };
  await seedRecords({ clients: [juniper()], events: [open, done] });
  await browserDb((db) => db.insert(s.beos).values({ eventId: done.id }));

  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  // One Event list, searched from its own search box.
  const picker = drawer.getByRole("combobox", { name: "Event" });
  await picker.click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("Fall gala");
  const options = page.getByRole("listbox").last().getByRole("option");
  await expect(options.filter({ hasText: "Fall gala rehearsal" })).toBeVisible();
  await expect(options.filter({ hasText: "(already has a BEO)" })).toBeVisible();
  await choose(picker, open.id);
  await expect(drawer.getByRole("searchbox")).toHaveCount(0);
  await expect(drawer.locator(".picked-bubble .record-bubble")).toHaveText("Fall gala");
  await expect(picker).toHaveCount(0);
  await drawer.getByRole("button", { name: "Create BEO" }).click();

  await expect(page).toHaveURL(new RegExp(`#/events/${open.id}/beo/`));
  await expect(page.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  const rows = await browserDb((db) => db.select().from(s.beos));
  expect(rows.map((row) => row.eventId).sort()).toEqual([open.id, done.id].sort());
});

// No line under the title: Event is in the Required box with its tag,
// and the one-BEO note sits behind its ⓘ.
test("New BEO has Event in the Required box and its note behind ⓘ", async ({ page }) => {
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  const note = "Builds the BEO from the event's menu, staff and timeline. An event has one BEO.";
  await expect(drawer).not.toHaveAttribute("aria-describedby");
  await expect(drawer.getByText(note)).toBeHidden();
  await expect(drawer.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Event\s*Required/]);
  await expect(drawer.getByText("Event *")).toHaveCount(0);
  await expect(drawer.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create BEO"]);
  const tip = drawer.getByRole("button", { name: "About Event" });
  await expect(tip).toHaveAccessibleDescription(note);
  await tip.hover();
  await expect(drawer.getByText(note)).toBeVisible();
});

test("Create BEO with no event shows the message under Event and creates nothing", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  await expect(drawer.locator(".add-field__error")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Create BEO" }).click();
  await expect(drawer.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Choose an event."]);
  await expect(drawer.getByRole("alert").filter({ hasText: "1 required field is empty." })).toBeVisible();
  await expect(drawer.getByRole("combobox", { name: "Event" })).toBeFocused();
  await expect(drawer).toBeVisible();
  expect(await browserDb((db) => db.select().from(s.beos))).toHaveLength(0);
});

// The form is a modal card, so the page editor can't be open behind it: the
// New BEO button is checked with the editor open, the form at the same size
// without it.
test("New BEO at 1280×800: the button with the editor open, and the form's Required box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/beos");
  const opener = page.getByRole("button", { name: "New BEO" });
  await expect(opener).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(opener.locator(".."));
  await cancelEditing(page);
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  const required = drawer.getByRole("region", { name: "Required" });
  await expect(required).toBeVisible();
  await expectNoCrowding(required);
  const labels = drawer.locator(".add-field__label");
  await expect(labels).toHaveText([/^Event/, /^Template/]);
  for (const label of await labels.all()) await expectNoCrowding(label);
  await expect(drawer.getByRole("button", { name: "Create BEO" })).toBeInViewport();
});

// The event's type decides which template its new BEO starts from; New BEO says which
// one before it is made.
test("a wedding's new BEO starts with the program and the Rental Division List, unless another template is picked", async ({ page, isMobile }) => {
  test.skip(isMobile, "The rail is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const date = addLocalDays(utcToBusinessTime(new Date()).date, 10);
  const wedding = { ...fallGala(), title: "Synthetic garden party", eventType: "Wedding", date };
  await seedRecords({ clients: [juniper()], events: [wedding] });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  const template = drawer.getByRole("combobox", { name: "Template" });
  await expect(template).toBeDisabled();
  await choose(drawer.getByRole("combobox", { name: "Event" }), wedding.id);
  await expect(template).toHaveText("Wedding BEO");
  expect(await optionTexts(template)).toEqual(["Base default BEO", "Wedding BEO"]);
  await expectNoCrowding(drawer.getByRole("region", { name: "Optional" }));
  await drawer.getByRole("button", { name: "Create BEO" }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${wedding.id}/beo/`));

  await page.goto(`${page.url()}/edit`);
  const show = page.getByRole("region", { name: "Run of the Show", exact: true });
  const cues = show.getByRole("textbox", { name: /^Cue \d+$/ });
  await expect(cues).toHaveCount(14);
  await expect(cues.first()).toHaveValue("Guests Seated");
  await expect(cues.last()).toHaveValue("Send-Off");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link").filter({ hasText: /Run of the Show|Rental Division List/ })).toHaveCount(2);
});

test("changing a BEO's template says what changes, adds the sections and keeps what was typed", async ({ page, isMobile }) => {
  test.skip(isMobile, "The rail is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  const beo = await browserDb(async (db) => (await db.insert(s.beos).values({ eventId: event.id, additionalNotes: "Synthetic: extra ice" }).returning())[0]);
  await page.goto(`/#/events/${event.id}/beo/${beo.id}/edit`);
  const show = page.getByRole("region", { name: "Run of the Show", exact: true });
  const notes = page.getByRole("region", { name: "Additional Notes", exact: true }).getByRole("textbox");
  await notes.fill("Synthetic: ice at the side door");
  await expect(show).toHaveCount(0);

  const template = page.getByRole("combobox", { name: "Template", exact: true });
  await expect(template).toHaveText("Base default BEO");
  await choose(template, { label: "Wedding BEO" });
  const dialog = page.getByRole("dialog", { name: "Change to Wedding BEO?" });
  await expect(dialog.getByRole("list", { name: "What Changes" })).toContainText("Adds Run of the Show, Rental Division List.");
  // Cancel leaves the BEO as it was.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(template).toHaveText("Base default BEO");
  await choose(template, { label: "Wedding BEO" });
  await dialog.getByRole("button", { name: "Use This Template" }).click();

  await expect(template).toHaveText("Wedding BEO");
  await expect(show.getByRole("textbox", { name: "Cue 1", exact: true })).toHaveValue("Guests Seated");
  await expect(notes).toHaveValue("Synthetic: ice at the side door");
  await page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(template).toHaveText("Wedding BEO");
  await expect(notes).toHaveValue("Synthetic: ice at the side door");
  await startEditing(page);
  await expectNoCrowding(page.locator(".structured-editor-head"));
  await expectNoCrowding(show);
  expect(await browserDb((db) => db.select({ notes: s.beos.additionalNotes }).from(s.beos).where(eq(s.beos.id, beo.id)))).toEqual([{ notes: "Synthetic: ice at the side door" }]);
});

databaseTest("a role without events.write sees no New BEO button", async ({ page }) => {
  const staff = seedUsers.find((user) => user.role === "staff")!;
  await mockBrowserAuth(page, { userId: staff.id });
  await page.goto("/#/beos");
  await expect(page.getByRole("heading", { name: "All BEOs", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New BEO" })).toHaveCount(0);
});

// Create BEO's request is held open: the button is disabled, and a second
// submit (the form's own submit, as Enter sends it) sends no second request.
test("Create BEO sends one request when pressed again while saving, and opens the BEO", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  const createPath = new RegExp(`/api/events/${event.id}/beo$`);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => createPath.test(url.pathname), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    await held;
    await route.fallback();
  });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), event.id);
  const button = drawer.getByRole("button", { name: "Create BEO" });
  await button.click();
  await expect(button).toBeDisabled();
  await drawer.locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  release();
  await expect(page).toHaveURL(new RegExp(`#/events/${event.id}/beo/`));
  expect(posts).toBe(1);
  expect(await browserDb((db) => db.select().from(s.beos))).toHaveLength(1);
});

// A failed create shows its error and enables the button again.
test("Create BEO is disabled while saving and enabled again after a failure", async ({ page }) => {
  const event = { ...fallGala(), date: addLocalDays(utcToBusinessTime(new Date()).date, 10) };
  await seedRecords({ clients: [juniper()], events: [event] });
  const createPath = new RegExp(`/api/events/${event.id}/beo$`);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => createPath.test(url.pathname), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "synthetic" }) });
  });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "New BEO" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), event.id);
  const button = drawer.getByRole("button", { name: "Create BEO" });
  await button.click();
  await expect(button).toBeDisabled();
  release();
  await expect(drawer.getByRole("alert").filter({ hasText: "The request failed (500)." })).toBeVisible();
  await expect(button).toBeEnabled();
});

// Until the list of existing BEOs has loaded, Create BEO is disabled.
test("Create BEO is disabled until the existing BEOs have loaded", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === "/api/beos", async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "New BEO" }).click();
  const button = page.getByRole("dialog", { name: "New BEO" }).getByRole("button", { name: "Create BEO" });
  await expect(button).toBeDisabled();
  release();
  await expect(button).toBeEnabled();
});
