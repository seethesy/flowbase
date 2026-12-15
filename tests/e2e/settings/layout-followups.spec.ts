import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { startEditing, saveAndExit, tableSettings } from "../live-edit";
import { choose } from "../dropdown";

// Against the real Worker and database: Leads columns (add Guests, hide
// and reorder, drag a width), and a field added to the lead page's boxes showing
// up as an input in Edit mode.
const salesperson = seedUsers.find((user) => user.role === "salesperson")!;

test("adds Guests, hides Source and resizes a column on Leads, for everyone", async ({ page, browser }) => {
  await seedLeads([lead({ name: "Maya Ortiz", source: "Bark", guestCount: 80, assignedSalespersonId: salesperson.id })]);
  await page.goto("/#/leads");
  await expect(page.getByRole("columnheader", { name: "Source" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Guests" })).toHaveCount(0);

  await startEditing(page);
  const picker = await tableSettings(page);
  await picker.getByRole("checkbox", { name: "Show Guests" }).click();
  await picker.getByRole("checkbox", { name: "Show Source" }).click();
  // Guests goes to the far right; move it left twice.
  await picker.getByRole("button", { name: "Move Guests left" }).click();
  await picker.getByRole("button", { name: "Move Guests left" }).click();
  await expect(page.getByRole("columnheader", { name: "Source" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Guests" })).toBeVisible();

  // Column width: focus the handle and press the arrow keys.
  const handle = page.getByRole("separator", { name: "Resize Guests" });
  await handle.focus();
  for (let i = 0; i < 5; i += 1) await handle.press("ArrowRight");
  await saveAndExit(page);
  // The saved width is applied to the header (the table may lay out wider).
  await expect(page.getByRole("columnheader", { name: "Guests" })).toHaveAttribute("style", /width: \d+px/);
  await expect(page.getByRole("separator", { name: "Resize Guests" })).toBeVisible();

  // Everyone sees the same columns and the width, and the Guests value.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/leads");
  await expect(other.getByRole("columnheader", { name: "Guests" })).toBeVisible();
  await expect(other.getByRole("columnheader", { name: "Source" })).toHaveCount(0);
  await expect(other.getByRole("row").filter({ hasText: "Maya Ortiz" }).getByRole("cell", { name: "80", exact: true })).toBeVisible();
  await context.close();
});

// The lead page and its field-box layout (on leads.detail) were
// retired by a lead opens the Event page, whose lead cards edit the
// lead fields (tests/e2e/leads/leads.spec.ts).

test("the Leads inbox's Rows per page default comes from its table inspector", async ({ page, browser }) => {
  await seedLeads(Array.from({ length: 12 }, (_, index) => lead({ name: `Inbox lead ${String(index + 1).padStart(2, "0")}`, assignedSalespersonId: salesperson.id })));
  await page.goto("/#/leads");
  const rows = (where: typeof page) => where.locator("tbody tr.lead-row");
  await expect(rows(page)).toHaveCount(12);
  await startEditing(page);
  const content = await tableSettings(page);
  await choose(content.getByRole("combobox", { name: "Rows per page default" }), "10");
  await saveAndExit(page);
  await expect(rows(page)).toHaveCount(10);

  // Someone who never chose a page size starts with it.
  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: salesperson.id });
  await other.goto("/#/leads");
  await expect(rows(other)).toHaveCount(10);
  await context.close();
});
