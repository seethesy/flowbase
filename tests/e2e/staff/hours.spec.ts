import { test, expect, type Page } from "../auth-fixture";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { expectScreenWide } from "../screen-wide";
import { setTime, shownTime } from "../time-input";
import { card, confirmHours, day, helper, saved, seedPaySchedule, seedRate, seedWorkedEvent, server } from "./pay-helpers";
import { formatBusinessWeekdayDate, withoutYear } from "../../../shared/time";

// Compensation › Hours on the real Worker and database, signed in as Staff: their
// own time, the hours of an event that is over, and approving a team's.

test.use({ signInAs: "staff" });
const yesterday = withoutYear(formatBusinessWeekdayDate(day.date(-1)));
const open = async (page: Page) => {
  await page.goto("/#/compensation/hours");
  await expect(page.getByRole("heading", { name: "Hours", level: 1 })).toBeVisible();
};

test("someone adds their time in the table, corrects it and sends it", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const line = page.getByRole("group", { name: "New Time", exact: true });
  await line.getByLabel("Date", { exact: true }).fill(day.date(-1));
  await choose(line.getByRole("combobox", { name: "Position", exact: true }), { label: "Server" });
  await setTime(line, "In", "14:00");
  await setTime(line, "Out", "22:30");
  // The hours and the rate show before anything is saved.
  await expect(line.getByTestId("typed-hours")).toHaveText("8.50");
  await expect(line.locator(".rate-chip")).toHaveText("$20.00");
  let done = saved(page, /\/api\/hours$/);
  await line.getByRole("button", { name: "Add", exact: true }).click();
  await done;
  const row = page.getByTestId("time-table").locator("tr[data-row]");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(yesterday);
  await expect(row).toContainText("8.50");
  await expect(row).toContainText("Not Submitted");
  await expect(page.getByTestId("hours-totals")).toContainText("8.50");

  // The line keeps the day. Time over that row is refused, naming it.
  await setTime(line, "In", "22:00");
  await setTime(line, "Out", "23:00");
  await line.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: /This overlaps 2:00 PM to 10:30 PM/ })).toBeVisible();

  await row.getByRole("button", { name: `Edit ${yesterday}, 2:00 PM – 10:30 PM` }).click();
  const form = page.getByRole("dialog", { name: "Edit Time" });
  await setTime(form, "Out", "23:00");
  done = saved(page, /\/api\/hours\//, "PATCH");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await done;
  await expect(form).toHaveCount(0);
  await expect(row).toContainText("9.00");

  done = saved(page, /\/api\/hours\/submit$/);
  const submit = page.getByRole("button", { name: "Submit Hours" });
  await submit.click();
  await done;
  await expect(row.locator(".status-pill")).toHaveText("Submitted");
  await expect(submit).toBeDisabled();
  await page.reload();
  await expect(row.locator(".status-pill")).toHaveText("Submitted");
});

test("on a phone someone confirms an event's hours, adds more and sends them", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await seedWorkedEvent([{ userId: server.id, position: "Server" }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const confirm = card(page, "Confirm Your Event Hours");
  await expect(confirm).toContainText("Harbor gala");
  await expect(confirm).toContainText("Scheduled 2:00 PM – 11:00 PM");
  expect(await shownTime(confirm, "Out")).toBe("11:00 PM");
  await setTime(confirm, "Out", "22:00");
  await expect(confirm.getByTestId("typed-hours")).toHaveText("8.00");
  await expectNoCrowding(confirm);
  let done = saved(page, /\/confirm$/);
  await confirm.getByRole("button", { name: "Confirm", exact: true }).click();
  await done;
  await expect(confirm).toHaveCount(0);
  const time = card(page, "Time");
  await expect(time.locator("li[data-row]")).toHaveCount(1);
  await expect(time.locator("li[data-row]")).toContainText("2:00 PM – 10:00 PM");

  await time.getByRole("button", { name: "Add Time" }).click();
  const form = page.getByRole("dialog", { name: "New Time" });
  await form.getByLabel("Date", { exact: true }).fill(day.date(-2));
  await choose(form.getByRole("combobox", { name: "Position", exact: true }), { label: "Server" });
  await setTime(form, "In", "09:00");
  await setTime(form, "Out", "12:15");
  await expectNoCrowding(form);
  done = saved(page, /\/api\/hours$/);
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await done;
  await expect(form).toHaveCount(0);
  await expect(time.locator("li[data-row]")).toHaveCount(2);
  await expectNoCrowding(time);
  await expectScreenWide(page);
  done = saved(page, /\/api\/hours\/submit$/);
  await page.getByRole("button", { name: "Submit Hours" }).click();
  await done;
  await expect(time.locator("li[data-row] .status-pill").filter({ hasText: "Not Submitted" })).toHaveCount(0);
});

test("sending hours asks first while an event still waits for its own", async ({ page }) => {
  await seedPaySchedule();
  await seedWorkedEvent([{ userId: server.id, position: "Server" }]);
  await open(page);
  const line = page.getByRole("group", { name: "New Time", exact: true });
  await line.getByLabel("Date", { exact: true }).fill(day.date(-2));
  await choose(line.getByRole("combobox", { name: "Position", exact: true }), { label: "Server" });
  await setTime(line, "In", "09:00");
  await setTime(line, "Out", "12:00");
  await line.getByRole("button", { name: "Add", exact: true }).click();
  const row = page.getByTestId("time-table").locator("tr[data-row]");
  await expect(row).toHaveCount(1);
  await page.getByRole("button", { name: "Submit Hours" }).click();
  await expect(page.getByRole("alertdialog")).toContainText(`Harbor gala, ${yesterday}`);
  const done = saved(page, /\/api\/hours\/submit$/);
  await answerDialog(page, "Send the Rest");
  await done;
  await expect(row.locator(".status-pill")).toHaveText("Submitted");
  // Its card says it didn't happen.
  await card(page, "Confirm Your Event Hours").getByRole("button", { name: "I Didn't Work This Event" }).click();
  await answerDialog(page, "I Didn't Work This Event");
  await expect(card(page, "Confirm Your Event Hours")).toHaveCount(0);
});

test("a captain approves their team's hours without seeing a rate", async ({ page }) => {
  await seedPaySchedule();
  await seedRate("Server", 2000);
  await seedWorkedEvent([{ userId: server.id, position: "Catering Lead/Captain" }, { userId: helper.id, position: "Server" }]);
  await confirmHours(helper, { start: "14:00", end: "22:00", position: "Server" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  const team = card(page, "Approve Your Team's Hours");
  await expect(team).toContainText("Harbor gala");
  const row = team.getByRole("row").filter({ hasText: helper.name });
  // The time that isn't the scheduled one is marked.
  await expect(row.locator("mark")).toHaveText("10:00 PM");
  await expect(row).toContainText("8.00");
  await expect(team).not.toContainText("$");
  await expectNoCrowding(team);
  await expectNoCrowding(card(page, "Time"));

  await row.getByRole("button", { name: `Edit ${helper.name}, ${yesterday}` }).click();
  const form = page.getByRole("dialog", { name: `Edit ${helper.name}'s Hours` });
  await setTime(form, "Out", "22:30");
  const done = saved(page, /\/api\/hours\/approvals\//, "PATCH");
  await form.getByRole("button", { name: "Save and Approve" }).click();
  await done;
  await expect(form).toHaveCount(0);
  await expect(row).toHaveCount(0);
});

test("a captain sends hours back on a phone, with what to fix", async ({ page }) => {
  await seedPaySchedule();
  await seedWorkedEvent([{ userId: server.id, position: "Catering Lead/Captain" }, { userId: helper.id, position: "Server" }]);
  await confirmHours(helper, { start: "14:00", end: "22:00", position: "Server" });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const team = card(page, "Approve Your Team's Hours");
  const row = team.locator("li[data-row]");
  await expect(row).toContainText(helper.name);
  await expectNoCrowding(team);
  await expectScreenWide(page);
  await row.getByRole("button", { name: `Send Back ${helper.name}, ${yesterday}` }).click();
  const question = page.getByRole("alertdialog");
  await question.getByLabel("What to Fix").fill("You left at nine");
  const done = saved(page, /\/send-back$/);
  await answerDialog(page, "Send Back");
  await done;
  await expect(row).toHaveCount(0);
});
