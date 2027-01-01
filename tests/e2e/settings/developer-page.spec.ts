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
const tabRow = (page: Page) => page.getByRole("navigation", { name: "Developer Pages" });
const tab = (page: Page, name: string) => tabRow(page).getByRole("link", { name, exact: true });
const sections = (page: Page) => page.getByRole("tablist", { name: "Sections" });
const subTabs = ["Integrations", "System Status", "Collector", "SMS Outbox", "Usage"];
// The former addresses, and where each opens.
const oldAddresses = [
  ["/company-settings/connections", "/developer/connections", "DocuSign"],
  ["/company-settings/connections?tab=status", "/developer/connections?tab=status", "System Status"],
  ["/settings?view=connections&tab=sms", "/developer/connections?tab=sms", "SMS Outbox"],
  ["/settings/collector", "/developer/connections?tab=collector", "Collector Sites"],
  ["/settings/usage", "/developer/connections?tab=usage", "Current Usage"],
  ["/settings/operations", "/developer/connections?tab=status", "Failed Ingest Receipts"],
  ["/company-settings/analytics", "/developer/analytics", "Workflows"],
  ["/settings?view=analytics", "/developer/analytics", "Workflows"],
  ["/company-settings/staff?tab=roles", "/developer/roles", "Areas"],
  ["/company-settings/imports", "/developer/imports", "Recent Imports"],
  ["/settings?view=records&card=imports", "/developer/imports", "Recent Imports"],
  ["/company-settings/navigation", "/developer/navigation", "Navigation"],
  ["/company-settings/staff?tab=navigation", "/developer/navigation", "Navigation"],
] as const;
const at = (path: string) => new RegExp(`#${path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`);

test.describe("for a Software Engineer", () => {
  test.use({ signInAs: "software_engineer" });

  test("Developer is the last heading, with its five tabs, and Company settings has none of them", async ({ page }) => {
    await page.goto("/#/company-settings/company");
    await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Company Settings Pages" }).getByRole("link"))
      .toHaveText(["Company", "Staff", "Setup", "History"]);
    await expect(sidebar(page).last()).toHaveText("Developer");
    await sidebar(page).last().click();
    await expect(page).toHaveURL(/#\/developer\/roles$/);
    await expect(page.getByRole("heading", { name: "Roles & Access", level: 1 })).toBeVisible();
    await expect(tabRow(page).getByRole("link")).toHaveText(["Roles & Access", "App Analytics", "Connections", "Imports", "Navigation"]);
    await expect(sidebar(page).last()).toHaveAttribute("aria-current", "page");
    await tab(page, "Connections").click();
    await expect(page).toHaveURL(/#\/developer\/connections$/);
    await expect(tab(page, "Connections")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Developer\s*\/\s*Connections/);
    await page.goBack();
    await expect(page).toHaveURL(/#\/developer\/roles$/);
    await expect(tab(page, "Roles & Access")).toHaveAttribute("aria-current", "page");
  });

  test("Connections has its five sub-tabs, each with its own cards, and a reload stays on System status", async ({ page }) => {
    await page.goto("/#/developer/connections");
    await expect(sections(page).getByRole("tab")).toHaveText(subTabs);
    const cards = page.locator("#sub-panel section.panel h2");
    await expect(cards).toHaveCount(7);
    for (const [name, address, shown] of [
      ["System Status", "status", ["System Status", "Failed Ingest Receipts"]],
      ["Collector", "collector", ["Collector Sites"]],
      ["SMS Outbox", "sms", ["SMS Outbox", "Monthly Text Limit"]],
      ["Usage", "usage", ["Current Usage", "Free-Tier Limits"]],
    ] as const) {
      await sections(page).getByRole("tab", { name }).click();
      await expect(page).toHaveURL(at(`/developer/connections?tab=${address}`));
      await expect(cards).toHaveText([...shown]);
    }
    await sections(page).getByRole("tab", { name: "System Status" }).click();
    await page.reload();
    await expect(page).toHaveURL(at("/developer/connections?tab=status"));
    await expect(sections(page).getByRole("tab", { name: "System Status" })).toHaveAttribute("aria-selected", "true");
    await expect(cards).toHaveText(["System Status", "Failed Ingest Receipts"]);
  });

  test("every old address opens the same page under Developer", async ({ page }) => {
    for (const [from, to, card] of oldAddresses) {
      await page.goto(`/#${from}`);
      await expect(page, from).toHaveURL(at(to));
      await expect(page.getByRole("heading", { name: card, exact: true }), from).toBeVisible();
    }
  });

  test("the Monthly Text Limit is saved beside the SMS Outbox", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/#/developer/connections?tab=sms");
    const limit = page.getByRole("spinbutton", { name: "Texts Per Calendar Month" });
    const outbox = (await page.getByRole("heading", { name: "SMS Outbox", exact: true }).last().boundingBox())!;
    const card = (await page.getByRole("heading", { name: "Monthly Text Limit", exact: true }).boundingBox())!;
    expect(card.x).toBeGreaterThan(outbox.x + outbox.width);
    const save = page.locator("section.panel", { has: page.getByRole("heading", { name: "Monthly Text Limit", exact: true }) }).getByRole("button", { name: "Save", exact: true });
    await expect(save).toBeDisabled();
    await limit.fill("321");
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Monthly text limit saved." })).toBeVisible();
    await expect(save).toBeDisabled();
    await page.reload();
    await expect(limit).toHaveValue("321");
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
    for (const path of ["roles", "analytics", "imports", ...["integrations", "status", "collector", "sms", "usage"].map((name) => `connections?tab=${name}`)]) {
      await page.goto(`/#/developer/${path}`);
      const panel = page.locator("#record-panel");
      await expect(panel.locator("section.panel").first()).toBeVisible();
      await expect(sidebar(page).last()).toHaveText("Developer");
      await startEditing(page);
      for (const card of await panel.locator("section.panel h2").all()) await expect(card).toBeVisible();
      await expectNoCrowdingInRow(tabRow(page));
      await expectNoCrowding(page.locator(".fixed-page-header"));
      if (path.startsWith("connections")) await expectNoCrowding(sections(page));
      // Nobody else can be given Developer's tabs, so they have no "Who sees this".
      await expect(page.getByRole("button", { name: /^Who Sees Developer/ })).toHaveCount(0);
      await cancelEditing(page);
    }
  });

  test("Navigation doesn't offer Developer to other roles", async ({ page }) => {
    await page.goto("/#/developer/navigation");
    const tree = page.getByRole("list", { name: "Sidebar Headings" });
    await expect(tree.getByRole("listitem", { name: "Company Settings", exact: true })).toBeVisible();
    await expect(tree.getByRole("listitem", { name: "Developer", exact: true })).toHaveCount(0);
    for (const name of ["Developer", "Connections", "App Analytics", "Imports", "Navigation"])
      await expect(tree.getByRole("button", { name: new RegExp(`^Visible to: (Developer › )?${name}$`) })).toHaveCount(0);
  });
});

databaseTest("an Admin and a Sales Manager see no Developer, and its addresses and data are refused", async ({ browser }) => {
  for (const role of ["admin", "sales_manager"] as const) {
    const page = await openAs(browser, role);
    try {
      const signedIn = page.waitForRequest((request) => request.url().includes("/api/") && Boolean(request.headers().authorization));
      await page.goto("/#/company-settings/company?tab=templates");
      const authorization = (await signedIn).headers().authorization;
      await expect(page.getByRole("heading", { name: "Company", level: 1 })).toBeVisible();
      await expect(sidebar(page).last()).toHaveText("Company Settings");
      for (const name of ["Developer", "Connections", "App Analytics", "Imports", "Navigation"])
        await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
      for (const [from, to] of [["/developer", "/developer"], ...oldAddresses]) {
        await page.goto(`/#${from}`);
        await expect(page, from).toHaveURL(at(to));
        await expect(page.getByTestId("no-access"), from).toContainText("You don't have access to Developer.");
        await expect(page.locator("#record-panel"), from).toHaveCount(0);
      }
      for (const path of ["/api/admin/system-status", "/api/admin/sms-outbox", "/api/admin/connections", "/api/app-usage/report", "/api/roles/holders", "/api/imports"])
        expect((await page.request.get(path, { headers: { authorization } })).status(), path).toBe(403);
    } finally {
      await page.context().close();
    }
  }
});
