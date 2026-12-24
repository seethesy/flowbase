import { and, eq, isNull } from "drizzle-orm";
import type { Locator, Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { choose, optionTexts } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { block, cardPencil, editCard, profileCards, recordHeader, saveCard } from "../record-page";

// A person's profile: a header with who they are, then cards that are each
// changed on their own with the pencil in their heading, one at a time. The same
// on a colleague's page and on Settings › Profile. Seed people only.
const pageKey = "staff.detail";
const { contact, work, proposals } = profileCards;
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const kitchenStaff = seedUsers.find((user) => user.role === "kitchen_staff")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
const header = (page: Page) => recordHeader(page, pageKey);
const ownHeader = (page: Page) => recordHeader(page, "notifications.settings");
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const box = (page: Page, id: string, name: string) => block(page, id).getByRole("textbox", { name, exact: true });
const userRow = async (id: string) => (await browserDb((db) => db.select().from(s.users).where(eq(s.users.id, id))))[0];
const heldSkillNames = (userId: string) => browserDb(async (db) =>
  (await db.select({ name: s.skills.name }).from(s.staffSkills).innerJoin(s.skills, eq(s.skills.id, s.staffSkills.skillId))
    .where(and(eq(s.staffSkills.userId, userId), isNull(s.staffSkills.archivedAt)))).map((row) => row.name));
const escaped = (name: string) => new RegExp(name.replace(/[()]/g, "\\$&"));
async function openProfile(page: Page, person: { id: string; name: string }) {
  await page.goto(`/#/staff/${person.id}`);
  await expect(page.getByRole("heading", { name: escaped(person.name), level: 1 })).toBeVisible();
  await expect(block(page, contact)).toBeVisible();
}
const topsOf = (locators: Locator[]) => Promise.all(locators.map(async (each) => (await each.boundingBox())!.y));

test("the header says who the person is; positions, skills and drives are on Work, phone and email on Contact, and there is no At a glance", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openProfile(page, staffUser);
  await expect(header(page).locator('[data-staff-role="staff"]')).toBeVisible();
  await expect(header(page).getByRole("combobox", { name: "Status", exact: true })).toHaveText("Active");
  await expect(page.locator(".at-a-glance")).toHaveCount(0);
  for (const label of ["Phone", "Email"]) await expect(block(page, contact).locator(".field-label").filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
  for (const label of ["Positions", "Skills", "Drives"]) await expect(block(page, work).locator(".field-label").filter({ hasText: new RegExp(`^${label}$`) })).toHaveCount(1);
  // Message, then Deactivate last, are under More; no Edit for the whole page.
  expect(await optionTexts(header(page).getByRole("combobox", { name: "More", exact: true }))).toEqual(["Message", "Deactivate"]);
  await expect(header(page).getByRole("button", { name: /^Edit/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

  // The person's own, on Settings › Profile, has the same cards and header.
  await page.goto("/#/settings?tab=profile");
  await expect(ownHeader(page).getByRole("heading", { level: 1 })).toHaveText("Test Admin");
  await expect(ownHeader(page).locator('[data-staff-role="admin"]')).toBeVisible();
  await expect(ownHeader(page).locator('[data-staff-status="active"]')).toBeVisible();
  await expect(block(page, contact)).toContainText(signedInUser.email);
  await expect(block(page, work)).toContainText("Positions");
  await expect(page.locator(".at-a-glance")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
});

test("Edit on Contact turns only Contact into a form, and a new phone shows at once and after a reload", async ({ page }) => {
  await openProfile(page, staffUser);
  await editCard(page, contact);
  await expect(box(page, contact, "Phone")).toBeVisible();
  // The other cards stay as they read.
  for (const id of [work, proposals]) {
    await expect(block(page, id).locator("input, textarea, [role='combobox']")).toHaveCount(0);
    await expect(cardPencil(page, id)).toBeVisible();
  }
  await box(page, contact, "Phone").fill("202-555-0163");
  await saveCard(page, contact);
  await expect(page.locator(".app-toast")).toContainText("Contact saved");
  await expect(block(page, contact)).toContainText("(202) 555-0163");
  await page.reload();
  await expect(block(page, contact)).toContainText("(202) 555-0163");
});

test("with unsaved changes on Contact, Edit on Work asks before discarding, and so does leaving the page", async ({ page }) => {
  await openProfile(page, staffUser);
  await editCard(page, contact);
  await box(page, contact, "Address").fill("Not saved yet");
  await cardPencil(page, work).click();
  await answerDialog(page, "Keep editing");
  await expect(box(page, contact, "Address")).toHaveValue("Not saved yet");
  await expect(cardPencil(page, work)).toBeVisible();
  await sidebarLink(page).click();
  await answerDialog(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`#/staff/${staffUser.id}$`));

  await cardPencil(page, work).click();
  await answerDialog(page, "Discard");
  await expect(block(page, work).getByRole("checkbox", { name: "Server", exact: true })).toBeVisible();
  await expect(cardPencil(page, contact)).toBeVisible();
  await expect(page.getByText("Not saved yet")).toHaveCount(0);
  // Nothing typed on Work, so Contact opens without asking.
  await editCard(page, contact);
  await expect(cardPencil(page, work)).toBeVisible();
  expect((await userRow(staffUser.id)).address).not.toBe("Not saved yet");
});

test("an Admin changes a colleague's Work card: positions, drives and skills in one Save", async ({ page }) => {
  await openProfile(page, staffUser);
  await editCard(page, work);
  await block(page, work).getByRole("checkbox", { name: "Server", exact: true }).check();
  await choose(block(page, work).getByLabel("Drives", { exact: true }), { label: "Yes" });
  await block(page, work).getByRole("button", { name: "Add Bartending", exact: true }).click();
  const writes: string[] = [];
  page.on("request", (request) => {
    if (["PATCH", "PUT"].includes(request.method()) && request.url().includes(`/api/staff/${staffUser.id}`)) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  await saveCard(page, work);
  expect(writes.sort()).toEqual([`PATCH /api/staff/${staffUser.id}`, `PUT /api/staff/${staffUser.id}/skills`]);
  await expect(block(page, work).locator(".staff-position-chips .badge")).toHaveText(["Server"]);
  await expect(block(page, work).getByText("Bartending")).toBeVisible();
  expect(await heldSkillNames(staffUser.id)).toEqual(["Bartending"]);
  expect(await userRow(staffUser.id)).toMatchObject({ positions: ["Server"], drives: true });
});

test("Save names the field that stops it on its card and keeps every typed value", async ({ page }) => {
  await openProfile(page, staffUser);
  await editCard(page, contact);
  await box(page, contact, "Address").fill("44 Synthetic Row");
  await box(page, contact, "Name").fill("");
  await block(page, contact).getByRole("button", { name: "Save", exact: true }).click();
  await expect(block(page, contact).getByRole("alert")).toContainText("Name is required.");
  await expect(box(page, contact, "Name")).toHaveAttribute("aria-invalid", "true");
  await expect(box(page, contact, "Address")).toHaveValue("44 Synthetic Row");
  // A name the server refuses is marked the same way.
  await box(page, contact, "Name").fill(kitchenStaff.name);
  await block(page, contact).getByRole("button", { name: "Save", exact: true }).click();
  await expect(block(page, contact).getByRole("alert")).toContainText(`Another staff member is named ${kitchenStaff.name}`);
  await expect(box(page, contact, "Name")).toHaveAttribute("aria-invalid", "true");
  await box(page, contact, "Name").fill("Jordan Example");
  await saveCard(page, contact);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jordan Example");
  await expect(block(page, contact)).toContainText("44 Synthetic Row");
});

test("the staff ID is nowhere on a profile, for an Admin or the person, reading or editing", async ({ page, browser }) => {
  await browserDb((db) => db.update(s.users).set({ mobile: "202-555-7714" }).where(eq(s.users.id, staffUser.id)));
  const context = await browser.newContext();
  const own = await context.newPage();
  await mockBrowserAuth(own, { userId: staffUser.id });
  for (const [viewer, address] of [[page, `/#/staff/${staffUser.id}`], [own, `/#/staff/${staffUser.id}`], [own, "/#/settings?tab=profile"]] as const) {
    await viewer.goto(address);
    await expect(block(viewer, contact)).toContainText("(202) 555-7714");
    for (const editing of [false, true]) {
      if (editing) await editCard(viewer, contact);
      await expect(viewer.getByText("Staff ID")).toHaveCount(0);
      await expect(viewer.getByText("7714", { exact: true })).toHaveCount(0);
    }
  }
  await context.close();
});

databaseTest("a person changes only their own phone, secondary email and work texts, and reads why the rest isn't theirs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: kitchenStaff.id });
  await page.goto("/#/settings?tab=profile");
  await expect(cardPencil(page, contact)).toBeVisible();
  await expect(cardPencil(page, work)).toHaveCount(0);
  await editCard(page, contact);
  for (const label of ["Name", "Address", "Email"]) await expect(box(page, contact, label)).toHaveCount(0);
  await expect(block(page, contact).locator(".info-item").filter({ hasText: kitchenStaff.email })).toContainText("Changed by an Admin");
  const patches: Record<string, unknown>[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().endsWith(`/api/staff/${kitchenStaff.id}`)) patches.push(request.postDataJSON());
  });
  await box(page, contact, "Phone").fill("202-555-0188");
  await box(page, contact, "Secondary email").fill("kitchen.second@flowbase.example");
  await block(page, contact).getByRole("checkbox", { name: /Text me work updates/ }).check();
  await saveCard(page, contact);
  expect(patches.map((patch) => Object.keys(patch).sort())).toEqual([["mobile", "secondaryEmail", "smsConsent"]]);
  const row = await userRow(kitchenStaff.id);
  expect(row.secondaryEmail).toBe("kitchen.second@flowbase.example");
  expect(row.smsConsentAt).not.toBeNull();

  // Someone else's page: the same cards, none of them theirs to change.
  await openProfile(page, staffUser);
  for (const id of [contact, work, proposals]) await expect(cardPencil(page, id)).toHaveCount(0);
});

databaseTest("a role without Staff directory write changes nothing on someone else's page", async ({ browser }) => {
  for (const viewer of [salesManager, partTime]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await mockBrowserAuth(page, { userId: viewer.id });
    await openProfile(page, staffUser);
    for (const id of [contact, work, proposals]) await expect(cardPencil(page, id)).toHaveCount(0);
    await context.close();
  }
});

test("a profile doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const [address, heading] of [[`/#/staff/${staffUser.id}`, header(page)], ["/#/settings?tab=profile", ownHeader(page)]] as const) {
    await page.goto(address);
    await expect(block(page, contact)).toBeVisible();
    for (const id of [contact, work, proposals]) {
      await editCard(page, id);
      await expectNoCrowding(block(page, id));
      await block(page, id).getByRole("button", { name: "Cancel", exact: true }).click();
    }
    await startEditing(page);
    await expectNoCrowding(heading);
    for (const id of [contact, work, proposals]) await expectNoCrowding(block(page, id));
    await cancelEditing(page);
  }
});

test("on a phone the cards stack in order: Contact, Work, Availability, then the others", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/settings?tab=profile");
  const order = [contact, work, "staff-availability", "completed-tasks", "staff-notes", proposals].map((id) => block(page, id));
  for (const card of order) await expect(card).toBeVisible();
  const tops = await topsOf(order);
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  const lefts = await Promise.all(order.map(async (each) => Math.round((await each.boundingBox())!.x)));
  expect(new Set(lefts).size).toBe(1);
  await editCard(page, contact);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
