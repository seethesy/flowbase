import { expect, test, type Page } from "../auth-fixture";
import { eq } from "drizzle-orm";
import * as s from "../../../worker/db/schema";
import { timelineKinds } from "../../../shared/event-timeline";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { choose, optionTexts } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { mockAttachmentsApi } from "../mock-api";
import { expectNoCrowding } from "../no-crowding";
import { openSection } from "../section-folds";
import { setTime, shownTime } from "../time-input";
import { drawnHeadings, drawnLines, drawnPages } from "./printed-sections";

// The BEO editor on a BEO that was imported or made from its event: the same
// editor as a BEO built from a proposal, with everything the BEO holds in it.
// The data is seeded in the database; uploads go to the mocked storage.
const gala = () => ({ ...fallGala(), date: "2026-09-17", startTime: "17:00", endTime: "22:00" });

async function seedBeo(): Promise<string> {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  return browserDb(async (db) => {
    const [beo] = await db
      .insert(s.beos)
      .values({
        eventId: gala().id, runOfShowMode: "on", components: "food, drinks", setupDetails: "Synthetic: linens on all tables", transportationNotes: "Synthetic: load Friday",
        additionalNotes: "Synthetic: bring extra ice", setupStart: "15:00", setupEnd: "17:00",
      })
      .returning();
    await db.insert(s.eventTimelineEntries).values({
      eventId: gala().id,
      kind: timelineKinds[0],
      startsAt: new Date("2026-09-17T21:30:00.000Z"),
      endsAt: new Date("2026-09-17T22:00:00.000Z"),
      activity: "Guests arrive",
      notes: "Synthetic greeters at the gate",
    });
    await db.insert(s.beoRunOfShow).values([
      { beoId: beo.id, eventId: gala().id, time: "18:00", cue: "Doors open", owner: "Jamie", sortOrder: 0 },
      { beoId: beo.id, eventId: gala().id, time: "19:00", cue: "Toasts", owner: "Casey", sortOrder: 1 },
    ]);
    await db.insert(s.beoAreas).values([
      { beoId: beo.id, eventId: gala().id, kind: "setup", name: "Cocktail hour", sortOrder: 0 },
      { beoId: beo.id, eventId: gala().id, kind: "layout", name: "Ballroom", sortOrder: 0 },
    ]);
    await db.insert(s.beoChecklistItems).values([
      { beoId: beo.id, eventId: gala().id, section: "Load-out", label: "Strip linens", sortOrder: 0 },
      { beoId: beo.id, eventId: gala().id, section: "Load-out", label: "Sweep floor", sortOrder: 1 },
    ]);
    return beo.id;
  });
}

// A small valid PNG, drawn in the page.
const png = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 150;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#2f5d50";
    context.fillRect(0, 0, 240, 150);
    return canvas.toDataURL("image/png").split(",")[1];
  });

const editorOf = (beoId: string) => `/#/events/${gala().id}/beo/${beoId}/edit`;
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const addSectionMenu = (page: Page) => page.getByRole("combobox", { name: "Add Section", exact: true });
const addSection = (page: Page, name: string) => choose(addSectionMenu(page), { label: name });
const saveButton = (page: Page) => page.locator(".structured-editor").getByRole("button", { name: "Save", exact: true });

test("a BEO that no proposal gave opens in the same editor with everything it holds, and leaving it saves nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  const saves: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && !request.url().endsWith("/edit-lock") && request.url().includes("/api/events/")) saves.push(request.url()); });
  await page.goto(editorOf(beoId));
  // The proposal editor's toolbar, colour key and Sections rail.
  await expect(page.locator(".structured-editor-head").getByRole("button", { name: "Preview" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Colour Key" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
    "Guest Restrictions", "Event Summary", "Food", "Drinks", "Staff", "Setup and Decor List", "Cleanup Checklist", "Schedule", "Run of the Show", "Layout", "Pull List",
    "Photos of the Space", "Custom Sections", "Additional Notes",
  ]);
  // No version, status or approval.
  await expect(page.locator(".structured-editor-head .badge")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /approv|new version/i })).toHaveCount(0);

  const summary = section(page, "Event Summary");
  await expect(summary.getByLabel("Set Up From Hour")).toHaveValue("3");
  await expect(summary.getByLabel("Components")).toHaveValue("food, drinks");
  await expect(summary.getByLabel("Transportation notes")).toHaveValue("Synthetic: load Friday");
  await expect(section(page, "Setup and Decor List").getByLabel("Setup details")).toHaveValue("Synthetic: linens on all tables");
  await expect(section(page, "Setup and Decor List")).toContainText("Cocktail hour");
  await expect(section(page, "Layout")).toContainText("Ballroom");
  await expect(section(page, "Additional Notes").getByRole("textbox")).toHaveValue("Synthetic: bring extra ice");
  await expect(section(page, "Cleanup Checklist")).toContainText("Strip linens");
  const timeline = section(page, "Schedule");
  await expect(timeline.getByLabel("What Happens in Timeline Row 1")).toHaveValue("Guests arrive");
  await expect(timeline.getByLabel("Who or Notes for Timeline Row 1")).toHaveValue("Synthetic greeters at the gate");
  await expect(timeline).toContainText("until 6:00 PM");
  const run = section(page, "Run of the Show");
  await expect(run.getByLabel("Cue 1", { exact: true })).toHaveValue("Doors open");
  await expect(run.getByLabel("Cue 2", { exact: true })).toHaveValue("Toasts");

  await expect(saveButton(page)).toBeDisabled();
  await page.locator(".back-link").click();
  await expect(page).toHaveURL(new RegExp(`/events/${gala().id}/beo/${beoId}$`));
  expect(saves).toEqual([]);
  const [row] = await browserDb((db) => db.select({ document: s.beos.document }).from(s.beos).where(eq(s.beos.id, beoId)));
  expect(row.document).toBeNull();
});

test("the BEO's own times and notes are saved with Save, a custom section beside them, and leaving first asks", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  await page.goto(editorOf(beoId));
  const notes = section(page, "Additional Notes").getByRole("textbox");
  await expect(notes).toBeEnabled();
  await notes.fill("Synthetic: bring dry ice");
  await setTime(section(page, "Event Summary"), "Breakdown From", "23:00");
  await addSection(page, "Custom Section");
  await page.getByLabel("Title of Custom Section 1").fill("Synthetic parking");
  await page.locator(".back-link").click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await leave.getByRole("button", { name: "Cancel" }).click();
  await expect(leave).toBeHidden();
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(section(page, "Additional Notes").getByRole("textbox")).toHaveValue("Synthetic: bring dry ice");
  await expect(section(page, "Event Summary").getByLabel("Breakdown From Hour")).toHaveValue("11");
  await expect(page.getByLabel("Title of Custom Section 1")).toHaveValue("Synthetic parking");
  // One BEO, with a log entry for each change.
  const rows = await browserDb((db) => db.select({ id: s.beos.id, notes: s.beos.additionalNotes, breakdown: s.beos.breakdownStart }).from(s.beos));
  expect(rows).toEqual([{ id: beoId, notes: "Synthetic: bring dry ice", breakdown: "23:00" }]);
  const log = await browserDb((db) => db.select({ to: s.beoChanges.newValue }).from(s.beoChanges).where(eq(s.beoChanges.beoId, beoId)));
  expect(log.map((one) => one.to)).toContain("Synthetic: bring dry ice");
});

test("a section is added where the work is, filled in and saved, prints there, and can be taken off again", async ({ page, isMobile }) => {
  test.skip(isMobile, "The rail and the handles are checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  await browserDb((db) => db.update(s.beos).set({ runOfShowMode: "off" }).where(eq(s.beos.id, beoId)));
  await browserDb((db) => db.delete(s.beoRunOfShow));
  await page.goto(editorOf(beoId));
  const rail = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeEnabled();
  await expect(rail.filter({ hasText: /Run of the Show|Rental Division List/ })).toHaveCount(0);
  expect(await optionTexts(addSectionMenu(page))).toEqual(["Run of the Show", "Rental Division List", "Custom Section"]);

  // After the section the person was in.
  await section(page, "Setup and Decor List").getByLabel("Setup details").click();
  await addSection(page, "Run of the Show");
  const show = section(page, "Run of the Show");
  await show.getByRole("button", { name: "Add Cue" }).click();
  await show.getByLabel("Cue 1", { exact: true }).fill("Synthetic first dance");
  await setTime(show, "Time for Cue 1", "19:15");
  await show.getByRole("button", { name: "Add Cue" }).click();
  await show.getByLabel("Cue 2", { exact: true }).fill("Synthetic toasts");
  await addSection(page, "Rental Division List");
  const rentals = section(page, "Rental Division List");
  await rentals.getByRole("button", { name: "Add Item" }).click();
  await rentals.getByLabel("Item 1", { exact: true }).fill("Synthetic arch");
  await rentals.getByRole("checkbox", { name: "Client Provides Synthetic arch" }).click();
  await rentals.getByRole("checkbox", { name: "Venue Provides Synthetic arch" }).click();
  // What the BEO has already isn't offered again.
  expect(await optionTexts(addSectionMenu(page))).toEqual(["Custom Section"]);
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });

  await page.reload();
  await expect(show.getByLabel("Cue 1", { exact: true })).toHaveValue("Synthetic first dance");
  await expect(show.getByLabel("Cue 2", { exact: true })).toHaveValue("Synthetic toasts");
  await expect(rentals.getByRole("checkbox", { name: "Client Provides Synthetic arch" })).toBeChecked();
  await expect(rentals.getByRole("checkbox", { name: "Company Provides Synthetic arch" })).not.toBeChecked();
  await startEditing(page);
  await expectNoCrowding(show);
  await expectNoCrowding(rentals);
  await cancelEditing(page);

  const document = page.locator('[data-block-id="document"]');
  await page.goto(`/#/events/${gala().id}/beo/${beoId}`);
  const added = ["SETUP AND DECOR LIST", "RUN OF THE SHOW", "RENTAL DIVISION LIST"];
  await expect.poll(async () => (await drawnHeadings(document)).filter((heading) => added.includes(heading))).toEqual(added);
  const lines = await drawnLines(document);
  const order = ["Synthetic first dance", "Time to Be Set", "Synthetic toasts", "Synthetic arch"];
  expect(lines.flatMap((line) => order.find((one) => one.toLowerCase() === line.toLowerCase()) ?? [])).toEqual(order);

  await page.goto(editorOf(beoId));
  await show.getByRole("button", { name: "Remove Run of the Show" }).click();
  await expect(show).toHaveCount(0);
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await browserDb((db) => db.select({ mode: s.beos.runOfShowMode }).from(s.beos))).toEqual([{ mode: "off" }]);
  expect(await browserDb((db) => db.select().from(s.beoRunOfShow))).toEqual([]);
});

test("Food Ready By set here is the kitchen's time, and the kitchen's is the BEO's; a key moment and Post Event print under Schedule", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const beoId = await seedBeo();
  const document = page.locator('[data-block-id="document"]');
  const readyBy = async () => { const lines = await drawnLines(document); return lines[lines.indexOf("Food Ready By") + 1]; };
  await page.goto(`/#/events/${gala().id}/beo/${beoId}`);
  expect(await readyBy()).toBe("TBD");

  await page.goto(editorOf(beoId));
  const summary = section(page, "Event Summary");
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeEnabled();
  await setTime(summary, "Food Ready By", "15:30");
  // It is the event's menu's own time, so it is saved at once.
  await expect.poll(() => browserDb((db) => db.select({ at: s.kitchenMenus.leavesKitchenAt }).from(s.kitchenMenus))).toEqual([{ at: new Date("2026-09-17T19:30:00.000Z") }]);
  await page.goto(`/#/kitchen/events/${gala().id}`);
  await expect(page.locator('[data-event-line="ready"]')).toHaveText("Food ready by 3:30 PM");

  // The kitchen moves it.
  await browserDb((db) => db.update(s.kitchenMenus).set({ leavesKitchenAt: new Date("2026-09-17T20:00:00.000Z") }));
  await page.goto(editorOf(beoId));
  await page.reload();
  await expect.poll(() => shownTime(section(page, "Event Summary"), "Food Ready By")).toBe("4:00 PM");
  const schedule = section(page, "Schedule");
  const key = schedule.getByRole("button", { name: "Key Moment: Timeline Row 1" });
  await key.click();
  await expect(key).toHaveAttribute("aria-pressed", "true");
  await schedule.getByRole("textbox", { name: "Post Event" }).fill("Synthetic: rack and wash");
  await saveButton(page).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });

  await page.goto(`/#/events/${gala().id}/beo/${beoId}`);
  await expect.poll(readyBy).toBe("4:00 PM");
  expect((await drawnLines(document)).join(" ")).toContain("Post Event: Synthetic: rack and wash");
  // The key moment's title is bold; what comes under it isn't.
  await expect(drawnPages(document).locator("text").filter({ hasText: /^Guests arrive$/ }).first()).toHaveAttribute("font-weight", "700");
});

test("a second person sees who is editing this BEO and can take over", async ({ page }) => {
  const beoId = await seedBeo();
  await browserDb((db) => db.insert(s.beoEditLocks).values({
    beoId, userId: "c0000000-0000-4000-8000-000000000401", startedAt: new Date(Date.now() - 60_000), heartbeatAt: new Date(),
  }));
  await page.goto(editorOf(beoId));
  await expect(page.getByText(/is editing this BEO \(since .*\)\. You're viewing it read-only\./)).toBeVisible();
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeDisabled();
  await expect(section(page, "Run of the Show").getByLabel("Cue 1", { exact: true })).toBeDisabled();
  await expect(addSectionMenu(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Take Over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take Over" }).click();
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeEnabled();
  await expect(section(page, "Run of the Show").getByLabel("Cue 1", { exact: true })).toBeEnabled();
});

test("the editor's cards on this BEO are not crowded at 1280×800 with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(editorOf(await seedBeo()));
  await expect(section(page, "Additional Notes").getByRole("textbox")).toBeEnabled();
  await startEditing(page);
  await expectNoCrowding(page.locator(".structured-editor-head"));
  await expectNoCrowding(page.getByRole("navigation", { name: "Sections" }));
  for (const name of ["Event Summary", "Setup and Decor List", "Cleanup Checklist", "Schedule", "Run of the Show", "Layout", "Additional Notes"])
    await expectNoCrowding(section(page, name));
});

test("on a phone, setup photos can be added and the cleanup checklist checked off", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const beoId = await seedBeo();
  const bucket = await mockAttachmentsApi(page);
  await page.goto(editorOf(beoId));
  const area = page.getByTestId("beo-setup-area").filter({ hasText: "Cocktail hour" });
  await openSection(page, "Setup and Decor List");
  await area.getByLabel("Add to Actual photos (taken on the day)").setInputFiles({
    name: "setup.png",
    mimeType: "image/png",
    buffer: Buffer.from(await png(page), "base64"),
  });
  await expect(area.getByRole("img", { name: /setup\.png/ })).toBeVisible();
  expect(bucket.starts()).toBe(1);

  // The phone layout: section chips on top, Preview and Save in the bar.
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("button"))
    .toHaveText(["Restrictions", "Summary", "Food", "Drinks", "Staff", "Setup", "Cleanup", "Schedule", "Run of the Show", "Layout", "Pull List", "Photos", "Notes"]);
  await expect(page.getByRole("region", { name: "Bottom Bar" }).getByRole("button")).toHaveText(["Preview", "Save"]);

  await openSection(page, "Cleanup Checklist");
  const item = page.getByRole("checkbox", { name: "Strip linens" });
  await item.click();
  await expect(item).toBeChecked();
  // The section is still the open one.
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Strip linens" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Sweep floor" })).not.toBeChecked();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
  ).toBe(false);
});

test("a layout image can be uploaded and is shown, and Annotate opens the drawing tool", async ({ page }) => {
  const beoId = await seedBeo();
  await mockAttachmentsApi(page);
  await page.goto(editorOf(beoId));
  const area = page.getByTestId("beo-layout-area").filter({ hasText: "Ballroom" });
  await area.getByLabel("Add to Floor plan, aerial photo or sketch").setInputFiles({
    name: "ballroom.png",
    mimeType: "image/png",
    buffer: Buffer.from(await png(page), "base64"),
  });
  await expect(area.getByRole("img", { name: /ballroom\.png/ })).toBeVisible();
  await area.getByRole("button", { name: "Annotate" }).click();
  const editor = page.getByRole("dialog", { name: "Annotate Ballroom" });
  await expect(editor.getByRole("button", { name: "Save Annotation" })).toBeVisible();
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
});
