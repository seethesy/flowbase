import { databaseTest as test, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";

// Company Settings › Setup › Compensation on the real Worker and database: what each
// position pays, who is paid differently, and the pay schedule.

const server = seedUsers.find((user) => user.role === "staff")!;
const card = (page: Page, name: string) => page.locator("section.panel").filter({ has: page.getByRole("heading", { name, exact: true }) });
const saved = (page: Page, path: RegExp, method: string) =>
  page.waitForResponse((response) => path.test(new URL(response.url()).pathname) && response.request().method() === method && response.ok());

test("an Admin sets a position's rate, color and Approves Hours, and a person's own rate", async ({ page }) => {
  await mockBrowserAuth(page);
  await page.goto("/#/company-settings/setup?tab=compensation");
  const positions = card(page, "Position Pay Rates");
  const rate = positions.getByRole("textbox", { name: "Server Pay Rate" });
  await expect(rate).toHaveAttribute("placeholder", "No Rate");
  // The captain's position is the only one that approves hours to begin with.
  await expect(positions.getByRole("checkbox", { name: "Catering Lead/Captain Approves Hours" })).toBeChecked();
  await expect(positions.getByRole("checkbox", { name: "Chef on site Approves Hours" })).not.toBeChecked();

  // Text that is no amount is refused and stays to fix.
  await rate.fill("twenty");
  await rate.press("Enter");
  await expect(positions.getByRole("alert")).toHaveText("Enter an amount in dollars, like 1,250.00.");
  let done = saved(page, /\/pay-settings\/positions\//, "PATCH");
  await rate.fill("20");
  await rate.press("Enter");
  await done;
  await expect(rate).toHaveValue("$20.00");
  done = saved(page, /\/pay-settings\/positions\//, "PATCH");
  await choose(positions.getByRole("combobox", { name: "Server Color" }), "teal");
  await done;
  done = saved(page, /\/pay-settings\/positions\//, "PATCH");
  await positions.getByRole("checkbox", { name: "Chef on site Approves Hours" }).click();
  await done;

  const staff = card(page, "Staff Pay Rates");
  await expect(staff.getByText("Everyone is paid their position's rate.")).toBeVisible();
  await staff.getByRole("button", { name: "Add a Rate" }).click();
  const form = page.getByRole("dialog", { name: "New Pay Rate" });
  await choose(form.getByRole("combobox", { name: "Name" }), { label: server.name });
  await choose(form.getByRole("combobox", { name: "Position" }), { label: "Server" });
  await form.getByLabel("Own Pay Rate ($)").fill("22");
  done = saved(page, /\/pay-settings\/staff-rates$/, "POST");
  await form.getByRole("button", { name: "Add a Rate" }).click();
  await done;
  await expect(form).toHaveCount(0);

  await page.reload();
  await expect(rate).toHaveValue("$20.00");
  await expect(positions.getByRole("combobox", { name: "Server Color" }).locator(".rate-chip--teal")).toHaveText("$20.00");
  await expect(positions.getByRole("checkbox", { name: "Chef on site Approves Hours" })).toBeChecked();
  const row = staff.getByRole("row").filter({ hasText: server.name });
  await expect(row.getByRole("textbox", { name: `${server.name} Own Pay Rate` })).toHaveValue("$22.00");
  await expect(row.getByRole("cell", { name: "$20.00", exact: true })).toBeVisible();

  await row.getByRole("button", { name: `Remove ${server.name}'s Rate` }).click();
  done = saved(page, /\/pay-settings\/staff-rates\//, "DELETE");
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove Rate" }).click();
  await done;
  await expect(row).toHaveCount(0);
});

test("the pay schedule shows its paycheck dates before it is saved, and refuses a paycheck before the hours are due", async ({ page }) => {
  await mockBrowserAuth(page);
  await page.clock.setFixedTime(new Date("2026-11-10T15:00:00Z"));
  await page.goto("/#/company-settings/setup?tab=compensation");
  const schedule = card(page, "Pay Schedule");
  const dates = schedule.getByTestId("next-paychecks");
  await expect(dates).toHaveText("–");
  await schedule.getByLabel("First Day of a Pay Period").fill("2026-11-02");
  await expect(dates).toHaveText("Nov 20, 2026 · Dec 4, 2026 · Dec 18, 2026");
  await choose(schedule.getByRole("combobox", { name: "Paycheck Date" }), "1");
  await expect(schedule.getByRole("alert")).toHaveText("The paycheck can't come before hours are due.");
  await expect(schedule.getByRole("button", { name: "Save Schedule" })).toBeDisabled();
  await choose(schedule.getByRole("combobox", { name: "Paycheck Date" }), "5");
  const done = saved(page, /\/pay-settings\/schedule$/, "PUT");
  await schedule.getByRole("button", { name: "Save Schedule" }).click();
  await done;
  await page.reload();
  await expect(schedule.getByLabel("First Day of a Pay Period")).toHaveValue("2026-11-02");
  await expect(schedule.getByRole("combobox", { name: "Hours Due" })).toHaveText("2 Days After It Ends");
});

test("fits 1280px with the editor open, and a phone", async ({ page }) => {
  await mockBrowserAuth(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=compensation");
  const cards = ["Pay Schedule", "Position Pay Rates", "Staff Pay Rates"].map((name) => card(page, name));
  await expect(cards[1].getByRole("textbox", { name: "Server Pay Rate" })).toBeVisible();
  await startEditing(page);
  for (const each of cards) await expectNoCrowding(each);
  await cancelEditing(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(cards[1].locator(".table-phone-card").first()).toBeVisible();
  for (const each of cards) await expectNoCrowding(each);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("people without the Staff Pay area have no Compensation tab", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  await page.goto("/#/company-settings/setup?tab=compensation");
  await expect(page.getByRole("heading", { name: "Position Pay Rates" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Compensation", exact: true })).toHaveCount(0);
});
