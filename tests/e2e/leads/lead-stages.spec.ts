import { choose, optionTexts } from "../dropdown";
import { test, expect, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";

// Each heading lists its own statuses. Leads › Overview is Inquiry and
// Pitching only; Sales › Overview is every later status, with Lost behind the
// status filter. Every record opens the Event page.
const leadRow = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("Leads › Overview lists Inquiry and Pitching, Sales › Pipeline the rest", async ({ page }) => {
  await seedLeads([
    lead({ name: "Iris Inquiry", status: "inquiry" }),
    lead({ name: "Pia Pitching", status: "pitching" }),
    lead({ name: "Sol Sent", status: "p_sent" }),
    lead({ name: "Lou Lost", status: "lost", lostReason: "Booked elsewhere" }),
    lead({ name: "Nia Negotiation", status: "negotiation" }),
    lead({ name: "Cal Closed", status: "closed" }),
  ]);

  await page.goto("/#/leads");
  await expect(leadRow(page, "Iris Inquiry")).toBeVisible();
  await expect(leadRow(page, "Pia Pitching")).toBeVisible();
  for (const name of ["Sol Sent", "Nia Negotiation", "Cal Closed", "Lou Lost"])
    await expect(leadRow(page, name)).toHaveCount(0);
  // The status filter offers only the heading's statuses.
  const leadStatuses = await optionTexts(page.getByLabel("Statuses", { exact: true }));
  expect(leadStatuses).toEqual(expect.arrayContaining(["Inquiry", "Pitching"]));
  for (const other of ["P Sent", "Negotiation", "Closed", "Lost"]) expect(leadStatuses).not.toContain(other);
  await page.keyboard.press("Escape");

  await page.goto("/#/sales/pipeline");
  await expect(leadRow(page, "Sol Sent")).toBeVisible();
  await expect(leadRow(page, "Nia Negotiation")).toBeVisible();
  await expect(leadRow(page, "Cal Closed")).toBeVisible();
  await expect(leadRow(page, "Iris Inquiry")).toHaveCount(0);
  await expect(leadRow(page, "Pia Pitching")).toHaveCount(0);
  // Lost is behind the status filter, hidden by default.
  await expect(leadRow(page, "Lou Lost")).toHaveCount(0);
  await choose(page.getByLabel("Statuses", { exact: true }), ["Lost"]);
  await expect(leadRow(page, "Lou Lost")).toBeVisible();
  await expect(leadRow(page, "Nia Negotiation")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Sales\s*\/\s*Pipeline/);
});

test("a record moved past Pitching leaves Leads › Overview for Sales › Overview", async ({ page }) => {
  const target = lead({ name: "Cora Moving", status: "pitching", eventType: "Wedding" });
  await seedLeads([target]);
  await page.goto("/#/leads");
  await leadRow(page, "Cora Moving").getByRole("link", { name: "Cora Moving", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${target.id}$`));
  const moved = page.waitForResponse((response) => response.url().includes("/status") && response.request().method() === "POST");
  await page.getByRole("combobox", { name: "Event status" }).click();
  await page.getByRole("option", { name: "Negotiation" }).click();
  expect((await moved).ok()).toBeTruthy();

  await page.goto("/#/leads");
  await expect(leadRow(page, "Cora Moving")).toHaveCount(0);
  await page.goto("/#/sales/pipeline");
  await expect(leadRow(page, "Cora Moving")).toBeVisible();
});
