import { test, expect, signedInUser } from "../auth-fixture";
import { seedLeads } from "../database";
import { lead } from "../fixtures";

// The Dashboard's My Leads follows the Leads table: a record with a
// warning is a yellow row with a triangle at its far left, and the Client cell
// is the client, else the person who inquired, else empty. Invented data only.
test("My Leads marks a record with a warning with a triangle and a yellow row", async ({ page }) => {
  await seedLeads([
    lead({ name: "Noah Kim", eventDate: null, assignedSalespersonId: signedInUser.id }),
    lead({ name: "Maya Ortiz", assignedSalespersonId: signedInUser.id }),
  ]);
  await page.goto("/#/");
  const card = page.locator(".dashboard-card--leads");
  const noah = card.getByRole("row").filter({ has: page.getByRole("link", { name: "Noah Kim", exact: true }) });
  await expect(noah).toHaveClass(/lead-needs-review/);
  const triangle = noah.getByRole("img", { name: "Needs Review" });
  await expect(triangle).toBeVisible();
  await triangle.hover();
  await expect(page.getByRole("tooltip")).toContainText("No Event Date");
  const maya = card.getByRole("row").filter({ has: page.getByRole("link", { name: "Maya Ortiz", exact: true }) });
  await expect(maya).not.toHaveClass(/lead-needs-review/);
  await expect(maya.getByRole("img", { name: "Needs Review" })).toHaveCount(0);
  await expect(card).not.toContainText("Unnamed lead");
});
