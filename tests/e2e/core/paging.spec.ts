import { choose, optionTexts } from "../dropdown";
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";

// With 600 clients, the one that sorts last is found from the
// Clients screen's search and from the event form's client picker, although the
// first page holds only 100.
test("a client beyond the first page is found by searching", async ({ page }) => {
  await browserDb((db) =>
    db.execute(sql`
      insert into clients (name, kind)
      select 'Client ' || lpad(n::text, 3, '0'), 'organization'
      from generate_series(1, 599) as n
      union all select 'Zinnia Hall', 'organization'
    `),
  );

  await page.goto("/#/sales/network");
  await expect(page.getByText("100+ clients", { exact: true })).toBeVisible();
  await expect(page.getByText("Zinnia Hall", { exact: true })).toHaveCount(0);
  await page.getByPlaceholder("Search clients or contacts…").fill("Zinnia");
  await expect(page.getByText("1 clients", { exact: true })).toBeVisible();
  await page.getByRole("row", { name: /Zinnia Hall/ }).getByRole("cell").first().click();
  await expect(
    page.getByRole("heading", { name: "Zinnia Hall", level: 1 }),
  ).toBeVisible();

  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByLabel(/^Client(?! (Name|Type|Email|Phone)$)/);
  await expect.poll(() => optionTexts(picker)).not.toContain("Zinnia Hall");
  // The Client box's own search asks the server as you type.
  await picker.click();
  await page.locator(".fb-select-search").last().fill("Zinnia");
  await page.getByRole("listbox").last().getByRole("option", { name: "Zinnia Hall", exact: true }).click();
  // The chosen client shows as a bubble with × in place of the picker.
  await expect(dialog.locator(".picked-bubble")).toContainText("Zinnia Hall");
});

// The pager fetches the next API page when a page needs its rows.
test("the clients list loads further pages as the pager needs them", async ({ page }) => {
  await browserDb((db) =>
    db.execute(sql`
      insert into clients (name, kind)
      select 'Client ' || lpad(n::text, 3, '0'), 'organization'
      from generate_series(1, 150) as n
    `),
  );
  await page.goto("/#/sales/network");
  await expect(page.getByText("100+ clients", { exact: true })).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Rows Per Page" }), "100");
  await page.getByRole("button", { name: "Next Page" }).click();
  await expect(page.getByText("150 clients", { exact: true })).toBeVisible();
  await expect(page.locator(".pagination")).toContainText("101–150 of 150");
  await expect(page.getByRole("button", { name: /Load More/ })).toHaveCount(0);
});

// Export CSV writes every client matching the search, not
// just the first page on screen, in the table's current sort.
test("exports every matching client, not just the loaded page, in the current sort", async ({
  page,
}) => {
  await browserDb((db) =>
    db.execute(sql`
      insert into clients (name, kind)
      select 'Gala Client ' || lpad(n::text, 3, '0'), 'organization'
      from generate_series(1, 250) as n
      union all
      select 'Aster ' || lpad(n::text, 3, '0'), 'organization'
      from generate_series(1, 50) as n
    `),
  );
  await page.goto("/#/sales/network");
  // The non-matching clients sort first, so the unfiltered first page shows them.
  await expect(page.getByText("Aster 001", { exact: true })).toBeVisible();
  // The search is debounced: wait until the filtered list is on screen, since
  // the export uses the search the list is showing.
  const searched = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/clients" &&
      new URL(response.url()).searchParams.get("search") === "Gala Client",
  );
  await page.getByPlaceholder("Search clients or contacts…").fill("Gala Client");
  await searched;
  await expect(page.getByText("Aster 001", { exact: true })).toHaveCount(0);
  await expect(page.getByText("100+ clients", { exact: true })).toBeVisible();
  // Sort by name, descending (second click).
  const sort = page.locator("th").getByRole("button", { name: /^Client/ });
  await sort.click();
  await sort.click();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^clients-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = (await readFile((await file.path())!, "utf8"))
    .replace(/^\ufeff/, "")
    .trimEnd()
    .split("\r\n");
  expect(lines[0].startsWith("Client,")).toBe(true);
  expect(lines).toHaveLength(251);
  expect(lines[1].startsWith("Gala Client 250,")).toBe(true);
  expect(lines.at(-1)!.startsWith("Gala Client 001,")).toBe(true);
  expect(lines.some((line) => line.startsWith("Aster "))).toBe(false);
  await expect(page.getByRole("button", { name: "Export CSV" })).toBeEnabled();
});
