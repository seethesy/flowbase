import { eq, isNotNull } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { addLocalDays, businessToday } from "../../../shared/time";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Settings › Events › Automatic tasks: which booked events each task template
// adds itself to, who gets each item's task, and adding a template's tasks
// to the upcoming booked events that now match, on the real Worker and
// database.
const page_ = "/#/settings?view=events&tab=automatic-tasks";
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;
const ahead = (days: number) => addLocalDays(businessToday(), days);
// Two upcoming booked weddings (each with a salesperson) and a corporate event.
const weddings = [
  { ...fallGala(), id: "e0000000-0000-4000-8000-000000000871", title: "Garden wedding", date: ahead(20), eventType: "Wedding", assignedSalespersonId: salesperson.id },
  { ...fallGala(), id: "e0000000-0000-4000-8000-000000000872", title: "Lake wedding", date: ahead(40), eventType: "Wedding", assignedSalespersonId: salesperson.id },
];
const corporate = { ...fallGala(), id: "e0000000-0000-4000-8000-000000000873", title: "Board dinner", date: ahead(30), eventType: "Corporate" };

async function seedTemplates() {
  await browserDb(async (db) => {
    const [prep] = await db.insert(s.taskTemplates).values({ name: "Wedding prep" }).returning();
    await db.insert(s.taskTemplateItems).values([
      { templateId: prep.id, title: "Order flowers", offsetDays: -3, time: "10:00", sortOrder: 0 },
      { templateId: prep.id, title: "Call the couple", offsetDays: -7, sortOrder: 1 },
    ]);
    const [every] = await db.insert(s.taskTemplates).values({ name: "Every event", autoAdd: "all", matchLineKind: "menu" }).returning();
    await db.insert(s.taskTemplateItems).values({ templateId: every.id, title: "Confirm the menu", offsetDays: -14, sortOrder: 0 });
  });
  await seedRecords({ clients: [juniper()], events: [...weddings, corporate] });
}

const card = (page: Page, name: string) => page.getByRole("article", { name });
const templateTasks = () => browserDb((db) => db.select().from(s.tasks).where(isNotNull(s.tasks.templateItemId)));

test("an Admin sees each template with its items, Add automatically to and an Assignee per item", async ({ page }) => {
  await seedTemplates();
  await page.goto(page_);
  const panel = page.locator("#sub-panel");
  await expect(page.locator("#record-panel").getByRole("tab", { name: "Automatic tasks" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.locator(".auto-template h3")).toHaveText(["Every event", "Wedding prep"]);
  const prep = card(page, "Wedding prep");
  await expect(prep.getByRole("radiogroup", { name: "Add automatically to" }).getByRole("radio", { name: "Off" })).toBeChecked();
  await expect(prep.getByRole("listitem")).toHaveCount(2);
  await expect(prep.getByRole("listitem").first()).toContainText("Order flowers");
  await expect(prep.getByRole("listitem").first()).toContainText("3 days before, 10:00 AM");
  await expect(prep.getByRole("listitem").nth(1)).toContainText("7 days before, at the event's start");
  await expect(prep.getByRole("combobox", { name: "Assignee for Order flowers" })).toContainText("Nobody (Needs delegation)");
  const every = card(page, "Every event");
  await expect(every.getByRole("radio", { name: "All events" })).toBeChecked();
  await expect(every).toContainText("Only when the proposal has a menu line.");
  await expect(prep.getByRole("link", { name: "Edit template" })).toHaveAttribute("href", /\/tasks\/templates\?edit=/);
  // Nothing changed yet: Save waits.
  await expect(prep.getByRole("button", { name: "Save" })).toBeDisabled();
});

test("setting These event types: Wedding asks to add its tasks to the 2 booked weddings, and adds them", async ({ page }) => {
  await seedTemplates();
  await page.goto(page_);
  const prep = card(page, "Wedding prep");
  await prep.getByRole("radio", { name: "These event types" }).click();
  await choose(prep.getByRole("combobox", { name: "Event types for Wedding prep" }), ["Wedding"]);
  await expect(prep.locator(".type-bubble")).toHaveText(["Wedding"]);
  // Each wedding's tasks go to its salespeople.
  await choose(prep.getByRole("combobox", { name: "Assignee for Order flowers" }), "salespeople");
  await prep.getByRole("button", { name: "Save" }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("Add these tasks to the 2 upcoming booked events that match?");
  await expect(ask).toContainText("4 tasks will be added.");
  await ask.getByRole("button", { name: "Add to 2 events" }).click();
  await expect(page.getByRole("status").filter({ hasText: "4 tasks added to 2 events." })).toBeVisible();
  const added = await templateTasks();
  expect(added.map((task) => task.eventId).sort()).toEqual([weddings[0].id, weddings[0].id, weddings[1].id, weddings[1].id].sort());
  const flowers = added.filter((task) => task.title === "Order flowers").map((task) => task.id);
  const assignees = await browserDb((db) => db.select().from(s.taskAssignees));
  expect(assignees.filter((row) => flowers.includes(row.taskId)).map((row) => row.userId)).toEqual([salesperson.id, salesperson.id]);
  // The saved choice comes back.
  await page.reload();
  await expect(card(page, "Wedding prep").getByRole("radio", { name: "These event types" })).toBeChecked();
  await expect(card(page, "Wedding prep").locator(".type-bubble")).toHaveText(["Wedding"]);
});

test("Not now saves the choice without adding tasks", async ({ page }) => {
  await seedTemplates();
  await page.goto(page_);
  const prep = card(page, "Wedding prep");
  await prep.getByRole("radio", { name: "These event types" }).click();
  await choose(prep.getByRole("combobox", { name: "Event types for Wedding prep" }), ["Wedding"]);
  await prep.getByRole("button", { name: "Save" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect.poll(async () => (await browserDb((db) =>
    db.select({ autoAdd: s.taskTemplates.autoAdd }).from(s.taskTemplates).where(eq(s.taskTemplates.name, "Wedding prep"))))[0]?.autoAdd).toBe("types");
  expect(await templateTasks()).toEqual([]);
});

// Signs in once, as the Sales Manager, after the permissions change.
databaseTest("someone who can't change task templates sees the page read-only", async ({ page }) => {
  await seedTemplates();
  const manager = seedUsers.find((user) => user.role === "sales_manager")!;
  await browserDb(async (db) => {
    // The Admin gave Sales Managers Settings but only read access to Tasks.
    await db.insert(s.rolePermissions).values([
      { role: "sales_manager", area: "settings_users", level: "write" },
      { role: "sales_manager", area: "tasks", level: "read" },
    ]);
  });
  await mockBrowserAuth(page, { userId: manager.id });
  await page.goto(page_);
  const prep = card(page, "Wedding prep");
  await expect(prep).toContainText("Add automatically to");
  await expect(prep).toContainText("Off");
  await expect(prep).toContainText("Assignee: Nobody (Needs delegation)");
  await expect(prep.getByRole("radio")).toHaveCount(0);
  await expect(prep.getByRole("combobox")).toHaveCount(0);
  await expect(prep.getByRole("button", { name: "Save" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "New template" })).toHaveCount(0);
});

test("the template editor has no Event type match and says where it is added automatically", async ({ page }) => {
  await seedTemplates();
  await page.goto("/#/tasks/templates");
  await expect(page.locator(".auto-added-to").first()).toContainText("Added automatically to: All events");
  await page.getByRole("button", { name: "New template" }).click();
  const editor = page.getByRole("dialog");
  await expect(editor.getByLabel("Event type", { exact: true })).toHaveCount(0);
  await expect(editor).toContainText("Service offering");
  await expect(editor).toContainText("Added automatically to: Off");
  await expect(editor.getByRole("link", { name: "Change in Automatic tasks" })).toHaveAttribute("href", /view=events&tab=automatic-tasks/);
  await expect(editor.getByRole("listitem", { name: "Task 1" }).getByRole("combobox", { name: /^Assignee for/ })).toBeVisible();
  // Edit template from Settings opens that template.
  const [prep] = await browserDb((db) => db.select().from(s.taskTemplates).where(eq(s.taskTemplates.name, "Wedding prep")));
  await page.goto(`/#/tasks/templates?edit=${prep.id}`);
  await expect(page.getByRole("dialog")).toContainText("Edit Wedding prep");
});

test("the Automatic tasks cards fit at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedTemplates();
  await page.goto(page_);
  await expect(page.locator(".auto-template")).toHaveCount(2);
  await startEditing(page);
  for (const name of ["Every event", "Wedding prep"]) {
    const article = card(page, name);
    await expect(article.getByRole("radiogroup", { name: "Add automatically to" })).toBeVisible();
    await expect(article.getByRole("combobox").first()).toBeVisible();
    await expectNoCrowding(article);
  }
});
