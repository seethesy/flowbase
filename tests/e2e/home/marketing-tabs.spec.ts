import type { Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { addCard, cancelEditing, saveAndExit, setCardHeading, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { choose } from "../dropdown";

// Batch marketing-tabs on the real Worker and database: Socials buttons
// (FLOW-780) and Canva designs (FLOW-781). Synthetic links only.
const staffUser = () => seedUsers.find((user) => user.role === "staff")!;
const channels = (page: Page) => page.getByRole("list", { name: "Social channels" });
const designs = (page: Page) => page.getByRole("list", { name: "Canva designs" });
// A 1×1 PNG for the preview picture.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function editLinks(page: Page) {
  await page.getByRole("button", { name: "Edit links" }).click();
  return page.getByRole("dialog", { name: "Edit social links" });
}

test("FLOW-780 AC1/AC3/AC4: saved channels open in a new tab, an added one comes last, http is refused", async ({ page }) => {
  await page.goto("/#/marketing/socials");
  // No link yet: writers see each channel greyed with Add link.
  await expect(channels(page).getByRole("button", { name: "Instagram: Add link" })).toBeVisible();
  let dialog = await editLinks(page);
  await dialog.getByRole("textbox", { name: "Instagram link" }).fill("http://instagram.com/example");
  await dialog.getByRole("button", { name: "Save links" }).click();
  await expect(dialog.getByRole("alert")).toContainText("https://");
  await dialog.getByRole("textbox", { name: "Instagram link" }).fill("https://instagram.com/example.catering");
  await dialog.getByRole("textbox", { name: "Fever link" }).fill("https://feverup.com/example");
  await dialog.getByRole("button", { name: "Add channel" }).click();
  await dialog.getByRole("textbox", { name: "Added channel 1 name" }).fill("Threads");
  await dialog.getByRole("textbox", { name: "Added channel 1 link" }).fill("https://threads.net/@example");
  await dialog.getByRole("button", { name: "Save links" }).click();
  await expect(dialog).toHaveCount(0);

  const links = channels(page).getByRole("link");
  await expect(links).toHaveText(["Instagram", "Fever", "Threads"]);
  await expect(links.first()).toHaveAttribute("href", "https://instagram.com/example.catering");
  for (const link of await links.all()) await expect(link).toHaveAttribute("target", "_blank");
  // The same buttons as a small row on Overview, links only.
  await page.goto("/#/marketing/overview");
  await expect(channels(page).getByRole("link")).toHaveText(["Instagram", "Fever", "Threads"]);
  await expect(channels(page).getByRole("button")).toHaveCount(0);
  // Still there after a reload, and Remove takes an added channel off.
  await page.goto("/#/marketing/socials");
  dialog = await editLinks(page);
  await expect(dialog.getByRole("textbox", { name: "Fever link" })).toHaveValue("https://feverup.com/example");
  await dialog.getByRole("button", { name: "Remove" }).click();
  await dialog.getByRole("button", { name: "Save links" }).click();
  await expect(channels(page).getByRole("link")).toHaveText(["Instagram", "Fever"]);
});

test("FLOW-780 AC2: a marketing.read-only user sees the buttons but no Edit links", async ({ page, browser }) => {
  await page.goto("/#/marketing/socials");
  const dialog = await editLinks(page);
  await dialog.getByRole("textbox", { name: "TikTok link" }).fill("https://tiktok.com/@example");
  await dialog.getByRole("button", { name: "Save links" }).click();
  await expect(channels(page).getByRole("link", { name: "TikTok" })).toBeVisible();

  const context = await browser.newContext();
  const other = await context.newPage();
  await mockBrowserAuth(other, { userId: staffUser().id });
  await other.goto("/#/marketing/socials");
  await expect(channels(other).getByRole("link")).toHaveText(["TikTok"]);
  await expect(other.getByRole("button", { name: "Edit links" })).toHaveCount(0);
  await expect(other.getByRole("button", { name: /Add link/ })).toHaveCount(0);
  await context.close();
});

test("FLOW-780: Socials at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/socials");
  await expect(channels(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(channels(page));
  await expect(page.getByRole("button", { name: "Edit links" })).toBeVisible();
  await cancelEditing(page);
});

test("FLOW-781 AC1/AC3/AC4: a design added on Overview shows as a tile that opens Canva", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await page.getByRole("button", { name: "Add design" }).click();
  let dialog = page.getByRole("dialog", { name: "Add design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Spring menu");
  await dialog.getByRole("textbox", { name: "Canva link" }).fill("https://example.com/design");
  await dialog.getByRole("button", { name: "Save design" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Canva link");
  await dialog.getByRole("textbox", { name: "Canva link" }).fill("https://canva.link/spring-menu");
  await dialog.getByRole("button", { name: "Save design" }).click();
  await expect(dialog).toHaveCount(0);
  // No preview: the Canva icon and the title.
  const tile = designs(page).getByRole("link", { name: "Spring menu" });
  await expect(tile).toHaveAttribute("href", "https://canva.link/spring-menu");
  await expect(tile).toHaveAttribute("target", "_blank");
  await expect(tile.locator(".canva-design__placeholder")).toBeVisible();

  // A second design with a preview picture.
  await page.getByRole("button", { name: "Add design" }).click();
  dialog = page.getByRole("dialog", { name: "Add design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Movie night poster");
  await dialog.getByRole("textbox", { name: "Canva link" }).fill("https://www.canva.com/design/DAExample/view");
  await dialog.getByLabel("Preview picture").setInputFiles({ name: "poster.png", mimeType: "image/png", buffer: png });
  await expect(dialog.locator(".canva-design-form__preview img")).toBeVisible();
  await dialog.getByRole("button", { name: "Save design" }).click();
  await expect(designs(page).getByRole("link", { name: "Movie night poster" }).locator("img")).toBeVisible();
  await expect(designs(page).getByRole("link")).toHaveText(["Movie night poster", "Spring menu"]);
  // Each tab has its own designs.
  await page.goto("/#/marketing/seo");
  await expect(page.getByText("No Canva designs yet")).toBeVisible();
});

test("FLOW-781: Canva designs on Overview at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/overview");
  await page.getByRole("button", { name: "Add design" }).click();
  const dialog = page.getByRole("dialog", { name: "Add design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Holiday flyer");
  await dialog.getByRole("textbox", { name: "Canva link" }).fill("https://canva.link/holiday");
  await dialog.getByRole("button", { name: "Save design" }).click();
  await expect(designs(page)).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(designs(page));
  await expect(page.getByRole("button", { name: "Add design" })).toBeVisible();
  await cancelEditing(page);
});

test("FLOW-781 AC2: a design tagged to an event shows on that event's page", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/marketing/events");
  await page.getByRole("button", { name: "Add design" }).click();
  const dialog = page.getByRole("dialog", { name: "Add design" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Gala poster");
  await dialog.getByRole("textbox", { name: "Canva link" }).fill("https://www.canva.com/design/DAGala/view");
  await choose(dialog.getByRole("combobox", { name: "Event" }), fallGala().id);
  await dialog.getByRole("button", { name: "Save design" }).click();
  await expect(designs(page).getByRole("link", { name: "Gala poster" })).toBeVisible();
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(designs(page).getByRole("link", { name: "Gala poster" })).toHaveAttribute("href", "https://www.canva.com/design/DAGala/view");
});

// FLOW-851 AC6: Analytics holds nothing on the seed data, so Marketing's tab
// row and Sales › Analytics leave it out; its address still opens for an
// Admin, who adds a card there, and then both list it and show the card.
const marketingTabs = (page: Page) => page.getByRole("navigation", { name: "Marketing pages" }).getByRole("link");
test("FLOW-851 AC6: Marketing › Analytics is listed once an Admin adds a card to it", async ({ page }) => {
  await page.goto("/#/marketing/overview");
  await expect(marketingTabs(page)).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Notes"]);
  await page.goto("/#/sales/analytics");
  await expect(page.getByRole("tab", { name: "Sales reports" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Marketing analytics" })).toHaveCount(0);

  await page.goto("/#/marketing/analytics");
  await expect(page.getByRole("heading", { name: "Marketing analytics", level: 1 })).toBeVisible();
  await startEditing(page);
  const builder = await addCard(page);
  await setCardHeading(builder, "Campaign results");
  await choose(builder.getByRole("combobox", { name: "Shows" }), "list:leads");
  await builder.getByRole("checkbox", { name: "Show Client" }).check();
  await saveAndExit(page);
  await expect(page.getByRole("heading", { name: "Campaign results" })).toBeVisible();
  await expect(marketingTabs(page).filter({ hasText: "Analytics" })).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(marketingTabs(page)).toHaveText(["Overview", "Socials", "Influencers", "Content", "Partners", "Events", "Orders", "SEO", "Website", "Analytics", "Notes"]);
  // The same page on Sales › Analytics (FLOW-340/341 A1).
  await page.goto("/#/sales/analytics");
  await page.getByRole("tab", { name: "Marketing analytics" }).click();
  await expect(page).toHaveURL(/#\/sales\/analytics\?view=marketing$/);
  await expect(page.getByRole("heading", { name: "Campaign results" })).toBeVisible();
});
