import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { backupRuns, jobs, systemHealth } from "../../../worker/db/schema";
import { eq } from "drizzle-orm";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Developer › Connections › System status.
test.use({ signInAs: "software_engineer" });

test("status, failed-job retry and Check now on the real Worker", async ({ page }) => {
  const jobId = await browserDb(async (db) => {
    await db.insert(systemHealth).values({ key: "cron", lastCompletedAt: new Date() }).onConflictDoUpdate({ target: systemHealth.key, set: { lastCompletedAt: new Date() } });
    const [job] = await db.insert(jobs).values({ type: "example.work", payload: {}, status: "failed", attempts: 5, lastError: "The service could not be reached.", idempotencyKey: crypto.randomUUID() }).returning();
    await db.insert(backupRuns).values({ runId: crypto.randomUUID(), startedAt: new Date(), finishedAt: new Date(), status: "passed", restore: "passed", dumpBytes: 100, tables: 10, expectedTables: 10, migrations: 2, expectedMigrations: 2 });
    return job.id;
  });
  await page.goto("/#/developer/connections?tab=status");
  const card = page.locator(".system-status-card");
  await expect(card).toContainText("Running");
  await expect(card).toContainText("1 failed");
  await expect(card).toContainText("Passed");
  await expect(card).toContainText("Not configured");
  await expect(card).toContainText("Supabase Storage");
  await card.getByRole("button", { name: "Show Failed Jobs" }).click();
  await expect(card).toContainText("The service could not be reached.");
  await card.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(card).toContainText("0 failed");
  expect(await browserDb(async (db) => (await db.select().from(jobs).where(eq(jobs.id, jobId)))[0].status)).toBe("pending");
  await browserDb(async (db) => {
    await db.update(jobs).set({ status: "succeeded" }).where(eq(jobs.id, jobId));
    await db.update(backupRuns).set({ finishedAt: new Date(Date.now() - 37 * 3_600_000) });
    await db.insert(backupRuns).values({ runId: crypto.randomUUID(), startedAt: new Date(), finishedAt: new Date(), status: "failed", restore: "failed" });
  });
  const checked = page.waitForResponse((r) => r.url().endsWith("/api/admin/system-status"));
  await card.getByRole("button", { name: "Check Now" }).click();
  const refreshed = await (await checked).json();
  expect(Date.now() - Date.parse(refreshed.checkedAt)).toBeLessThan(10_000);
  await expect(card).toContainText("Missed: last");
  await expect(card.getByText("Failed", { exact: true })).toBeVisible();
});

test("all status rows and controls fit at 1280×800 with the editor open", async ({ page }) => {
  await browserDb(async (db) => {
    await db.insert(jobs).values({ type: "example.layout", payload: {}, status: "failed", attempts: 5, lastError: "The service could not be reached.", idempotencyKey: crypto.randomUUID() });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/developer/connections?tab=status");
  const card = page.locator(".system-status-card");
  await expect(card.getByRole("button", { name: "Check Now" })).toBeVisible();
  await card.getByRole("button", { name: "Show Failed Jobs" }).click();
  await startEditing(page);
  await card.getByRole("button", { name: "Check Now" }).scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "Check Now" })).toBeVisible();
  await expectNoCrowding(card.locator(".system-status-actions"));
  await card.getByRole("button", { name: "Retry", exact: true }).scrollIntoViewIfNeeded();
  await expect(card.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  await expectNoCrowding(card.locator(".system-status-failure"));
  for (const row of await card.locator(".system-status-row").all()) {
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeVisible();
    await expectNoCrowding(row);
  }
});

test("healthy configured services show no attention warning", async ({ page }) => {
  let checks = 0;
  await browserDb(async (db) => {
    await db.insert(systemHealth).values({ key: "cron", lastCompletedAt: new Date() }).onConflictDoUpdate({ target: systemHealth.key, set: { lastCompletedAt: new Date() } });
    await db.insert(backupRuns).values({ runId: crypto.randomUUID(), startedAt: new Date(), finishedAt: new Date(), status: "passed", restore: "passed" });
  });
  // CI has no production hostname or email credentials. Keep the real DB facts
  // and supply only those external configuration values.
  await page.route("**/api/admin/system-status", async (route) => {
    checks++;
    const response = await route.fetch();
    const body = await response.json();
    body.appUrl = new URL(route.request().url()).origin;
    body.email = { configured: true, sender: "status@example.com", lastSentAt: new Date().toISOString() };
    await route.fulfill({ response, json: body });
  });
  await page.goto("/#/developer/connections?tab=status");
  const card = page.locator(".system-status-card");
  await expect(card).toContainText("Configured");
  await expect(card.locator('[data-attention="true"]')).toHaveCount(0);
  await expect(card).not.toContainText("need attention");
  expect(checks).toBe(1);
});
