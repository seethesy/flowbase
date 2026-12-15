import { test, expect } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { choose } from "../dropdown";

// FLOW-382: a lead offers no New event button or Add event form. Since FLOW-375
// a lead is itself an Events record, and its old link opens the Event page
// (FLOW-386), so there are no separately linked events to list.
test("a lead opens its Event page and offers no New event", async ({ page }) => {
  const linked = lead({ name: "Lena Linked", status: "pitching" });
  await seedLeads([linked]);

  await page.goto(`/#/leads/${linked.id}`);
  await expect(page).toHaveURL(new RegExp(`#/events/${linked.id}$`));
  await expect(page.getByRole("heading", { name: "Lead contact" })).toHaveCount(0);
  // FLOW-825: Operations is in the event header's More.
  await choose(page.locator('[data-page-header="events.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Operations" });
  await expect(page.getByRole("heading", { name: "Lead contact" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New event" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add event" })).toHaveCount(0);
  await expect(page.getByLabel("Start time")).toHaveCount(0);
});
