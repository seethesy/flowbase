import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { browserDb, seedRecords, leadIdOf } from "../database";
import { fallGala, juniper } from "../fixtures";
import { seedUsers } from "../../../worker/db/seed";
import { cancelEditing, startEditing } from "../live-edit";
import { crowdingIn, expectNoCrowding } from "../no-crowding";

// Marketing and Documents: hides the Marketing
// tabs that hold only notes, counts proposals and BEOs on Documents,
// gives Documents › Overview default cards and links the two template places.
const marketing = () => seedUsers.find((user) => user.role === "marketing")!;
const tabs = (page: Page) => page.getByRole("navigation", { name: "Marketing pages" });
// Movies and Other Events are the Events tab, which starts visible.
const hiddenTabs = ["Socials", "SEO", "Website"];

// The browser tests' reset empties role_nav_hidden, so each test runs the
// migrations that hide the tabs (0165) and retire Movies and Other Events
// (0171) itself.
async function applyMigration() {
  for (const file of ["0165_flow_752_marketing_tabs_hidden", "0173_flow_779_marketing_tabs"]) {
    const text = await readFile(`drizzle/${file}.sql`, "utf8");
    await browserDb(async (db) => {
      for (const statement of text.split("--> statement-breakpoint")) await db.execute(sql.raw(statement));
    });
  }
}

test("a Marketing user sees only the Marketing tabs with content", async ({ page }) => {
  await applyMigration();
  await mockBrowserAuth(page, { userId: marketing().id });
  await page.goto("/#/marketing/overview");
  for (const name of ["Influencers", "Content", "Partners", "Events", "Orders"])
    await expect(tabs(page).getByRole("link", { name, exact: true })).toBeVisible();
  for (const name of hiddenTabs) await expect(tabs(page).getByRole("link", { name, exact: true })).toHaveCount(0);
  // A hidden page says so; the Admin can show it again.
  await page.goto("/#/marketing/socials");
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
});

test("the Admin's Marketing tabs at 1280×800 with the editor open", async ({ page }) => {
  await applyMigration();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/marketing/overview");
  await expect(tabs(page).getByRole("link", { name: "Content" })).toBeVisible();
  // The Admin's own list hides them from the normal view.
  await expect(tabs(page).getByRole("link", { name: "SEO", exact: true })).toHaveCount(0);
  await expectNoCrowding(tabs(page));
  // Live edit shows every tab, the hidden ones dimmed with a Hidden badge,
  // so the row is wider than the page and scrolls sideways
  // (.section-tabs overflow-x: auto): tabs past the edge are expected, but
  // none may overlap or touch.
  await startEditing(page);
  const seo = tabs(page).getByRole("link", { name: /^SEO/ });
  await expect(seo).toHaveClass(/nav-is-hidden/);
  await expect(seo).toContainText("Hidden");
  expect((await crowdingIn(tabs(page))).filter((problem) => problem.kind !== "outside")).toEqual([]);
  await cancelEditing(page);
});

async function seedProposalsAndBeo() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.proposals).values(Array.from({ length: 6 }, (_, n) => ({
      leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: `Proposal ${n + 1}`, stage: "pitching" as const, active: n === 0,
    })));
    await db.insert(s.beos).values({ eventId: fallGala().id });
  });
}

test("with 6 proposals the Proposals chip shows 6, at 1280×800 with the editor open", async ({ page }) => {
  await seedProposalsAndBeo();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/documents");
  const chips = page.locator(".document-type-tabs");
  await expect(chips.getByRole("button", { name: "Proposals 6" })).toBeVisible();
  await expect(chips.getByRole("button", { name: "BEOs 1" })).toBeVisible();
  await expect(chips.getByRole("button", { name: "All 7" })).toBeVisible();
  const note = page.locator(".document-made-note");
  await chips.getByRole("button", { name: "Proposals 6" }).click();
  await expect(note.getByRole("link", { name: "Proposals (6)" })).toBeVisible();
  await expect(note.getByRole("link", { name: /^BEOs/ })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(chips);
  await expectNoCrowding(note);
  await cancelEditing(page);
  await note.getByRole("link", { name: "Proposals (6)" }).click();
  await expect(page).toHaveURL(/#\/proposals$/);
});

test("Documents › Overview shows recent documents beside the pinned note, at 1280×800 with the editor open", async ({ page }) => {
  // Unlinked documents: each is its own record and document.
  await browserDb((db) => db.insert(s.attachments).values(Array.from({ length: 12 }, (_, n) => {
    const id = crypto.randomUUID();
    return { id, documentId: id, recordType: "document", recordId: id, fileName: `file-${n + 1}.pdf`, displayName: `File ${n + 1}`,
      docType: "other", status: "ready" as const, variants: [], updatedAt: new Date(Date.UTC(2026, 10, n + 1)) };
  })));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/documents/overview");
  const recent = page.getByRole("list", { name: "Recent documents" });
  // The ten changed last, newest first.
  await expect(recent.getByRole("link")).toHaveCount(10);
  await expect(recent.getByRole("link").first()).toHaveText("File 12");
  await expect(recent.getByRole("link", { name: "File 2", exact: true })).toHaveCount(0);
  await expect(page.getByText("No pinned note. Pin one from a Notes tab.")).toBeVisible();
  await startEditing(page);
  const card = page.locator('[data-block-id="recent-documents"]');
  await expect(card).toBeVisible();
  await expectNoCrowding(card);
  await cancelEditing(page);
  await recent.getByRole("link", { name: "File 12" }).click();
  await expect(page).toHaveURL(/#\/documents\/[0-9a-f-]+$/);
});

test("Document templates and Company settings › Templates link to each other, at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/documents/templates");
  await startEditing(page);
  const toSettings = page.getByRole("link", { name: "Template builder in Company settings" });
  await expect(toSettings).toBeVisible();
  await expectNoCrowding(page.locator(".page-header-right"));
  await cancelEditing(page);
  await toSettings.click();
  await expect(page).toHaveURL(/#\/company-settings\/templates$/);
  const toFiles = page.getByRole("link", { name: "Uploaded template files" });
  await startEditing(page);
  await expect(toFiles).toBeVisible();
  await expectNoCrowding(page.getByRole("region", { name: "Templates", exact: true }));
  await cancelEditing(page);
  await toFiles.click();
  await expect(page).toHaveURL(/#\/documents\/templates$/);
});
