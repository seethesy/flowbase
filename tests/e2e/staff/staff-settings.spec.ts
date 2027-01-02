import { choose, optionTexts } from "../dropdown";
import { chooseList } from "../lists";
import { readFile } from "node:fs/promises";
import { eq, inArray } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEvent, editEvent } from "../event-page";
import { openEventWithRecordCard } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Staff directory, business settings and CSV export
// on the real Worker and database, signed in as the seeded Admin.

test("filters the staff directory by position and exports the filtered list", async ({
  page,
}) => {
  const [server, inactiveServer, driver] = [seedUsers[1], seedUsers[3], seedUsers[5]];
  await browserDb(async (db) => {
    await db
      .update(s.users)
      .set({ positions: ["Server"] })
      .where(eq(s.users.id, server.id));
    await db
      .update(s.users)
      .set({ positions: ["Server", "Driver"], status: "deactivated" })
      .where(eq(s.users.id, inactiveServer.id));
    await db
      .update(s.users)
      .set({ positions: ["Driver"] })
      .where(inArray(s.users.id, [driver.id]));
  });
  await page.goto("/#/staff");
  await expect(
    page.getByText(`${seedUsers.length - 1} staff`, { exact: true }),
  ).toBeVisible();
  await choose(page.getByLabel("Position", { exact: true }), ["Server"]);
  await expect(page.getByText("1 staff", { exact: true })).toBeVisible();
  await page.getByLabel("Show Inactive").check();
  await expect(page.getByText("2 staff", { exact: true })).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^staff-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = (await readFile((await file.path())!, "utf8"))
    .replace(/^\ufeff/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines[0]).toBe("Name,Positions,Skills,Role,Phone,Email,Status,Staff ID,Address,Drives,Has a Car");
  expect(lines).toHaveLength(3);
  expect(lines.join("\n")).toContain(server.email);
  expect(lines.join("\n")).toContain(inactiveServer.email);
  expect(lines.join("\n")).toContain("Server; Driver");
  expect(lines.join("\n")).not.toContain(driver.email);
});

// The New event form has no list fields, so the list is checked where its field
// is edited: a card an Admin added to the event page, in the page's Edit.
test("a list value Admin adds in Settings is offered in the event page's Edit, and archiving removes it", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/company-settings/setup?tab=lists");
  await chooseList(page, "Service Types");
  await page.getByLabel("Add to Service Types").fill("Drop-off");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Drop-off added.", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Service Types" }).getByText("Drop-off"),
  ).toBeVisible();

  await openEventWithRecordCard(page, fallGala().id, "Service", ["serviceType"]);
  await editEvent(page);
  await expect.poll(() => optionTexts(page.getByRole("combobox", { name: "Service Type", exact: true }))).toEqual(["—", "Full Service", "Drop-off"]);
  await cancelEvent(page);

  await page.goto("/#/company-settings/setup?tab=lists");
  await chooseList(page, "Service Types");
  await page
    .getByRole("list", { name: "Service Types" })
    .getByRole("listitem")
    .filter({ hasText: "Drop-off" })
    .getByRole("button", { name: "Archive" })
    .click();
  await expect(page.getByText("Drop-off archived.", { exact: true })).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await editEvent(page);
  await expect.poll(() => optionTexts(page.getByRole("combobox", { name: "Service Type", exact: true }))).toEqual(["—", "Full Service"]);
});
