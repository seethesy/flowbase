import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { seedRecords } from "../database";
import { seedUsers } from "../../../worker/db/seed";

// FLOW-350: the event page links the client, changes the status under the
// title (the Status card is gone) and folds every card. These specs check the
// real fold defaults.
test.use({ openCards: false });

const card = (page: Page, title: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: title, exact: true }) });

test("the client's name opens the client's page (AC1)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // FLOW-720: the glance no longer repeats the client; its card links to it.
  await card(page, "Client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  // FLOW-855: the back link names the event; the breadcrumb says where the client lives.
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText("Juniper & Co.");
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).not.toContainText("Fall gala");
  await page.reload();
  await expect(page.locator(".back-link")).toHaveText("← Fall gala");
  await page.goBack();
  await card(page, "Client").getByRole("link", { name: "Juniper & Co." }).click();
  await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
});

// FLOW-694: the date, time, address and guests are in one line under the
// name; Event details no longer repeats them.
test("the line under the event's name has its date, time, address and guests; Event details doesn't repeat them", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator(".back-link")).toHaveText("← All events");
  await expect(page.locator(".record-heading-meta")).not.toContainText("6:00 PM");
  const basics = page.locator(".record-heading").getByRole("list", { name: "Event basics" });
  await expect(basics).toContainText("Nov 14, 2026");
  await expect(basics).toContainText("6:00 PM");
  await expect(basics).toContainText("100 Garden Way, Arlington, VA");
  await expect(basics).toContainText("120 guests");
  await expect(card(page, "Event details")).not.toContainText("Date & time");
  await expect(card(page, "Event details")).not.toContainText("100 Garden Way");
});

test("the status changes in the dropdown under the title; the Status card is gone (AC2)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByRole("heading", { name: "Status", exact: true })).toHaveCount(0);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
  await expect(status).toHaveAttribute("data-value", "closed");
  const saved = page.waitForResponse((response) =>
    response.url().endsWith(`/api/events/${fallGala().id}/status`) && response.request().method() === "POST");
  await status.click();
  // FLOW-692 AC2: Preparation is no longer offered.
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Preparation", exact: true })).toHaveCount(0);
  await page.getByRole("listbox").last().getByRole("option", { name: "Finished", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(status).toHaveAttribute("data-value", "finished");
  await page.reload();
  await expect(status).toHaveAttribute("data-value", "finished");
  // Event history remains reachable on Operations.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await card(page, "History").getByRole("button", { name: "Unfold History" }).click();
  await expect(page.getByRole("list", { name: "Status history" }).getByText("Closed → Finished")).toBeVisible();
});

databaseTest("a viewer who may not change the status sees the plain pill (AC2)", async ({ page }) => {
  const manager = seedUsers.find((u) => u.role === "sales_manager")!;
  await mockBrowserAuth(page, { userId: manager.id });
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: null }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const heading = page.locator(".record-heading");
  await expect(heading.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await expect(heading.locator(".status-pill")).toHaveText("Closed");
  await expect(heading.getByRole("combobox", { name: "Event status" })).toHaveCount(0);
});

test("Event details, Notes, Client and Proposals start open; the other cards start folded (AC3)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/events/${fallGala().id}`);
  // FLOW-694: Notes starts open, so its empty box says what to do.
  for (const title of ["Event details", "Notes", "Client", "Proposals", "Payments"])
    await expect(card(page, title).getByRole("button", { name: `Fold ${title}` })).toHaveAttribute("aria-expanded", "true");
  await expect(card(page, "Venue").getByRole("button", { name: "Unfold Venue" })).toHaveAttribute("aria-expanded", "false");
  // Each folds and unfolds with its arrow.
  await card(page, "Notes").getByRole("button", { name: "Fold Notes" }).click();
  await expect(card(page, "Notes").getByText("No notes yet")).toBeHidden();
  await card(page, "Notes").getByRole("button", { name: "Unfold Notes" }).click();
  await card(page, "Venue").getByRole("button", { name: "Unfold Venue" }).click();
  await expect(card(page, "Venue").getByRole("button", { name: "Fold Venue" })).toHaveAttribute("aria-expanded", "true");
});

test("moving to P Sent before the proposal is sent asks first: Dismiss keeps the status, Already Sent moves it (FLOW-395, Ash 2026-12-01)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pitching" }] });
  await page.goto(`/#/events/${fallGala().id}`);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event status" });
  await expect(status).toHaveAttribute("data-value", "pitching");
  const choosePSent = async () => {
    await status.click();
    await page.getByRole("listbox").last().getByRole("option", { name: "P Sent", exact: true }).click();
  };
  await choosePSent();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toHaveText(/The proposal for this event has not been sent\. Proceed\?/);
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
  await expect(status).toHaveAttribute("data-value", "pitching");
  await choosePSent();
  await page.getByRole("alertdialog").getByRole("button", { name: "Already sent" }).click();
  await expect(status).toHaveAttribute("data-value", "p_sent");
});
