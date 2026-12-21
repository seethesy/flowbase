import { existsSync, readdirSync, readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as schema from "../../../worker/db/schema";
import { APP_VERSION } from "../../../shared/version";

// Help › What's new from the changelog,
// and the version in Help's footer.
type Entry = { kind: string; text: string; area: string };
const released: { versions: { version: string; entries: Entry[] }[] } = JSON.parse(readFileSync("shared/changelog.json", "utf8"));
const current = released.versions.find((release) => release.version === APP_VERSION) ?? released.versions[0];
// A release empties changelog/unreleased/, and git keeps no empty folder.
const unreleased: Entry[] = (existsSync("changelog/unreleased") ? readdirSync("changelog/unreleased") : [])
  .filter((name) => name.endsWith(".json"))
  .flatMap((name) => [JSON.parse(readFileSync(`changelog/unreleased/${name}`, "utf8"))].flat());
const allEntries = released.versions.flatMap((release) => release.entries);

test("Help shows this version's changes grouped by kind, and the version, at 1280 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/help");
  const card = page.locator(".whats-new");
  await expect(page.getByRole("heading", { name: "What's new" })).toBeVisible();
  await expect(card).toContainText(`Version ${current.version}`);
  const kinds = ["New", "Improved", "Fixed"].filter((kind) => current.entries.some((entry) => entry.kind === kind));
  await expect(card.locator(".change-kind")).toHaveText(kinds);
  await expect(card.locator(".change-text")).toHaveCount(current.entries.length);
  await expect(card.locator(".change-text").first()).toHaveText(current.entries.find((entry) => entry.kind === kinds[0])!.text);
  await expect(card.locator(".change-area").first()).toBeVisible();
  // Nothing waiting for a release shows.
  for (const entry of unreleased) await expect(page.locator("#main-content")).not.toContainText(entry.text);
  // The ticket keys stay hidden.
  await expect(card).not.toContainText(/FLOW-\d+/);
  // The footer names the version this site runs.
  await expect(page.locator(".help-version")).toHaveText(`Flowbase version ${APP_VERSION}`);
  await startEditing(page);
  await expectNoCrowding(page.locator(".whats-new"));
  await cancelEditing(page);
  await page.getByRole("link", { name: "See all versions" }).click();
  await expect(page).toHaveURL(/#\/help\/changelog$/);
});

test("the changelog page lists every released version and search narrows the entries", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/help/changelog");
  await expect(page.getByRole("heading", { name: "What's new", level: 1 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toHaveText(/Workspace\s*\/\s*Help & resources\s*\/\s*What's new/);
  const versions = page.locator(".changelog-version");
  await expect(versions).toHaveCount(released.versions.length);
  await expect(versions.first().locator("summary")).toContainText(`Version ${released.versions[0].version}`);
  for (const entry of unreleased) await expect(page.locator("#main-content")).not.toContainText(entry.text);
  await page.getByRole("textbox", { name: "Search changes" }).fill("invoice");
  const shown = page.locator(".changelog-version .change-text");
  const matching = allEntries.filter((entry) => /invoice/i.test(`${entry.text} ${entry.area}`));
  await expect(shown).toHaveCount(matching.length);
  for (const text of await shown.allTextContents()) expect(text).toMatch(/invoice/i);
  expect(matching.length).toBeLessThan(allEntries.length);
  await page.getByRole("textbox", { name: "Search changes" }).fill("no change says this");
  await expect(page.getByText("No changes match.")).toBeVisible();
  await page.getByRole("textbox", { name: "Search changes" }).fill("");
  await choose(page.getByLabel("Areas", { exact: true }), "Help");
  await expect(shown).toHaveCount(allEntries.filter((entry) => entry.area === "Help").length);
  await startEditing(page);
  await expectNoCrowding(page.locator(".changelog-filters"));
  await cancelEditing(page);
});

test("after the version changes the note shows once, and closing it holds after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const note = page.getByRole("complementary", { name: `Flowbase was updated to v${APP_VERSION}` });
  // Someone never recorded gets no note: their version is recorded quietly.
  const recorded = page.waitForResponse((response) => response.url().endsWith("/api/auth/version-notice/dismiss") && response.ok());
  await page.goto("/#/");
  await recorded;
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(note).toHaveCount(0);

  // They last saw an older version: the note shows, with the top changes.
  await browserDb((db) => db.update(schema.users).set({ seenVersion: "0.0.1" }).where(eq(schema.users.id, signedInUser.id)));
  await page.reload();
  await expect(note).toBeVisible();
  const top = current.entries.slice(0, 3).map((entry) => entry.text);
  await expect(note.locator("li")).toHaveText(top);
  await expect(note.getByRole("link", { name: "See what's new" })).toHaveAttribute("href", "#/help/changelog");
  await expectNoCrowding(note);

  const closed = page.waitForResponse((response) => response.url().endsWith("/api/auth/version-notice/dismiss") && response.ok());
  await note.getByRole("button", { name: "Close" }).click();
  await closed;
  await expect(note).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(note).toHaveCount(0);
  const stored = await browserDb((db) => db.select({ seenVersion: schema.users.seenVersion }).from(schema.users).where(eq(schema.users.id, signedInUser.id)));
  expect(stored[0]?.seenVersion).toBe(APP_VERSION);
});
