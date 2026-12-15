import { test, expect, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// On the real Worker and database: only records that came in as leads
// are flagged Needs review. An event added in the app or imported has no
// triangle or yellow row, whatever it is missing, and its empty Source reads
// "Added in app" or "Imported" as a plain grey bubble.

const rowOf = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

const added = lead({ name: "Garden lunch", eventName: "Garden lunch", channel: "app", source: "", sourceLeadId: "", email: "", phone: "" });
const imported = lead({ name: "Harbor reunion", eventName: "Harbor reunion", channel: "import", source: "", sourceLeadId: "", email: "", phone: "", eventDate: null });
const walkIn = lead({ name: "Walk-in caller", eventName: "Walk-in caller", channel: "manual", source: "Phone", sourceLeadId: "", email: "", phone: "" });

test("events added in the app or imported have no triangle and read their origin; a bare New lead still needs review", async ({ page }) => {
  await seedLeads([added, imported, walkIn]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  for (const [record, origin] of [[added, "Added in app"], [imported, "Imported"]] as const) {
    const row = rowOf(page, record.name);
    await expect(row).toBeVisible();
    await expect(row).not.toHaveClass(/lead-needs-review/);
    await expect(row.getByRole("img", { name: "Needs review" })).toHaveCount(0);
    const bubble = row.locator(".lead-source--plain");
    await expect(bubble).toHaveText(origin);
    await expect(row.locator("a.lead-source")).toHaveCount(0);
  }
  const walk = rowOf(page, walkIn.name);
  await expect(walk).toHaveClass(/lead-needs-review/);
  await expect(walk.getByRole("img", { name: "Needs review" })).toBeVisible();

  // (The Needs review filter: tests/db/leads/lead-warnings.test.ts.)
  // The event page: no triangle beside the status.
  await page.goto(`/#/events/${added.id}`);
  await expect(page.locator(".record-heading-meta")).toBeVisible();
  await expect(page.locator(".record-heading-meta").getByRole("button", { name: /Needs review/ })).toHaveCount(0);
});

// Agents workflow §4.3: the changed Source cells at 1280×800 with the editor open.
test("the Leads rows with an origin bubble don't crowd at 1280×800 with the editor open", async ({ page }) => {
  await seedLeads([added, imported]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  await expect(rowOf(page, added.name)).toBeVisible();
  await startEditing(page);
  for (const record of [added, imported]) await expectNoCrowding(rowOf(page, record.name).locator(".lead-source"));
  await cancelEditing(page);
});
