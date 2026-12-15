import { and, eq, isNull } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { optionTexts } from "../dropdown";
import { answerDialog } from "../dialog";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The staff page's one Edit (page-wide, as on the client page): the header's
// Edit turns Skills, Employee profile, Staff profile, Details and Notes into
// inputs at once for the Admin, and Save changes saves them together; Status
// beside the name keeps working outside Edit, and Message and Deactivate stay
// under More. A person edits only their own phone, secondary email and work
// texts; a role without Staff directory write sees no Edit. Seed people only.
const pageKey = "staff.detail";
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
const staffCards = ["staff-skills", "staff-facts", "staff-positions", "staff-proposal", "staff-details", "staff-notes"];
const header = (page: Page) => recordHeader(page, pageKey);
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const userRow = async (id: string) => (await browserDb((db) => db.select().from(s.users).where(eq(s.users.id, id))))[0];
const heldSkillNames = (userId: string) => browserDb(async (db) =>
  (await db.select({ name: s.skills.name }).from(s.staffSkills).innerJoin(s.skills, eq(s.skills.id, s.staffSkills.skillId))
    .where(and(eq(s.staffSkills.userId, userId), isNull(s.staffSkills.archivedAt)))).map((row) => row.name));
const escaped = (name: string) => new RegExp(name.replace(/[()]/g, "\\$&"));

test("AC1: Edit makes the five cards editable at once; one Save changes saves a new skill and a changed address", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/staff/${staffUser.id}`);
  await expect(page.getByRole("heading", { name: escaped(staffUser.name), level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual([`${pageKey}.edit`, "record-header.more"]);
  // Message, then Deactivate last, stay under More; Status beside the name.
  expect(await optionTexts(header(page).getByRole("combobox", { name: "More", exact: true }))).toEqual(["Message", "Deactivate"]);
  await expect(header(page).getByRole("combobox", { name: "Status", exact: true })).toBeEnabled();
  await expectNoCardEdit(page, staffCards);

  const writes: string[] = [];
  page.on("request", (request) => {
    if (["PATCH", "PUT"].includes(request.method()) && request.url().includes(`/api/staff/${staffUser.id}`)) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("Staff member · Editing");
  await expect(header(page).getByRole("textbox", { name: "Staff member name" })).toHaveValue(staffUser.name);
  // Every card at once: Skills, Employee profile, Staff profile, Details, Notes.
  await expect(block(page, "staff-skills").getByRole("button", { name: "Add Bartending", exact: true })).toBeVisible();
  await expect(block(page, "staff-facts").getByRole("textbox", { name: "Mobile", exact: true })).toBeVisible();
  await expect(block(page, "staff-positions").getByRole("checkbox", { name: "Server", exact: true })).toBeEnabled();
  await expect(block(page, "staff-details").getByRole("textbox", { name: "Address", exact: true })).toBeVisible();
  await expect(block(page, "staff-notes").getByRole("textbox", { name: "Notes", exact: true })).toBeVisible();
  await expectNoCardEdit(page, staffCards);
  // More stays while editing.
  await expect(header(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();

  await block(page, "staff-skills").getByRole("button", { name: "Add Bartending", exact: true }).click();
  await block(page, "staff-details").getByRole("textbox", { name: "Address", exact: true }).fill("44 Synthetic Row\nSpringfield");
  await saveRecord(page, pageKey);
  expect(writes.sort()).toEqual([`PATCH /api/staff/${staffUser.id}`, `PUT /api/staff/${staffUser.id}/skills`]);
  await expect.poll(async () => (await userRow(staffUser.id)).address).toBe("44 Synthetic Row\nSpringfield");
  expect(await heldSkillNames(staffUser.id)).toEqual(["Bartending"]);
  await expect(block(page, "staff-skills").getByText("Bartending")).toBeVisible();
  await expect(block(page, "staff-details")).toContainText("44 Synthetic Row");
});

test("Save changes names the first field that stops it and keeps every typed value", async ({ page }) => {
  await page.goto(`/#/staff/${staffUser.id}`);
  await editRecord(page, pageKey);
  await block(page, "staff-notes").getByRole("textbox", { name: "Notes", exact: true }).fill("Kept as typed");
  const name = header(page).getByRole("textbox", { name: "Staff member name" });
  await name.fill("");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Name is required." })).toBeVisible();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expectEditing(page, pageKey);
  await expect(block(page, "staff-notes").getByRole("textbox", { name: "Notes", exact: true })).toHaveValue("Kept as typed");
  await name.fill(staffUser.name);
  await saveRecord(page, pageKey);
  await expect.poll(async () => (await userRow(staffUser.id)).notes).toBe("Kept as typed");
});

databaseTest("AC2: a person on their own page edits only their phone, secondary email and work texts", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: kitchenStaff.id });
  await page.goto(`/#/staff/${kitchenStaff.id}`);
  await expect(page.getByRole("heading", { name: escaped(kitchenStaff.name), level: 1 })).toBeVisible();
  await editRecord(page, pageKey);
  await expectNoCardEdit(page, staffCards);
  // The name stays the title; skills, role, positions, details and notes stay values.
  await expect(header(page).getByRole("textbox", { name: "Staff member name" })).toHaveCount(0);
  await expect(block(page, "staff-skills").getByRole("button", { name: /^(Add|Remove) / })).toHaveCount(0);
  await expect(block(page, "staff-positions").getByRole("checkbox", { name: "Server", exact: true })).toBeDisabled();
  for (const label of ["Name", "Address", "Notes", "Drives", "Has a car", "Role", "Account status"])
    await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
  const patches: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().endsWith(`/api/staff/${kitchenStaff.id}`)) patches.push(request.postDataJSON());
  });
  await block(page, "staff-facts").getByRole("textbox", { name: "Mobile", exact: true }).fill("202-555-0188");
  await block(page, "staff-facts").getByRole("textbox", { name: "Secondary email (optional)", exact: true }).fill("kitchen.second@flowbase.example");
  await block(page, "staff-positions").getByRole("checkbox", { name: /Text me work updates/ }).check();
  await saveRecord(page, pageKey);
  await expect.poll(() => patches.length).toBe(1);
  expect(Object.keys(patches[0]).sort()).toEqual(["mobile", "secondaryEmail", "smsConsent"]);
  const row = await userRow(kitchenStaff.id);
  expect(row.secondaryEmail).toBe("kitchen.second@flowbase.example");
  expect(row.smsConsentAt).not.toBeNull();

  // Someone else's page: no Edit for them.
  await page.goto(`/#/staff/${staffUser.id}`);
  await expect(page.getByRole("heading", { name: escaped(staffUser.name), level: 1 })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

databaseTest("AC3: a role without Staff directory write sees no Edit on someone else's page", async ({ browser }) => {
  for (const viewer of [salesManager, partTime]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await mockBrowserAuth(page, { userId: viewer.id });
    await page.goto(`/#/staff/${staffUser.id}`);
    await expect(page.getByRole("heading", { name: escaped(staffUser.name), level: 1 })).toBeVisible();
    await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save changes", exact: true })).toHaveCount(0);
    await expectNoCardEdit(page, staffCards);
    await context.close();
  }
});

test("AC6: with unsaved changes, leaving the page or Cancel asks first", async ({ page }) => {
  await page.goto(`/#/staff/${staffUser.id}`);
  await editRecord(page, pageKey);
  const notes = block(page, "staff-notes").getByRole("textbox", { name: "Notes", exact: true });
  await notes.fill("Not saved yet");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`#/staff/${staffUser.id}$`));
  await expect(notes).toHaveValue("Not saved yet");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await editRecord(page, pageKey);
  await block(page, "staff-skills").getByRole("button", { name: "Add Bartending", exact: true }).click();
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/staff\//);
  expect((await userRow(staffUser.id)).notes).not.toBe("Not saved yet");
  expect(await heldSkillNames(staffUser.id)).toEqual([]);
});

test("the staff page and My profile don't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const cards = ["staff-skills", "staff-facts", "staff-positions", "staff-proposal", "staff-details", "staff-notes"];
  await page.goto(`/#/staff/${staffUser.id}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(header(page));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(header(page));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);

  // My profile has no record header: Edit sits above the cards, at the right.
  await page.goto("/#/profile");
  const bar = page.locator(".staff-profile-actions");
  await bar.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(bar.getByRole("button")).toHaveText(["Cancel", "Save changes"]);
  await expectNoCrowding(bar);
  for (const id of ["staff-facts", "staff-positions"]) await expectNoCrowding(block(page, id));
  await bar.getByRole("button", { name: "Cancel", exact: true }).click();
});
