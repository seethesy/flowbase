import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { editRecord, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// FLOW-407: the staff directory is read-only; every change is made in the
// staff page's in-place Edit mode, on the real Worker and database.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const staffCards = ["staff-skills", "staff-facts", "staff-positions", "staff-proposal", "staff-details", "staff-notes"];

async function addRobin() {
  const [row] = await browserDb((db) =>
    db.insert(s.users).values({
      email: "",
      name: "Robin Driver",
      mobile: "202-555-7714",
      role: "part_time_staff",
      status: "active",
      hasAccount: false,
    }).returning({ id: s.users.id }),
  );
  return row.id;
}
const robinRow = (page: Page) => page.getByRole("row", { name: /Robin Driver/ });
async function findRobin(page: Page) {
  await page.goto("/#/staff");
  // The directory shows 8 rows a page; search so Robin is on the first.
  await page.getByPlaceholder("Search name or email…").fill("Robin");
  await expect(robinRow(page)).toBeVisible();
}

test("no directory cell turns into an input, for Admin or Staff; the row opens the page (AC1)", async ({ page, browser }) => {
  const id = await addRobin();
  await findRobin(page);
  // No cell is an inline editor (FLOW-407): none has the editor's trigger.
  await expect(page.locator("tbody .table-edit-trigger")).toHaveCount(0);
  await robinRow(page).getByRole("cell").last().dblclick();
  await expect(page).toHaveURL(new RegExp(`#/staff/${id}$`));
  await expect(page.locator(".table-edit-input")).toHaveCount(0);

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staffUser.id });
  await other.goto("/#/staff");
  await other.getByPlaceholder("Search name or email…").fill(staffUser.email);
  await expect(other.getByRole("row", { name: new RegExp(staffUser.name.replace(/[()]/g, "\\$&")) })).toBeVisible();
  await expect(other.locator("tbody .table-edit-trigger")).toHaveCount(0);
  await context.close();
});

// FLOW-830: the page's one Edit; Save changes sends one request for every card.
const cardBlock = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
async function savePage(page: Page, staffId: string) {
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/staff/${staffId}`) && r.request().method() === "PATCH");
  await saveRecord(page, "staff.detail");
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  return response.request().postDataJSON() as Record<string, unknown>;
}

test("an Admin changes positions, drives and notes on the staff page; the directory shows them (AC2)", async ({ page }) => {
  const id = await addRobin();
  await page.goto(`/#/staff/${id}`);
  await expect(page.getByRole("heading", { name: "Robin Driver" })).toBeVisible();
  await expectNoCardEdit(page, staffCards);
  await editRecord(page, "staff.detail");
  // Every card is editable at once; none has its own Save.
  await expectNoCardEdit(page, staffCards);
  await page.getByRole("checkbox", { name: "Server", exact: true }).check();
  await choose(page.getByLabel("Drives", { exact: true }), { label: "Yes" });
  await page.getByLabel("Notes", { exact: true }).fill("Great with VIP guests");
  expect(await savePage(page, id)).toMatchObject({ positions: ["Server"], drives: true, notes: "Great with VIP guests" });
  await expect(page.getByText("Great with VIP guests")).toBeVisible();

  await findRobin(page);
  await expect(robinRow(page).locator(".staff-position-chips .badge")).toHaveText(["Server"]);
  const headers = await page.getByRole("columnheader").allTextContents();
  await expect(robinRow(page).getByRole("cell").nth(headers.findIndex((text) => text.trim() === "Drives"))).toHaveText("Yes");
});

test("a Staff user editing their own page changes only their phone, secondary email and SMS consent (AC3)", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/staff/${staffUser.id}`);
  await editRecord(page, "staff.detail");
  await expect(page.getByLabel("Mobile", { exact: true })).toBeVisible();
  await expect(recordHeader(page, "staff.detail").getByRole("textbox", { name: "Staff member name" })).toHaveCount(0);
  for (const label of ["Name", "Address", "Notes", "Drives", "Has a car", "Role", "Account status"])
    await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
  // SMS consent is in the Staff profile card; positions stay read-only checks.
  await expect(cardBlock(page, "staff-positions").getByRole("checkbox", { name: "Server", exact: true })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /Text me work updates/ })).toBeEnabled();
  await page.getByLabel("Mobile", { exact: true }).fill("202-555-0177");
  await page.getByRole("checkbox", { name: /Text me work updates/ }).check();
  const body = await savePage(page, staffUser.id);
  expect(Object.keys(body).sort()).toEqual(["mobile", "secondaryEmail", "smsConsent"]);
  expect(body).toMatchObject({ mobile: "202-555-0177", smsConsent: true });
  await context.close();
});
