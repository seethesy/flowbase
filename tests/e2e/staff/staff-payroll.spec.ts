import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// The staff directory and staff without accounts on the real Worker and
// database: as Admin (the default sign-in), Technical and Sales Manager.

const technical = seedUsers.find((user) => user.role === "technical")!;
const salesManager = seedUsers.find((user) => user.role === "sales_manager")!;

async function asUser(browser: import("@playwright/test").Browser, userId: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId });
  return { page, close: () => context.close() };
}
const headers = async (page: Page) =>
  (await page.locator("thead th").allTextContents()).map((text) => text.replace(/[↑↓]/g, "").trim()).filter(Boolean);

test("the directory shows Name, Positions, Role, Phone, Email and Status, and a row click opens the profile", async ({ page }) => {
  const [server] = seedUsers.filter((user) => user.role === "staff");
  await browserDb((db) => db.update(s.users).set({ positions: ["Server"] }).where(eq(s.users.id, server.id)));
  await page.goto("/#/staff");
  await expect(page.getByRole("columnheader", { name: "Name" })).toBeVisible();
  expect(await headers(page)).toEqual(["Name", "Positions", "Skills", "Role", "Phone", "Email", "Status", "Staff ID", "Address", "Drives", "Has a Car"]);
  await expect(page.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  const row = page.getByRole("row", { name: new RegExp(server.name.replace(/[()]/g, "\\$&")) });
  // Positions show as chips; the Part-time Staff role is listed too.
  await expect(row.locator(".staff-position-chips .badge")).toHaveText(["Server"]);
  await expect(page.getByRole("row", { name: /Part Time Staff/ }).first()).toBeVisible();
  // Clicking anywhere on the row (here, the Status cell) opens the profile.
  await row.getByRole("cell").nth((await headers(page)).indexOf("Status")).click();
  await expect(page).toHaveURL(new RegExp(`#/staff/${server.id}$`));
});

test("an Admin adds a staff member without an account: no email and a blank role", async ({ page }) => {
  await page.goto("/#/company-settings/staff");
  await page.getByRole("button", { name: "Create Staff", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("Name", { exact: true }).fill("Robin Runner");
  await drawer.getByLabel("Phone Number", { exact: true }).fill("2025550142");
  const created = page.waitForResponse((response) => response.url().endsWith("/api/staff") && response.request().method() === "POST");
  await drawer.getByRole("button", { name: "Create Staff", exact: true }).click();
  expect((await created).status()).toBe(201);
  // The toast's Open is their page.
  await page.locator(".app-toast").getByRole("link", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: "Robin Runner" })).toBeVisible();
  await expect(page.getByText("No Flowbase account").first()).toBeVisible();
  await page.goto("/#/staff");
  // The directory shows 8 rows a page; search so Robin is on the first.
  await page.getByPlaceholder("Search name or email…").fill("Robin");
  const row = page.getByRole("row", { name: /Robin Runner/ });
  await expect(row).toBeVisible();
  const cells = row.getByRole("cell");
  const index = (await headers(page)).indexOf("Role");
  await expect(cells.nth(index)).toHaveText("");
  // The Role filter (Admin and Technical) finds people without an account.
  await choose(page.getByLabel("Role", { exact: true }), { label: "No account" });
  await expect(page.getByText("1 staff", { exact: true })).toBeVisible();
});

test("Technical sees the Role column; a Sales Manager doesn't", async ({ browser }) => {
  const tech = await asUser(browser, technical.id);
  await tech.page.goto("/#/staff");
  await expect(tech.page.getByRole("columnheader", { name: "Role" })).toBeVisible();
  await tech.close();

  const manager = await asUser(browser, salesManager.id);
  await manager.page.goto("/#/staff");
  await expect(manager.page.getByRole("columnheader", { name: "Name" })).toBeVisible();
  await expect(manager.page.getByRole("columnheader", { name: "Role" })).toHaveCount(0);
  await expect(manager.page.getByLabel("Role", { exact: true })).toHaveCount(0);
  await manager.close();
});
