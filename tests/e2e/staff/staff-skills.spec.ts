import { and, eq, isNull } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editRecord, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staff skills (FLOW-805) and the staffing person picker's Skill filter
// (FLOW-806) on the real Worker and database. Seed people only.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;
const escaped = (name: string) => new RegExp(name.replace(/[()]/g, "\\$&"));
const skillsCard = (page: Page) => page.locator('[data-block-id="staff-skills"]');
const rowOf = (page: Page, name: string) => page.getByRole("row", { name: escaped(name) });

const skillId = (name: string) => browserDb(async (db) => {
  const [row] = await db.select({ id: s.skills.id }).from(s.skills).where(and(eq(s.skills.name, name), isNull(s.skills.archivedAt)));
  return row.id;
});
const giveSkill = (userId: string, name: string) => skillId(name).then((id) =>
  browserDb((db) => db.insert(s.staffSkills).values({ userId, skillId: id })));

async function findInDirectory(page: Page, name: string) {
  await page.goto("/#/staff");
  await page.getByPlaceholder("Search name or email…").fill("");
  await expect(rowOf(page, name)).toBeVisible();
}

test("an Admin adds Bartending and a new skill on the staff page; the directory shows them and filters by category (FLOW-805 AC1, AC5)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/staff/${staffUser.id}`);
  const card = skillsCard(page);
  await expect(card.getByText("No skills yet.")).toBeVisible();
  // The page's one Edit (FLOW-830): the card has none of its own.
  await expectNoCardEdit(page, ["staff-skills"]);
  await editRecord(page, "staff.detail");
  await card.getByRole("button", { name: "Add Bartending", exact: true }).click();
  await card.getByLabel("Note for Bartending").fill("Certified until 2027-06");
  // A new skill, typed with its category, joins the list and the person (AC5).
  await card.getByLabel("New skill", { exact: true }).fill("Ice carving");
  await choose(card.getByRole("combobox", { name: "Category", exact: true }), "Kitchen");
  await card.getByRole("button", { name: "Add skill", exact: true }).click();
  await expect(card.getByRole("button", { name: "Remove Ice carving" })).toBeVisible();
  const saved = page.waitForResponse((response) => response.url().endsWith(`/api/staff/${staffUser.id}/skills`) && response.request().method() === "PUT");
  await saveRecord(page, "staff.detail");
  expect((await saved).status()).toBe(200);
  await expect(card.getByText("Bartending")).toBeVisible();
  await expect(card.getByText("Certified until 2027-06")).toBeVisible();
  await expect(card.getByText("Ice carving")).toBeVisible();
  await expect(page.locator('[data-glance="skills"]')).toContainText("2");

  await findInDirectory(page, staffUser.name);
  await expect(rowOf(page, staffUser.name)).toContainText("Bartending");
  await choose(page.getByRole("combobox", { name: "Skills", exact: true }), ["Bar (any)"]);
  await page.keyboard.press("Escape");
  await expect(rowOf(page, staffUser.name)).toBeVisible();
  await expect(rowOf(page, kitchenStaff.name)).toHaveCount(0);

  // 1280×800 with the editor open: the card isn't crowded. Last, since the
  // editor stays open across pages and takes clicks on controls.
  await page.goto(`/#/staff/${staffUser.id}`);
  await startEditing(page);
  await expect(card.getByRole("heading", { name: "Skills" })).toBeVisible();
  await expectNoCrowding(card);
});

test("Add skill puts Stocking on three selected people at once (FLOW-805 AC2)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await findInDirectory(page, staffUser.name);
  // Shift-click the first row, then the third: a range of three people.
  const rows = page.locator("tbody tr");
  await rows.nth(0).getByRole("cell").last().click({ modifiers: ["Shift"] });
  await rows.nth(2).getByRole("cell").last().click({ modifiers: ["Shift"] });
  const bar = page.getByRole("region", { name: "Selected rows" });
  await expect(bar).toContainText("3 selected");
  await expectNoCrowding(bar);
  await choose(bar.getByRole("combobox", { name: "Add skill", exact: true }), "Stocking");
  for (const index of [0, 1, 2]) await expect(rows.nth(index)).toContainText("Stocking");
  await expect(rows.nth(3)).not.toContainText("Stocking");
});

test("a Staff user sees skills but can't add any, their own neither (FLOW-805 AC3)", async ({ browser }) => {
  await giveSkill(staffUser.id, "Serving");
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/staff/${staffUser.id}`);
  const card = skillsCard(page);
  await expect(card.getByText("Serving")).toBeVisible();
  await expectNoCardEdit(page, ["staff-skills"]);
  // Their own page's Edit (their phone and texts) leaves the skills as they are.
  await editRecord(page, "staff.detail");
  await expect(card.getByText("Serving")).toBeVisible();
  await expect(card.getByRole("button", { name: /^(Add|Remove) / })).toHaveCount(0);
  await expect(card.getByLabel("New skill", { exact: true })).toHaveCount(0);
  await recordHeader(page, "staff.detail").getByRole("button", { name: "Cancel", exact: true }).click();
  await page.goto("/#/staff");
  await expect(rowOf(page, staffUser.name)).toContainText("Serving");
  await expect(page.getByRole("combobox", { name: "Add skill" })).toHaveCount(0);
  await context.close();
});

test("archiving Grill on Settings › Lists › Skills keeps it greyed on people and takes it out of the picker (FLOW-805 AC4)", async ({ page }) => {
  await giveSkill(kitchenStaff.id, "Grill");
  await page.goto("/#/settings?view=lists");
  await choose(page.getByLabel(/^List/), { label: "Skills" });
  const kitchen = page.getByRole("region", { name: "Kitchen" });
  await expect(kitchen.getByText("Grill")).toBeVisible();
  await page.getByRole("button", { name: "Archive Grill", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Grill archived." })).toBeVisible();
  await page.goto(`/#/staff/${kitchenStaff.id}`);
  const card = skillsCard(page);
  await expect(card.locator(".skill-chip.is-archived")).toHaveText("Grill");
  await editRecord(page, "staff.detail");
  await expect(card.getByRole("button", { name: "Remove Grill" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Add Prep cook" })).toBeVisible();
  await recordHeader(page, "staff.detail").getByRole("button", { name: "Cancel", exact: true }).click();
  await page.goto(`/#/staff/${staffUser.id}`);
  await editRecord(page, "staff.detail");
  await expect(skillsCard(page).getByRole("button", { name: "Add Grill" })).toHaveCount(0);
});

const gala = "c8060000-0000-4000-8000-0000000000a1";
const today = utcToBusinessTime(new Date()).date;
const on = (time: string) => businessTimeToUtc(addLocalDays(today, 3), time);

test("the staffing sheet's picker opens filtered to the Bartender position's skill; Clear shows everyone (FLOW-806 AC1-AC3)", async ({ page }) => {
  await giveSkill(kitchenStaff.id, "Bartending");
  const bartending = await skillId("Bartending");
  await browserDb(async (db) => {
    const [bartender] = await db.select().from(s.listValues)
      .where(and(eq(s.listValues.listKey, "staff_position"), eq(s.listValues.label, "Bartender")));
    await db.insert(s.positionSkills).values({ positionId: bartender.id, skillId: bartending });
    await db.insert(s.events).values({ id: gala, title: "Skills gala", startsAt: on("17:00"), status: "closed" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on("16:00"), endsAt: on("23:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Bartender", department: "bar", assigneeId: null });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staffing/schedule");
  await page.getByRole("button", { name: "Edit the schedule" }).click();
  const row = page.locator(`tr[data-event-id="${gala}"]`);
  await row.getByRole("combobox", { name: "Person", exact: true }).click();
  const popover = page.locator(".person-picker-popover");
  const filter = popover.getByRole("group", { name: "Skill filter" });
  await expect(filter).toContainText("Bartending");
  await expect(popover.getByRole("option", { name: escaped(kitchenStaff.name) })).toBeVisible();
  await expect(popover.getByRole("option", { name: escaped(kitchenStaff.name) })).toContainText("Bartending");
  await expect(popover.getByRole("option", { name: escaped(staffUser.name) })).toHaveCount(0);
  await expectNoCrowding(filter);
  await popover.getByRole("button", { name: "Clear skill filter" }).click();
  await expect(popover.getByRole("option", { name: escaped(staffUser.name) })).toBeVisible();
  // Picking a skill by hand filters again.
  await choose(popover.getByRole("combobox", { name: "Filter by skill" }), "Bartending");
  await expect(popover.getByRole("option", { name: escaped(staffUser.name) })).toHaveCount(0);
  await page.keyboard.press("Escape");
  // 1280×800 with the editor open: the role line holding the picker isn't
  // crowded (the picker itself doesn't open while the editor takes clicks).
  await startEditing(page);
  await expectNoCrowding(row.locator(".sheet-role").first());
});
