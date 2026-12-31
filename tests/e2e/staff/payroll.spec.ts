import { test, expect, databaseTest, mockBrowserAuth, type Page } from "../auth-fixture";
import { openCard } from "../cards";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { expectScreenWide } from "../screen-wide";
import { setTime } from "../time-input";
import { approvePayroll } from "../../../worker/records/staff/payroll";
import { formatBusinessDate } from "../../../shared/time";
import {
  admin, card, confirmHours, day, helper, lastPeriod, salesManager, saved, seedHours, seedPaySchedule, seedRate, seedWorkedEvent, server, technical, thisPeriod,
} from "./pay-helpers";

// Compensation › Earnings, Staff Hours and Payroll on the real Worker and database.

const rowOf = (page: Page, name: string) => page.locator("tbody tr").filter({ hasText: name }).first();
const compensationTabs = (page: Page) => page.getByRole("navigation", { name: "Compensation Pages" }).getByRole("link");

test("an Admin corrects several of a person's hours at once", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await seedHours(server.id, [{ date: day.date(-3), start: "09:00", end: "17:30" }, { date: day.date(-2), start: "09:00", end: "12:00" }]);
  await seedWorkedEvent([{ userId: helper.id, position: "Server" }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/compensation/staff-hours");
  await expect(page.getByRole("heading", { name: "Staff Hours", level: 1 })).toBeVisible();
  await expect(page.getByTestId("staff-hours-totals")).toContainText("11.50");
  // Someone who confirmed nothing yet is listed as well.
  await expect(rowOf(page, helper.name)).toContainText("Not Submitted");

  await page.getByRole("button", { name: `${server.name}'s Hours`, exact: true }).click();
  const person = page.locator(".pay-open");
  const rows = person.locator("tr[data-row]");
  await expect(rows).toHaveCount(2);
  await expectNoCrowding(person);
  await setTime(rows.nth(0), await rows.nth(0).getByRole("group", { name: / Out$/ }).getAttribute("aria-label") ?? "", "17:00");
  await expect(rows.nth(0)).toContainText("8.00");
  await rows.nth(1).getByRole("button", { name: /^Delete / }).click();
  await expect(rows.nth(1)).toContainText("Deleted once saved");
  const done = saved(page, /\/api\/staff-hours\/save$/);
  await person.getByRole("button", { name: "Save", exact: true }).click();
  await done;
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId("staff-hours-totals")).toContainText("8.00");
  await expect(rows).toContainText("changed Out from 5:30 PM");
});

test("an Admin approves a pay period's payroll once its rates are set, and opens it again with a reason", async ({ page }) => {
  await seedPaySchedule();
  await seedHours(server.id, [{ date: lastPeriod, start: "09:00", end: "17:30" }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/compensation/payroll?period=${lastPeriod}`);
  await expect(page.getByRole("heading", { name: "Payroll", level: 1 })).toBeVisible();
  const approve = page.getByRole("button", { name: "Approve Payroll", exact: true });
  await approve.click();
  const dialog = page.getByRole("dialog", { name: "Approve Payroll" });
  await expect(dialog.getByTestId("missing-rates")).toContainText(`Server (${server.name})`);
  await expect(dialog.getByRole("button", { name: "Approve Payroll" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Go Back" }).click();

  await seedRate("Server", 2000);
  await page.reload();
  await expect(page.getByTestId("staff-pay-totals")).toContainText("$170.00");
  await approve.click();
  await expect(dialog).toContainText(`This approves $170.00 before taxes, with a paycheck date of ${formatBusinessDate(day.date(-2))}.`);
  let done = saved(page, /\/api\/payroll\/approve$/);
  await dialog.getByRole("button", { name: "Approve Payroll" }).click();
  await done;
  await expect(page.getByTestId("payroll-approved")).toContainText("Approved by Test Admin");
  await expect(approve).toHaveCount(0);

  await page.getByRole("button", { name: "Reopen", exact: true }).click();
  await page.getByRole("alertdialog").getByLabel("Reason").fill("Forgot an hour");
  done = saved(page, /\/api\/payroll\/reopen$/);
  await answerDialog(page, "Reopen");
  await done;
  await expect(approve).toBeVisible();
  await expect(page.getByTestId("payroll-approved")).toHaveCount(0);
});

test("each page fits 1280px with the editor open, and a phone", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await seedRate("Bartender", 2700);
  await seedHours(server.id, [{ date: thisPeriod, start: "09:00", end: "17:30" }, { date: day.date(-2), start: "16:00", end: "23:30", position: "Bartender" }]);
  await seedWorkedEvent([{ userId: helper.id, position: "Server" }]);
  await confirmHours(helper, { start: "14:00", end: "22:00", position: "Server" });
  // `swipes`: the block ids of the cards that are in a carousel on a phone.
  const pages: { path: string; cards: string[]; swipes?: string[] }[] = [
    { path: "hours", cards: ["Approve Hours", "Time"] },
    { path: "earnings", cards: ["This Pay Period", "Past Paychecks"], swipes: ["this-period", "past-paychecks"] },
    { path: "staff-hours", cards: ["Staff"] },
    { path: "payroll", cards: ["Staff Pay", "Pay Exceptions"] },
  ];
  for (const { path, cards, swipes } of pages) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/#/compensation/${path}`);
    for (const name of cards) await expect(card(page, name)).toBeVisible();
    await startEditing(page);
    await expectNoCrowding(page.locator(".fixed-page-header"));
    for (const name of cards) await expectNoCrowding(card(page, name));
    await cancelEditing(page);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const [index, name] of cards.entries()) {
      if (swipes) await openCard(page, swipes[index]);
      await expectNoCrowding(card(page, name));
    }
    await expectScreenWide(page);
  }
});

test("the old Payroll address opens it under Compensation", async ({ page }) => {
  await page.goto("/#/staffing/payroll");
  await expect(page).toHaveURL(/#\/compensation\/payroll$/);
  await expect(compensationTabs(page)).toHaveText(["Hours", "Earnings", "Staff Hours", "Payroll"]);
  await expect(compensationTabs(page).filter({ hasText: "Payroll" })).toHaveAttribute("aria-current", "page");
});

databaseTest("Staff see their own earnings and paychecks on a phone", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await seedHours(server.id, [{ date: lastPeriod, start: "09:00", end: "17:30" }, { date: day.date(-2), start: "09:00", end: "12:00" }]);
  await browserDb((db) => approvePayroll(db, admin, { period: lastPeriod, leaveOut: false }));
  await mockBrowserAuth(page, { userId: server.id });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/compensation/earnings");
  await expect(page.getByTestId("this-period")).toContainText("$60.00");
  await openCard(page, "past-paychecks");
  const past = card(page, "Past Paychecks");
  await expect(past).toContainText(formatBusinessDate(day.date(-2)));
  await expect(past).toContainText("$170.00");
  await expectScreenWide(page);
});

for (const { role, id } of [salesManager, technical])
  databaseTest(`people with the ${role} role have Hours and Earnings, and nobody else's pay`, async ({ page }) => {
    await mockBrowserAuth(page, { userId: id });
    await page.goto("/#/compensation/hours");
    await expect(compensationTabs(page)).toHaveText(["Hours", "Earnings"]);
    await page.goto("/#/compensation/payroll");
    await expect(page.getByText("You don't have access to payroll.")).toBeVisible();
    await page.goto("/#/compensation/staff-hours");
    await expect(page.getByText("You don't have access to staff hours.")).toBeVisible();
    const staffResponse = page.waitForResponse((response) => /\/api\/staff(\?|$)/.test(response.url()) && response.request().method() === "GET");
    await page.goto("/#/staff");
    expect(await (await staffResponse).text()).not.toMatch(/payType|payRate/);
  });
