import { test, expect, databaseTest, type Page } from "../auth-fixture";
import { browserDb, collectUsage } from "../database";
import { uiLayout } from "../../../worker/db/schema";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding, expectNoCrowdingInRow } from "../no-crowding";
import { openAs } from "../notes-card";
import { builtin, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// Developer on the real Worker and database: the last sidebar heading, for a
// Software Engineer alone. What its tabs show is in app-analytics.spec.ts,
// connections.spec.ts, system-health.spec.ts and usage-storage.spec.ts.
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link");
const tabRow = (page: Page) => page.getByRole("navigation", { name: "Developer pages" });
const tab = (page: Page, name: string) => tabRow(page).getByRole("link", { name, exact: true });
const sections = (page: Page) => page.getByRole("tablist", { name: "Sections" });
const subTabs = ["Integrations", "System status", "Collector", "SMS outbox", "Usage"];
// The former addresses, and where each opens.
const oldAddresses = [
  ["/company-settings/connections", "/developer/connections", "DocuSign"],
  ["/company-settings/connections?tab=status", "/developer/connections?tab=status", "System status"],
  ["/settings?view=connections&tab=sms", "/developer/connections?tab=sms", "SMS outbox"],
  ["/settings/collector", "/developer/connections?tab=collector", "Collector sites"],
  ["/settings/usage", "/developer/connections?tab=usage", "Current usage"],
  ["/settings/operations", "/developer/connections?tab=status", "Failed ingest receipts"],
  ["/company-settings/analytics", "/developer/analytics", "Workflows"],
  ["/settings?view=analytics", "/developer/analytics", "Workflows"],
] as const;
const at = (path: string) => new RegExp(`#${path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`);

test.describe("for a Software Engineer", () => {
  test.use({ signInAs: "software_engineer" });

  test("Developer is the last heading, with App analytics and Connections, and Company settings has neither", async ({ page }) => {
    await page.goto("/#/company-settings/company");
    await expect(page.getByRole("heading", { name: "Business settings", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Company settings pages" }).getByRole("link"))
      .toHaveText(["Company", "Staff", "Lists", "Events", "Inventory", "Imports", "Templates", "History", "Navigation"]);
    await expect(sidebar(page).last()).toHaveText("Developer");
    await sidebar(page).last().click();
    await expect(page).toHaveURL(/#\/developer\/analytics$/);
    await expect(page.getByRole("heading", { name: "App analytics", level: 1 })).toBeVisible();
    await expect(tabRow(page).getByRole("link")).toHaveText(["App analytics", "Connections"]);
    await expect(sidebar(page).last()).toHaveAttribute("aria-current", "page");
    await tab(page, "Connections").click();
    await expect(page).toHaveURL(/#\/developer\/connections$/);
    await expect(tab(page, "Connections")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Developer\s*\/\s*Connections/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/developer\/analytics$/);
    await expect(tab(page, "App analytics")).toHaveAttribute("aria-current", "page");
  });

  test("Connections has its five sub-tabs, each with its own cards, and a reload stays on System status", async ({ page }) => {
    await page.goto("/#/developer/connections");
    await expect(sections(page).getByRole("tab")).toHaveText(subTabs);
    const cards = page.locator("#sub-panel section.panel h2");
    await expect(cards).toHaveCount(7);
    for (const [name, address, shown] of [
      ["System status", "status", ["System status", "Failed ingest receipts"]],
      ["Collector", "collector", ["Collector sites"]],
      ["SMS outbox", "sms", ["SMS outbox"]],
      ["Usage", "usage", ["Current usage", "Free-tier limits"]],
    ] as const) {
      await sections(page).getByRole("tab", { name }).click();
      await expect(page).toHaveURL(at(`/developer/connections?tab=${address}`));
      await expect(cards).toHaveText([...shown]);
    }
    await sections(page).getByRole("tab", { name: "System status" }).click();
    await page.reload();
    await expect(page).toHaveURL(at("/developer/connections?tab=status"));
    await expect(sections(page).getByRole("tab", { name: "System status" })).toHaveAttribute("aria-selected", "true");
    await expect(cards).toHaveText(["System status", "Failed ingest receipts"]);
  });

  test("every old address opens the same page under Developer", async ({ page }) => {
    for (const [from, to, card] of oldAddresses) {
      await page.goto(`/#${from}`);
      await expect(page, from).toHaveURL(at(to));
      await expect(page.getByRole("heading", { name: card, exact: true }), from).toBeVisible();
    }
  });

  test("a layout saved for App analytics still applies", async ({ page }) => {
    await collectUsage();
    await browserDb((db) => db.insert(uiLayout).values({
      pageKey: "settings.analytics",
      layout: rowsDoc(Array.from({ length: 7 }, () => row([10000], 2000)), [
        builtin("collection", 0, 0),
        { kind: "text", variant: "text", id: "how-to-read", text: "Compare one month with the next.", x: 0, y: 1, w: 1, h: 1 },
        ...["filters", "headline", "journey", "automation", "workflows"].map((id, index) => builtin(id, 0, index + 2)),
      ]),
    }));
    await page.goto("/#/company-settings/analytics");
    await expect(page).toHaveURL(/#\/developer\/analytics$/);
    await expect(page.getByText("Compare one month with the next.")).toBeVisible();
    const top = async (id: string) => (await viewBlock(page, "settings.analytics", id).boundingBox())!.y;
    expect(await top("collection")).toBeLessThan(await top("how-to-read"));
    expect(await top("how-to-read")).toBeLessThan(await top("filters"));
  });

  test("the Developer pages fit at 1280×800 with the editor open", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    for (const path of ["analytics", ...["integrations", "status", "collector", "sms", "usage"].map((name) => `connections?tab=${name}`)]) {
      await page.goto(`/#/developer/${path}`);
      const panel = page.locator("#record-panel");
      await expect(panel.locator("section.panel").first()).toBeVisible();
      await expect(sidebar(page).last()).toHaveText("Developer");
      await startEditing(page);
      for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
      await expectNoCrowdingInRow(tabRow(page));
      await expectNoCrowding(page.locator(".fixed-page-header"));
      if (path !== "analytics") await expectNoCrowding(sections(page));
      // Nobody else can be given Developer's tabs, so they have no "Who sees this".
      await expect(page.getByRole("button", { name: /^Who sees Developer/ })).toHaveCount(0);
      await cancelEditing(page);
    }
  });

  test("Navigation doesn't offer Developer to other roles", async ({ page }) => {
    await page.goto("/#/company-settings/staff?tab=navigation");
    const grid = page.getByRole("table", { name: "Navigation by role" });
    await expect(grid.getByRole("rowheader", { name: "Company settings", exact: true })).toBeVisible();
    for (const name of ["Developer", "Connections", "App analytics"])
      await expect(grid.getByRole("rowheader", { name, exact: true })).toHaveCount(0);
  });
});

databaseTest("an Admin and a Sales Manager see no Developer, and its addresses and data are refused", async ({ browser }) => {
  for (const role of ["admin", "sales_manager"] as const) {
    const page = await openAs(browser, role);
    try {
      const signedIn = page.waitForRequest((request) => request.url().includes("/api/") && Boolean(request.headers().authorization));
      await page.goto("/#/company-settings/templates");
      const authorization = (await signedIn).headers().authorization;
      await expect(page.getByRole("heading", { name: "Templates", level: 1 })).toBeVisible();
      await expect(sidebar(page).last()).toHaveText("Company settings");
      for (const name of ["Developer", "Connections", "App analytics"])
        await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
      for (const [from, to] of [["/developer", "/developer"], ...oldAddresses]) {
        await page.goto(`/#${from}`);
        await expect(page, from).toHaveURL(at(to));
        await expect(page.getByTestId("no-access"), from).toContainText("You don't have access to Developer.");
        await expect(page.locator("#record-panel"), from).toHaveCount(0);
      }
      for (const path of ["/api/admin/system-status", "/api/admin/sms-outbox", "/api/admin/connections", "/api/app-usage/report"])
        expect((await page.request.get(path, { headers: { authorization } })).status(), path).toBe(403);
    } finally {
      await page.context().close();
    }
  }
});
