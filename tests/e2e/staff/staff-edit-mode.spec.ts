import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// The staff directory is read-only; every change is made in the
// staff page's in-place Edit mode, on the real Worker and database.
const staffUser = seedUsers.find((user) => user.role === "staff")!;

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

// Each card has its own Edit; Save sends one request for that card.
const cardBlock = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
async function saveCard(page: Page, id: string, staffId: string) {
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/staff/${staffId}`) && r.request().method() === "PATCH");
  await cardBlock(page, id).getByRole("button", { name: "Save", exact: true }).click();
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  await expect(cardBlock(page, id).getByRole("button", { name: "Edit", exact: true }).first()).toBeVisible();
  return response.request().postDataJSON() as Record<string, unknown>;
}

test("an Admin changes positions, drives and notes on the staff page; the directory shows them", async ({ page }) => {
  const id = await addRobin();
  await page.goto(`/#/staff/${id}`);
  await expect(page.getByRole("heading", { name: "Robin Driver" })).toBeVisible();
  // No page-wide Edit: positions in the Staff profile card.
  await expect(page.locator(".page-heading").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await cardBlock(page, "staff-positions").getByRole("button", { name: "Edit", exact: true }).click();
  // Only that card is a form.
  await expect(cardBlock(page, "staff-details").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Server", exact: true }).check();
  expect(await saveCard(page, "staff-positions", id)).toMatchObject({ positions: ["Server"] });
  await cardBlock(page, "staff-details").getByRole("button", { name: "Edit", exact: true }).click();
  await choose(page.getByLabel("Drives", { exact: true }), { label: "Yes" });
  expect(await saveCard(page, "staff-details", id)).toMatchObject({ drives: true });
  await cardBlock(page, "staff-notes").getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Notes", { exact: true }).fill("Great with VIP guests");
  expect(await saveCard(page, "staff-notes", id)).toMatchObject({ notes: "Great with VIP guests" });
  await expect(page.getByText("Great with VIP guests")).toBeVisible();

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
  // Their own Details and Notes cards have no Edit.
  await expect(cardBlock(page, "staff-details").getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await cardBlock(page, "staff-facts").getByRole("button", { name: "Edit", exact: true }).first().click();
  await expect(page.getByLabel("Mobile", { exact: true })).toBeVisible();
  for (const label of ["Name", "Address", "Notes", "Drives", "Has a car", "Role", "Account status"])
    await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
  await page.getByLabel("Mobile", { exact: true }).fill("202-555-0177");
  expect(Object.keys(await saveCard(page, "staff-facts", staffUser.id)).sort()).toEqual(["mobile", "secondaryEmail", "smsConsent"]);

  // SMS consent is in the Staff profile card; positions stay read-only checks.
  await cardBlock(page, "staff-positions").getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Server", exact: true })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /Text me work updates/ })).toBeEnabled();
  await page.getByRole("checkbox", { name: /Text me work updates/ }).check();
  expect(await saveCard(page, "staff-positions", staffUser.id)).toMatchObject({ smsConsent: true });
  await context.close();
});
