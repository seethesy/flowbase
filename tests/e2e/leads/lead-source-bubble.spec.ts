import { test, expect, type Page } from "../auth-fixture";
import { lead } from "../fixtures";
import { seedLeads } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The Leads table's Source is a bubble. With a link back to the
// source site it opens that page in a new tab and never opens the lead's row;
// without one it is grey and does nothing. Invented leads and links only.

const linked = () => lead({ name: "Jordan Example", source: "Thumbtack", sourceLeadUrl: "https://www.thumbtack.com/pro-leads/example-701" });
const plain = () => lead({ name: "Sam Example", source: "Website form", sourceLeadUrl: "" });
const other = () => lead({ name: "Casey Example", source: "Bark", sourceLeadUrl: "https://www.bark.com/sellers/leads/example-701/" });
const leadRow = (page: Page, name: string) => page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("a linked source opens its site in a new tab, not the lead; a source with no link is a grey bubble that does nothing", async ({ page, context }) => {
  const [jordan, sam, casey] = [linked(), plain(), other()];
  await seedLeads([jordan, sam, casey]);
  // The source sites are stubbed: nothing leaves the test.
  await context.route(/^https:\/\/www\.(thumbtack|bark)\.com\//, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<title>Source site</title>" }));
  await page.goto("/#/leads");

  const bubble = leadRow(page, "Jordan Example").getByRole("link", { name: "Open in Thumbtack", exact: true });
  await expect(bubble).toHaveText("Thumbtack");
  await expect(bubble).toHaveAttribute("href", jordan.sourceLeadUrl);
  await expect(bubble).toHaveAttribute("target", "_blank");
  await expect(bubble).toHaveAttribute("rel", "noopener noreferrer");
  await expect(leadRow(page, "Casey Example").getByRole("link", { name: "Open in Bark", exact: true })).toBeVisible();

  const popup = page.waitForEvent("popup");
  await bubble.click();
  const opened = await popup;
  await expect(opened).toHaveURL(jordan.sourceLeadUrl);
  await opened.close();
  // The row's lead page did not open.
  await expect(page).toHaveURL(/#\/leads(\?|$)/);

  // Keyboard: the bubble is a link reached with Tab.
  await bubble.focus();
  await expect(bubble).toBeFocused();

  const grey = leadRow(page, "Sam Example").locator(".lead-source");
  await expect(grey).toHaveText("Website form");
  await expect(grey).toHaveClass(/lead-source--plain/);
  await expect(leadRow(page, "Sam Example").getByRole("link", { name: /^Open in/ })).toHaveCount(0);
  await grey.click();
  await expect(page).toHaveURL(/#\/leads(\?|$)/);
});

test("sorting and filtering by Source still work", async ({ page }) => {
  await seedLeads([linked(), plain(), other()]);
  await page.goto("/#/leads");
  const sources = page.locator("tbody .lead-source");
  await expect(sources).toHaveCount(3);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(sources).toHaveText(["Bark", "Thumbtack", "Website form"]);
  await page.getByRole("button", { name: "Source", exact: true }).click();
  await expect(sources).toHaveText(["Website form", "Thumbtack", "Bark"]);
  await page.goto("/#/leads?sources=Bark");
  await expect(sources).toHaveText(["Bark"]);
});

test("the Source bubble fits its cell at 1280 × 800 with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await seedLeads([linked()]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  await startEditing(page);
  const bubble = leadRow(page, "Jordan Example").getByRole("link", { name: "Open in Thumbtack", exact: true });
  await expect(bubble).toBeVisible();
  await expectNoCrowding(leadRow(page, "Jordan Example").getByRole("cell").filter({ has: page.getByRole("link", { name: "Open in Thumbtack", exact: true }) }));
  await cancelEditing(page);
});
