import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { block, cardPencil, editCard, profileCards, saveCard } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// The staff directory is read-only; every change is made on the person's
// profile, a card at a time, on the real Worker and database.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const { contact, work } = profileCards;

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

test("no directory cell turns into an input, for Admin or Staff; the row opens the page", async ({ page, browser }) => {
  const id = await addRobin();
  await findRobin(page);
  // No cell is an inline editor: none has the editor's trigger.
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

// A card's Save sends that card's fields.
async function savedFields(page: Page, card: string, staffId: string) {
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/staff/${staffId}`) && r.request().method() === "PATCH");
  await saveCard(page, card);
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  return response.request().postDataJSON() as Record<string, unknown>;
}

test("an Admin changes positions and drives on the staff page; the directory shows them", async ({ page }) => {
  const id = await addRobin();
  await page.goto(`/#/staff/${id}`);
  await expect(page.getByRole("heading", { name: "Robin Driver" })).toBeVisible();
  await editCard(page, work);
  await page.getByRole("checkbox", { name: "Server", exact: true }).check();
  await choose(page.getByLabel("Drives", { exact: true }), { label: "Yes" });
  expect(await savedFields(page, work, id)).toEqual({ positions: ["Server"], drives: true, hasCar: null });

  await findRobin(page);
  await expect(robinRow(page).locator(".staff-position-chips .badge")).toHaveText(["Server"]);
  const headers = await page.getByRole("columnheader").allTextContents();
  await expect(robinRow(page).getByRole("cell").nth(headers.findIndex((text) => text.trim() === "Drives"))).toHaveText("Yes");
});

test("a Staff user editing their own page changes only their phone, secondary email and SMS consent", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: staffUser.id });
  await page.goto(`/#/staff/${staffUser.id}`);
  await editCard(page, contact);
  for (const label of ["Name", "Address", "Drives", "Has a car", "Role"])
    await expect(block(page, contact).getByLabel(label, { exact: true })).toHaveCount(0);
  await expect(cardPencil(page, work)).toHaveCount(0);
  await page.getByLabel("Phone", { exact: true }).fill("202-555-0177");
  await page.getByRole("checkbox", { name: /Text me work updates/ }).check();
  const body = await savedFields(page, contact, staffUser.id);
  expect(Object.keys(body).sort()).toEqual(["mobile", "secondaryEmail", "smsConsent"]);
  expect(body).toMatchObject({ mobile: "202-555-0177", smsConsent: true });
  await context.close();
});
