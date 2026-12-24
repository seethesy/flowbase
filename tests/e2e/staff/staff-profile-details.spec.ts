import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { editCard, profileCards, saveCard } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Staff profile details: address, drives and has a car, and the directory's
// staff ID, on the real Worker and database, as Admin (the default sign-in) and
// as Part Time Staff.

const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;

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

test("an Admin sets address, drives and has a car; they show after reload, and the directory filters and exports them with the staff ID", async ({ page }) => {
  const id = await addRobin();
  await page.goto(`/#/staff/${id}`);
  await expect(page.getByRole("heading", { name: "Robin Driver" })).toBeVisible();
  await expect(page.getByText("(202) 555-7714", { exact: true }).first()).toBeVisible();
  await editCard(page, profileCards.contact);
  await page.getByLabel("Address", { exact: true }).fill("12 Example Lane\nSpringfield");
  await saveCard(page, profileCards.contact);
  await editCard(page, profileCards.work);
  await choose(page.getByLabel("Drives", { exact: true }), { label: "Yes" });
  await choose(page.getByLabel("Has a Car", { exact: true }), { label: "No" });
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/staff/${id}`) && r.request().method() === "PATCH");
  await saveCard(page, profileCards.work);
  const response = await saved;
  expect(response.ok()).toBeTruthy();
  expect(response.request().postDataJSON()).toMatchObject({ drives: true, hasCar: false });
  await page.reload();
  await expect(page.getByText("12 Example Lane")).toBeVisible();
  await expect(page.getByText("7714", { exact: true })).toHaveCount(0);

  // Filter the directory by Drives and Has a car.
  await page.goto("/#/staff");
  // Each picks any of Yes, No and Not set.
  await choose(page.getByLabel("Drives", { exact: true }), ["yes"]);
  await choose(page.getByLabel("Has a Car", { exact: true }), ["no"]);
  await expect(page.getByText("1 staff", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Robin Driver/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Robin Driver/ })).toContainText("(202) 555-7714");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const lines = (await readFile((await (await download).path())!, "utf8")).replace(/^\ufeff/, "").trimEnd().split("\r\n");
  expect(lines[0]).toContain("Staff ID,Address,Drives,Has a Car");
  expect(lines[1]).toContain("7714");
  expect(lines[1]).toContain("202-555-7714");
  expect(lines[1]).toContain("Yes,No");
});

test("Part Time Staff can't read another person's address or staff ID, but sees drives", async ({ browser }) => {
  const id = await addRobin();
  await browserDb((db) =>
    db.update(s.users).set({ address: "12 Example Lane", drives: true }).where(eq(s.users.id, id)),
  );
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId: partTime.id });
  const response = page.waitForResponse((r) => r.url().endsWith(`/api/staff/${id}`) && r.request().method() === "GET");
  await page.goto(`/#/staff/${id}`);
  const body = await (await response).json();
  expect(body).toMatchObject({ address: null, employeeId: null, drives: true });
  await expect(page.getByRole("heading", { name: "Robin Driver" })).toBeVisible();
  await expect(page.getByText("12 Example Lane")).toHaveCount(0);
  await expect(page.getByText("7714", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
  await context.close();
});
