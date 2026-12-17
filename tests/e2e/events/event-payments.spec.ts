import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { eq } from "drizzle-orm";
import { events, payments } from "../../../worker/db/schema";
import { businessToday } from "../../../shared/time";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Payment schedule and log: schedule a $1,500 deposit and a $3,500
// balance, record the deposit, and see the $3,500 balance. A card number in the
// reference is refused.

test("records a payment against the schedule and refuses a card number", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(
    page.getByRole("heading", { name: "Payments", exact: true }),
  ).toBeVisible();

  const schedule = async (type: string, amount: string, due: string) => {
    await page.getByRole("button", { name: "Add scheduled payment" }).click();
    const dialog = page.getByRole("dialog");
    await choose(dialog.getByLabel("Type"), { label: type });
    await dialog.getByLabel("Amount ($)").fill(amount);
    await dialog.getByLabel("Due date").fill(due);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
  };
  await schedule("Deposit", "1500", "2027-01-10");
  await schedule("Balance", "3500", "2027-02-10");
  await expect(page.getByTestId("payments-balance")).toHaveText("$5,000.00");

  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel("Method"), { label: "Zelle" });
  await dialog.getByLabel("Amount ($)").fill("1500");
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).fill("4242 4242 4242 4242");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog.getByRole("alert")).toContainText("card number");

  await dialog.getByRole("textbox", { name: "Reference", exact: true }).fill("ZEL-8841");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("payments-balance")).toHaveText("$3,500.00");
  await expect(page.getByText("ZEL-8841")).toBeVisible();
});

// Record payment keeps its own title and button. Amount and Date received
// sit in the Required box; Method starts as the event's payment method and
// Date received as today; the card-number warning sits behind Reference's ⓘ.
test("Record payment marks Amount and Date received as required and keeps the card-number warning behind Reference's ⓘ", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.update(events).set({ paymentMethod: "check" }).where(eq(events.id, fallGala().id)));
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  // No line under the title.
  await expect(dialog).not.toHaveAttribute("aria-describedby");
  await expect(dialog.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Record payment"]);
  await expect(dialog.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Amount \(\$\)\s*Required$/, /^Date received\s*Required$/]);
  await expect(dialog.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child")).toHaveText(["Method", "Reference", "Note"]);
  await expect(dialog.getByLabel("Date received", { exact: true })).toHaveValue(businessToday());
  await expect(dialog.getByRole("combobox", { name: "Method", exact: true })).toHaveAttribute("data-value", "check");

  // The warning shows on hover and on focus of Reference's ⓘ.
  const warning = dialog.getByText("Never enter a card number. Use the last 4 digits or a confirmation code as the reference.");
  await expect(warning).toBeHidden();
  const tip = dialog.getByRole("button", { name: "About Reference" });
  await tip.hover();
  await expect(warning).toBeVisible();
  await dialog.getByRole("textbox", { name: "Reference", exact: true }).hover();
  await expect(warning).toBeHidden();
  await tip.focus();
  await expect(warning).toBeVisible();
  await expect(tip).toHaveAccessibleDescription("Never enter a card number. Use the last 4 digits or a confirmation code as the reference.");

  // No amount: the message under Amount, the banner, and nothing recorded.
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Enter an amount greater than $0."]);
  await expect(dialog.getByRole("alert")).toHaveText(/^1 required field is empty\./);
  await expect(dialog.getByLabel("Amount ($)", { exact: true })).toBeFocused();
  expect(await browserDb((db) => db.select().from(payments).where(eq(payments.eventId, fallGala().id)))).toHaveLength(0);

  // With an amount it records as before, with the event's method and today.
  await dialog.getByLabel("Amount ($)", { exact: true }).fill("250");
  await expect(dialog.getByText("Required fields filled")).toBeVisible();
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toBeHidden();
  const [paid] = await browserDb((db) => db.select().from(payments).where(eq(payments.eventId, fallGala().id)));
  expect(paid).toMatchObject({ amountCents: 25000, method: "check", receivedOn: businessToday() });
});

// At 1280×800: with the page editor open the Payments card's Record payment
// button doesn't crowd (the form is modal, so the editor can't stay open
// behind it); open, its Required box, labels and footer don't crowd.
test("Record payment doesn't crowd at 1280×800, its button with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  const opener = page.getByRole("button", { name: "Record payment" }).first();
  await expect(opener).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(opener.locator(".."));
  await cancelEditing(page);
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await expectNoCrowding(dialog.getByRole("region", { name: "Required" }));
  for (const label of await dialog.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(dialog.locator(".form-actions"));
  await expect(dialog.getByRole("button", { name: "Record payment" })).toBeInViewport();
});

// Record payment's request is held open: the button is disabled, and a second
// submit (the form's own submit, as Enter sends it) records nothing more.
test("Record payment records one payment when pressed again while saving", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const recordPath = new RegExp(`/api/events/${fallGala().id}/payments$`);
  let posts = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => recordPath.test(url.pathname), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    posts += 1;
    await held;
    await route.fallback();
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await dialog.getByLabel("Amount ($)", { exact: true }).fill("400");
  const button = dialog.getByRole("button", { name: "Record payment" });
  await button.click();
  await expect(button).toBeDisabled();
  await dialog.locator("form").evaluate((form: HTMLFormElement) => form.requestSubmit());
  await dialog.getByLabel("Amount ($)", { exact: true }).press("Enter");
  release();
  await expect(dialog).toBeHidden();
  expect(posts).toBe(1);
  const rows = await browserDb((db) => db.select().from(payments).where(eq(payments.eventId, fallGala().id)));
  expect(rows.map((row) => row.amountCents)).toEqual([40000]);
});

// A failed record shows its error and enables the button again for a retry.
test("Record payment is disabled while saving and enabled again after a failure", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const recordPath = new RegExp(`/api/events/${fallGala().id}/payments$`);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route((url) => recordPath.test(url.pathname), async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Synthetic save failure." }) });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await page.getByRole("button", { name: "Record payment" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Record payment" });
  await dialog.getByLabel("Amount ($)", { exact: true }).fill("400");
  const button = dialog.getByRole("button", { name: "Record payment" });
  await button.click();
  await expect(button).toBeDisabled();
  release();
  await expect(dialog.getByRole("alert").filter({ hasText: "Synthetic save failure." })).toBeVisible();
  await expect(button).toBeEnabled();
  expect(await browserDb((db) => db.select().from(payments).where(eq(payments.eventId, fallGala().id)))).toHaveLength(0);
});
