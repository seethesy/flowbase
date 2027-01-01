import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { eq } from "drizzle-orm";
import { builtinCards, layoutTables, settingsFieldCards } from "../../../shared/layout";
import { edit } from "./page-grid-helpers";
import { editPage, cardContent, inspectorTab, saveAndExit, tool } from "../live-edit";

// In live edit, every built-in card's pencil
// opens the card builder, and every layout-aware table with a source
// opens its Columns editor, on the real Worker and database.
const venueId = "d0000000-0000-4000-8000-000000000414";
const vendorId = "e0000000-0000-4000-8000-000000000414";
const taskId = "f0000000-0000-4000-8000-000000000414";

async function seedEverything() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.venues).values({ id: venueId, name: "The Glasshouse" });
    await db.insert(s.vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" });
    // Task tables show only with a task: one of mine, due in two days.
    const date = addLocalDays(utcToBusinessTime(new Date()).date, 2);
    await db.insert(s.tasks).values({ id: taskId, eventId: fallGala().id, title: "Build arch", dueAt: businessTimeToUtc(date, "09:00") });
    await db.insert(s.taskAssignees).values({ taskId, userId: signedInUser.id });
    // The SOP table shows only with a procedure.
    await db.insert(s.sops).values({ title: "Close the kitchen", category: "Kitchen", content: { type: "doc", content: [] } });
  });
}

// Each built-in card: the page it is on and its block's name.
const cardPages: Record<string, { path: () => string; name: string }> = {
  "dashboard.home/working-staff": { path: () => "/#/", name: "Working Staff" },
  "dashboard.home/my-leads": { path: () => "/#/", name: "My Leads" },
  "dashboard.home/upcoming-events": { path: () => "/#/", name: "Upcoming Events" },
  "dashboard.home/my-tasks": { path: () => "/#/", name: "My Tasks" },
  "dashboard.home/all-tasks": { path: () => "/#/", name: "All Tasks" },
  "vendors.detail/vendor-items": { path: () => `/#/vendors/${vendorId}`, name: "Items" },
  "venues.detail/event-history": { path: () => `/#/venues/${venueId}`, name: "Event History" },
  "clients.detail/events": { path: () => `/#/clients/${juniper().id}`, name: "Events" },
  // Documents › Overview's default card.
  "documents.overview/recent-documents": { path: () => "/#/documents/overview", name: "Recent Documents" },
};

// Each layout-aware table with a source: the page it is on.
const tablePages: Record<string, string> = {
  "leads.inbox.table": "/#/leads",
  "events.event-table": "/#/events/overview",
  "clients.client-list": "/#/sales/network",
  "venues.venue-list": "/#/sales/network?view=venues",
  "vendors.vendor-list": "/#/vendors",
  // Marketing › Partners lists partner-type vendors.
  "marketing.partners-table": "/#/marketing/partners",
  "staff.staff-directory": "/#/staff",
  "inventory-lists.inventory-list": "/#/inventory",
  "inventory-lists.ingredient-list": "/#/kitchen/ingredients",
  "inventory-lists.bar-list": "/#/inventory/bar",
  "tasks.dashboard.table": "/#/tasks",
  "tasks.all.table": "/#/tasks/all",
  "sops.library": "/#/sops",
  "recipes.recipe-list": "/#/recipes",
  "documents.library": "/#/documents",
  "settings.staff-access": "/#/company-settings/staff",
  "settings.deleted-records": "/#/company-settings/history",
  "settings.settings-history": "/#/company-settings/history",
  "settings.locations": "/#/company-settings/setup?tab=inventory",
  "settings.categories": "/#/company-settings/setup?tab=inventory",
  "settings.import-log": "/#/developer/imports",
};

const fieldCardPages: Record<string, string> = {
  "settings.company/company": "/#/company-settings/company",
  "settings.company/invoices": "/#/company-settings/company",
  ...Object.fromEntries(settingsFieldCards["settings.defaults"].map((card) => [`settings.defaults/${card}`, "/#/company-settings/company?tab=defaults"])),
  "settings.sms/sms-settings": "/#/company-settings/company?tab=sms",
  "settings.inventory/ratio-defaults": "/#/company-settings/setup?tab=inventory",
  "settings.inventory/pull-list-buffer": "/#/company-settings/setup?tab=inventory",
  "settings.sms-outbox/text-limit": "/#/developer/connections?tab=sms",
};
// Developer's pages open for the Software Engineer alone.
const signedInFor = (path: string, tests: () => void) => test.describe(() => {
  test.use({ signInAs: path.startsWith("/#/developer/") ? "software_engineer" : "admin" });
  tests();
});

test("the sweep covers every built-in card and every table with a source", () => {
  expect(Object.keys(cardPages).sort()).toEqual(Object.keys(builtinCards).sort());
  const sourced = Object.entries(layoutTables).filter(([, table]) => table.source).map(([key]) => key);
  expect(Object.keys(tablePages).sort()).toEqual(sourced.sort());
  expect(Object.keys(fieldCardPages).sort()).toEqual(
    Object.entries(settingsFieldCards).flatMap(([page, cards]) => cards.map((card) => `${page}/${card}`)).sort(),
  );
});

const opened = async (page: Page, path: string) => {
  await page.goto(path);
  await expect(editPage(page)).toBeVisible();
  await edit(page);
};

for (const [key, { path, name }] of Object.entries(cardPages))
  test(`${key}: the pencil opens the card's Content tab`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Live edit is a desktop tool.");
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedEverything();
    await opened(page, path());
    const content = await cardContent(page, name);
    await expect(content.getByRole("spinbutton", { name: "Row Limit" })).toBeVisible();
    // Every card has its Layout, Style and Visibility tabs too.
    for (const tab of ["Layout", "Style", "Visibility"] as const) await expect(await inspectorTab(page, tab)).toBeVisible();
  });

for (const [key, path] of Object.entries(tablePages))
  signedInFor(path, () => {
    test(`${key}: selecting the table opens its Columns`, async ({ page, isMobile }) => {
      test.skip(isMobile, "Live edit is a desktop tool.");
      await page.setViewportSize({ width: 1440, height: 900 });
      await seedEverything();
      await opened(page, path);
      const table = page.locator(`[data-layout-table="${key}"]`).first();
      await table.focus();
      await table.press("Enter");
      const content = await inspectorTab(page, "Content");
      await expect(content.locator(".layout-column-picker").getByRole("checkbox").first()).toBeVisible();
      await expect(await inspectorTab(page, "Visibility")).toBeVisible();
    });
  });

for (const [key, path] of Object.entries(fieldCardPages))
  signedInFor(path, () => {
    test(`${key}: Settings form fields open their own grid`, async ({ page, isMobile }) => {
      test.skip(isMobile, "Live edit is a desktop tool.");
      await page.setViewportSize({ width: 1440, height: 900 });
      await opened(page, path);
      const card = key.split("/")[1];
      const grid = page.getByRole("group", { name: `Fields of ${card}`, exact: true });
      await expect(grid).toBeVisible();
      await expect(grid.locator("[data-box-id]").first()).toBeVisible();
      await expect(grid.getByRole("toolbar", { name: `Fields of ${card}: Layout` })).toBeVisible();
    });
  });

test("hiding Logo keeps its saved value when Company profile is saved", async ({ page, isMobile }) => {
  test.skip(isMobile, "Live edit is a desktop tool.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/#/company-settings/company");
  await page.getByLabel("Logo File").setInputFiles({
    name: "logo.png", mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64"),
  });
  await page.getByRole("button", { name: "Save Company Profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  const readCompany = () => browserDb(async (db) =>
    (await db.select().from(s.settings).where(eq(s.settings.key, "company")))[0]?.value as { logo: string | null; website: string },
  );
  const originalLogo = (await readCompany()).logo;
  expect(originalLogo).toMatch(/^data:image\//);

  await opened(page, "/#/company-settings/company");
  await (await tool(page, "Logo", "Hide Logo")).click();
  await saveAndExit(page);
  await expect(page.getByRole("group", { name: "Logo" })).toHaveCount(0);
  await page.getByLabel("Website").fill("https://example.test");
  await page.getByRole("button", { name: "Save Company Profile" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Company profile saved." })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("group", { name: "Logo" })).toHaveCount(0);
  const saved = await readCompany();
  expect(saved.logo).toBe(originalLogo);
  expect(saved.website).toBe("https://example.test");
});
