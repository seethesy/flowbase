import { eq } from "drizzle-orm";
import { seedUsers } from "../../../worker/db/seed";
import { randomUUID } from "node:crypto";
import { test, expect, signedInUser, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { startEditing, select, inspector, inspectorTab, saveAndExit } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelEvent, editEvent, eventBasics, glanceTile, saveEvent } from "../event-page";
import { eventWithRecordCard, putLayout } from "../settings/page-grid-helpers";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import * as s from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

test.use({ openCards: false });

test("glance fields have a shared saved order and refuse a seventh", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  await startEditing(page);
  await select(page, page.locator('[data-block-id="at-a-glance"]').first(), "At a glance");
  await inspectorTab(page, "Content");
  await expect(inspector(page).getByText("6 of 6", { exact: true })).toBeVisible();
  await expect(inspector(page).getByRole("checkbox", { name: "Staff", exact: true })).toBeDisabled();
  await inspector(page).getByRole("button", { name: "Remove proposal", exact: true }).click();
  await expect(inspector(page).getByText("5 of 6", { exact: true })).toBeVisible();
  await inspector(page).getByRole("checkbox", { name: "Staff", exact: true }).check();
  await inspector(page).getByRole("button", { name: "Move staff up", exact: true }).click();
  await expectNoCrowding(page.locator(".glance-tiles"));
  await expectNoCrowding(inspector(page).locator(".glance-content"));
  await saveAndExit(page);
  await page.reload();
  await expect(page.locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Lead", "Staff", "BEO"]);
  const context = await browser.newContext();
  const viewer = await context.newPage();
  await mockBrowserAuth(viewer, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await viewer.goto(`/#/events/${fallGala().id}`);
  await expect(viewer.locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Lead", "Staff", "BEO"]);
  await context.close();
});

test("the Event layout removes old tools, edits from the page's one Edit, and has no page Print", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator('[data-block-id="event-notes"]')).toBeVisible();
  for (const removed of ["event-details", "lead", "client", "venue", "proposal", "production", "payments", "drinks", "rental-pull-list", "bar-pull-list", "misc-pull-list", "lead-contact", "planning", "timeline", "communication-log", "booking", "beo", "equipment-holds", "rental-requests", "consumable-needs", "tasks", "trucks", "closeout", "files", "history"])
    await expect(page.locator(`[data-block-id="${removed}"]`)).toHaveCount(0);
  await expect(page.locator(".record-page-heading").getByRole("button", { name: /Print/ })).toHaveCount(0);
  // No card has its own Edit; the address is in the form under the name.
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  await editEvent(page);
  await expect(eventBasics(page).getByRole("combobox", { name: "Address" })).toBeVisible();
  await expect(page.locator('[data-block-id="event-notes"] textarea')).toHaveCount(0);
  await eventBasics(page).getByRole("combobox", { name: "Address" }).fill("155 Garden Way");
  await saveEvent(page);
  await page.reload();
  await expect(glanceTile(page, "venue")).toContainText("155 Garden Way");
  await editEvent(page);
  await eventBasics(page).getByRole("combobox", { name: "Address" }).fill("999 Garden Way");
  await cancelEvent(page);
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard", exact: true }).click();
  await expect(glanceTile(page, "venue")).toContainText("155 Garden Way");
  await startEditing(page);
  await select(page, page.locator('[data-block-id="at-a-glance"]').first(), "At a glance");
  await inspectorTab(page, "Content");
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(page.locator('[data-block-id="at-a-glance"]').first());
});

test("readiness questions on Production show answers, overdue dates and closed groups", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const today = utcToBusinessTime(new Date()).date;
  const event = { ...fallGala(), date: addLocalDays(today, 2), productionLeadId: signedInUser.id };
  await seedRecords({ clients: [juniper()], events: [event] });
  await browserDb(async (db) => {
    for (const [index, state] of (["open", "open", "answered", "dismissed"] as const).entries()) {
      const id = randomUUID();
      await db.insert(s.readinessQuestions).values({ id, eventId: event.id, question: `Loading question ${index + 1}`, dueAt: businessTimeToUtc(addLocalDays(today, -3), "12:00"), createdBy: signedInUser.id });
      if (state !== "open") await db.insert(s.readinessResponses).values({ eventId: event.id, checkKey: `manual:${id}`, signature: id, state, response: state === "answered" ? "Confirmed" : "Not needed", respondedBy: signedInUser.id, respondedAt: new Date() });
    }
  });
  await page.goto("/#/production");
  const questions = page.getByRole("region", { name: "Readiness questions" });
  await expect(questions.getByRole("button", { name: "Open 2" })).toBeVisible();
  await expect(questions.getByRole("button", { name: "Answered 1" })).toBeVisible();
  const row = questions.locator("article", { hasText: "Loading question 1" });
  await expect(row.locator(".readiness-overdue")).toContainText("3 days ago");
  await row.getByRole("button", { name: "Answer", exact: true }).click();
  await row.getByRole("textbox", { name: "Answer", exact: true }).fill("Use the east entrance");
  await row.getByRole("button", { name: "Save answer" }).click();
  await questions.getByRole("button", { name: "Answered 2" }).click();
  await expect(row).toContainText("Use the east entrance");
  await expect(row).toContainText(signedInUser.name);
  await page.reload();
  await questions.getByRole("button", { name: "Answered 2" }).click();
  await expect(questions).toContainText("Use the east entrance");
  await row.getByRole("button", { name: "Edit answer" }).click();
  await expect(row.getByRole("textbox", { name: "Answer", exact: true })).toBeVisible();
  await expectNoCrowding(row);
  // Edit mode re-mounts the panel (filter back to All, closed groups folded),
  // and clicks then select rather than act: check the open rows there.
  await startEditing(page);
  await select(page, page.locator('[data-block-id="readiness"]').first(), "Readiness questions");
  await expectNoCrowding(questions.locator("article", { hasText: "Loading question 2" }));
});


test("the page's Edit searches and saves the salesperson with audit history, and clears it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.update(s.users).set({ name: "Jordan Ellis" }).where(eq(s.users.id, salesperson.id));
  });
  await page.goto(`/#/events/${fallGala().id}`);
  // The page has no salespeople of its own: an Admin's card shows them.
  expect((await putLayout(page, "events.detail", eventWithRecordCard("People", ["assignedSalespersonId"]))).status).toBe(200);
  await page.reload();
  const people = page.locator('[data-card-id="card-1"]').first();
  await expect(people).toBeVisible();
  // No Change button outside Edit; Edit is the one way.
  await expect(people.getByRole("button", { name: "Change", exact: true })).toHaveCount(0);
  await editEvent(page);
  // The Salespeople picker searches as you type.
  await people.getByRole("combobox", { name: "Salespeople" }).fill("jor");
  // Exact: the seeded Admin is "Jordan Ellis (admin)".
  await page.locator(".salespeople-popover").getByRole("option", { name: "Jordan Ellis", exact: true }).click();
  await page.keyboard.press("Escape");
  await saveEvent(page);
  await expect(people.locator(".event-salesperson-name").first()).toContainText("Jordan Ellis");
  // The salesperson is a person bubble to their staff page.
  await expect(people.locator('.event-salesperson-name .record-bubble[data-record-kind="person"]').first())
    .toHaveAttribute("href", new RegExp(`/staff/${salesperson.id}$`));
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.events).where(eq(s.events.id, fallGala().id)))[0].assignedSalespersonId)).toBe(salesperson.id);
  await page.reload();
  await expect(people).toContainText("Jordan Ellis");
  const history = await browserDb((db) => db.select().from(s.auditLog).where(eq(s.auditLog.entityId, fallGala().id)));
  expect(history.some((entry) => JSON.stringify(entry.changes).includes(salesperson.id))).toBe(true);
  // Removing everyone saves "no salesperson".
  await editEvent(page);
  await people.getByRole("button", { name: "Remove Jordan Ellis" }).click();
  await saveEvent(page);
  await expect(people.locator(".event-salesperson-name")).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.events).where(eq(s.events.id, fallGala().id)))[0].assignedSalespersonId)).toBeNull();
  await startEditing(page);
  await expectNoCrowding(people);
});

test("record pages show Print only on the Menu and Pull List cards", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const taskId = await browserDb((db) => createTask(db, null, taskInputSchema.parse({ title: "Polish chafing dishes" })));
  const print = page.getByRole("button", { name: /Print/ }).or(page.getByRole("link", { name: /Print/ }));
  await page.goto(`/#/events/${fallGala().id}`);
  for (const card of ["kitchen-menu", "pull-list"]) await expect(page.locator(`[data-block-id="${card}"]`)).toBeVisible();
  // Print may appear only inside the Menu and Pull List cards.
  const allowed = '[data-block-id="kitchen-menu"], [data-block-id="pull-list"]';
  await expect.poll(() => page.locator("button, a").evaluateAll((nodes, inside) =>
    nodes.filter((node) => /Print/.test(node.textContent ?? "") && !node.closest(inside)).length, allowed)).toBe(0);
  for (const [path, title] of [[`/#/clients/${juniper().id}`, juniper().name], [`/#/tasks/${taskId}`, "Polish chafing dishes"]]) {
    await page.goto(path);
    await expect(page.getByText(title).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(print).toHaveCount(0);
  }
});
