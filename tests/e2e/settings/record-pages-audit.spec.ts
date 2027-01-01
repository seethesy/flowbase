import type { Locator } from "@playwright/test";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { boxOf } from "../box";
import { browserDb, seedInventory, seedRecords } from "../database";
import { chairs, fallGala, juniper } from "../fixtures";
import { cancelEditing, inspector, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { cancelRecord, editRecord } from "../record-page";
import { cardGaps, seedOrderList, seedRecipe } from "../record-pages";
import { builtin, GAP, putLayout, row, rowsDoc, selectBlock, stacked, stackRow } from "./page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { createTask } from "../../../worker/records/tasks/tasks";

// Record pages, at 1280×800 with the editor open
// for crowding: each fact once and emails on one line, overdue
// tasks and the task table's quiet actions, and part names in the
// editor's Parts list.
const block = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
const glance = (page: Page) => page.locator('section[aria-label="At a Glance"]').first();
const today = () => utcToBusinessTime(new Date()).date;
const inDays = (days: number, time = "12:00") => businessTimeToUtc(addLocalDays(today(), days), time).toISOString();
const seedTask = (input: TaskInput) =>
  browserDb((db) => createTask(db, null, taskInputSchema.parse({ managerIds: [signedInUser.id], ...input })));
// --warning, the warning colour.
const WARNING = "rgb(146, 64, 14)";

async function open(page: Page, path: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(path);
}

const widthOf = async (locator: Locator) => (await locator.boundingBox())?.width ?? 0;

test("the task page shows Status and Due once, in the header and At a glance", async ({ page }) => {
  const taskId = await seedTask({ title: "Synthetic linen count", status: "in_progress", dueAt: inDays(3, "17:00"), assigneeIds: [signedInUser.id] });
  await open(page, `/#/tasks/${taskId}`);
  await expect(glance(page).locator('[data-glance="dueAt"]')).toBeVisible();
  const main = page.locator("#main-content");
  await expect(main.locator(".field-label, dt").filter({ hasText: /^Due$/ })).toHaveCount(1);
  await expect(main.locator(".field-label, dt").filter({ hasText: /^Status$/ })).toHaveCount(1);
  await expect(block(page, "details")).toContainText("No description.");
  await startEditing(page);
  await expectNoCrowding(block(page, "details"));
});

test("a long staff email stays on one line with the whole address on hover and a copy button", async ({ page }) => {
  const email = "synthetic.banquet.captain.with.a.long.address@example-catering-company.com";
  const [member] = await browserDb((db) => db.insert(s.users).values({
    email, name: "Robin Example", mobile: "202-555-7715", role: "staff", status: "active", hasAccount: false,
  }).returning({ id: s.users.id }));
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, `/#/staff/${member.id}`);

  const profile = block(page, "staff-facts");
  const tile = profile.locator(".info-grid > div").filter({ hasText: email });
  const value = tile.locator(".email-text__value");
  await expect(value).toHaveText(email);
  await expect(value).toHaveAttribute("title", email);
  await expect(value).toHaveCSS("white-space", "nowrap");
  await expect(value).toHaveCSS("text-overflow", "ellipsis");
  // One line: the value is no taller than one line of its text.
  const lineHeight = await value.evaluate((element) => parseFloat(getComputedStyle(element).lineHeight) || 20);
  expect((await value.boundingBox())!.height).toBeLessThanOrEqual(lineHeight + 2);
  await tile.getByRole("button", { name: `Copy ${email}`, exact: true }).click();
  await expect(tile.getByRole("button", { name: `Copied ${email}`, exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(email);

  // Name is the title, so the card doesn't repeat it; each fact is there once.
  const label = (text: string) => profile.locator(".field-label").filter({ hasText: new RegExp(`^${text}$`) });
  await expect(label("Name")).toHaveCount(0);
  for (const text of ["Phone", "Email", "Secondary Email"]) await expect(label(text)).toHaveCount(1);
  await startEditing(page);
  await expectNoCrowding(profile);
});

test("a client's Events and a venue's Event history are full width; the log form is open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await open(page, `/#/clients/${juniper().id}`);
  const events = block(page, "events");
  await expect(events).toBeVisible();
  await expect.poll(async () => Math.abs((await widthOf(events)) - (await widthOf(block(page, "at-a-glance"))))).toBeLessThanOrEqual(2);
  // Wide, so no event cell is cut short.
  const cut = await events.locator("td").evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).length);
  expect(cut).toBe(0);

  const log = block(page, "communications");
  await expect(log.getByRole("form", { name: "Log Conversation" })).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(log);

  const venueId = "d0000000-0000-4000-8000-000000000749";
  await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "The Glasshouse", address: "100 Garden Way" }));
  await open(page, `/#/venues/${venueId}`);
  const history = block(page, "event-history");
  await expect(history).toBeVisible();
  await expect.poll(async () => Math.abs((await widthOf(history)) - (await widthOf(block(page, "at-a-glance"))))).toBeLessThanOrEqual(2);
});

test("an inventory item's facts sit in two columns with plain labels", async ({ page }) => {
  await seedInventory({ items: [chairs()] });
  await open(page, `/#/inventory/${chairs().id}`);
  const facts = block(page, "item-facts");
  const grid = facts.locator(".item-facts-grid");
  await expect(grid).toBeVisible();
  const columns = await grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ").length);
  expect(columns).toBe(2);
  await expect(facts).not.toContainText("Item *");
  await startEditing(page);
  await expectNoCrowding(facts);
});

test("the dashboard says Overdue, in the warning colour", async ({ page }) => {
  await seedTask({ title: "Synthetic late delivery", assigneeIds: [signedInUser.id], dueAt: inDays(-2) });
  await seedTask({ title: "Synthetic future delivery", assigneeIds: [signedInUser.id], dueAt: inDays(2) });
  await open(page, "/#/");
  // The home dashboard's My Tasks card: its row for the task (a list item, or
  // a table row once the Admin has turned it into a task list card).
  const mine = page.locator(".dashboard-card--my-tasks, [data-card-id=\"my-tasks\"]").first();
  await expect(mine).toContainText("Synthetic late delivery");
  const lateRow = mine.locator("li, tr").filter({ hasText: "Synthetic late delivery" });
  await expect(lateRow).toContainText("Overdue");
  await expect(lateRow.locator(".dashboard-task-due--overdue, .due-cell__flag")).toHaveCSS("color", WARNING);
  await expect(mine.locator("li, tr").filter({ hasText: "Synthetic future delivery" })).not.toContainText("Overdue");
  await startEditing(page);
  await expectNoCrowding(mine);
});

test("Team tasks are by due date (overdue first, none last) with quiet row actions", async ({ page }) => {
  await seedTask({ title: "Synthetic later", dueAt: inDays(6) });
  await seedTask({ title: "Synthetic no date" });
  await seedTask({ title: "Synthetic overdue", dueAt: inDays(-1) });
  await seedTask({ title: "Synthetic soon", dueAt: inDays(1) });
  await open(page, "/#/tasks/all");
  const table = page.getByRole("region", { name: "Tasks" });
  await expect(table.locator("a.task-title")).toHaveText(["Synthetic overdue", "Synthetic soon", "Synthetic later", "Synthetic no date"]);
  // Pick Up and Delete are bare icons, and there is no row menu.
  await expect(table.getByRole("row").locator(".btn-primary")).toHaveCount(0);
  const row = table.getByRole("row", { name: /Synthetic soon/ });
  await expect(row.getByRole("button", { name: "Pick Up Synthetic soon", exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Delete Synthetic soon", exact: true })).toBeVisible();
  await expect(row.getByRole("combobox", { name: /^More for/ })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(row);
});

// Every name in a built-in card's Parts list is words: no wording key, and no
// other page's card name.
async function expectPartNames(page: Page, pageKey: string, name: string) {
  await (await selectBlock(page, pageKey, name)).getByRole("button", { name: `Edit ${name}`, exact: true }).click();
  const parts = inspector(page).getByRole("list", { name: `${name} Parts` });
  await expect(parts.getByRole("button").first()).toBeVisible();
  const names = await parts.getByRole("button").allTextContents();
  for (const part of names) {
    expect(part).not.toMatch(/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i);
    expect(part).not.toBe("Leads Table");
  }
  return names;
}

test("the Proposals Parts list names every part in words", async ({ page }) => {
  await open(page, "/#/proposals");
  await startEditing(page);
  expect(await expectPartNames(page, "proposals.library", "Proposal Files")).toContain("Search Box");
});

test("the Schedule's Staffing Parts list names every part in words", async ({ page }) => {
  const gala = "c4100000-0000-4000-8000-000000000751";
  const on = (days: number, time: string) => businessTimeToUtc(addLocalDays(today(), days), time);
  await browserDb(async (db) => {
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on(3, "17:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on(3, "16:00"), endsAt: on(3, "23:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: null });
  });
  await open(page, "/#/staffing/schedule");
  await expect(page.getByRole("table", { name: "Staffing Sheet" })).toBeVisible();
  await startEditing(page);
  await expectPartNames(page, "staffing.schedule", "Staffing");
});

// The cards of these pages differ most in how much they hold: each ends where
// its content does and the next one starts a grid gap below it.
test.describe("the gap under a card", () => {
  const pages = [
    { name: "recipe", key: "recipes.detail", card: "Directions", block: "method", seed: async () => `/#/recipes/${(await seedRecipe({ name: "Synthetic pesto pasta", steps: ["Boil the pasta.", "Toss it with the pesto."] })).id}` },
    // On a wide screen each of its columns is one card.
    { name: "menu item", key: "recipes.menu-item", card: "Notes", block: "notes", alone: true, seed: async () => `/#/recipes/${(await seedRecipe({ kind: "menu_item", name: "Synthetic chip bags" })).id}` },
    { name: "order list", key: "inventory.order-detail", card: "Approval", block: "approval", seed: () => seedOrderList(1) },
  ];
  const expectGaps = (page: Page, key: string, alone = false) =>
    expect(async () => {
      const gaps = await cardGaps(page, key);
      expect(gaps.length > 0).toBe(!alone);
      for (const gap of gaps) expect(Math.abs(gap - GAP)).toBeLessThanOrEqual(1);
    }).toPass({ timeout: 5_000 });

  for (const { name, key, card, block: id, alone, seed } of pages)
    test(`is the grid gap down each column of the ${name} page, with a card folded, in Edit and at 390 wide, and the page is uncrowded in the editor`, async ({ page }) => {
      await open(page, await seed());
      const shown = block(page, id);
      await expect(shown.getByRole("heading", { name: card, exact: true })).toBeVisible();
      await expectGaps(page, key, alone);
      const whole = (await boxOf(shown)).height;
      await shown.getByRole("button", { name: `Fold ${card}`, exact: true }).click();
      await expect.poll(async () => (await boxOf(shown)).height).toBeLessThan(whole - 20);
      await expectGaps(page, key, alone);
      await shown.getByRole("button", { name: `Unfold ${card}`, exact: true }).click();
      await expect.poll(async () => Math.abs((await boxOf(shown)).height - whole)).toBeLessThanOrEqual(1);
      // Edit makes the cards taller or shorter; Cancel puts them back.
      await editRecord(page, key);
      await expectGaps(page, key, alone);
      await cancelRecord(page, key);
      await expectGaps(page, key, alone);
      await startEditing(page);
      await expectNoCrowding(shown.first());
      await cancelEditing(page);

      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.locator(".page-cards")).toBeVisible();
      await expectGaps(page, key);
    });

  for (const vendors of [1, 7])
    test(`is the same between Add Items and ${vendors === 1 ? "one vendor's card" : `the cards of ${vendors} vendors`}`, async ({ page }) => {
      await open(page, await seedOrderList(vendors));
      const cards = block(page, "vendors").locator(".order-vendor .panel");
      const add = block(page, "vendors").getByRole("button", { name: "Add Items", exact: true });
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await expect(cards).toHaveCount(vendors);
        await expect(async () => {
          const boxes = [await boxOf(add), ...(await cards.evaluateAll((panels) => panels.map((panel) => panel.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height }))))];
          for (const [index, box] of boxes.slice(1).entries()) expect(Math.abs(box.y - (boxes[index].y + boxes[index].height) - GAP), `card ${index + 1} at ${width}`).toBeLessThanOrEqual(1);
        }).toPass({ timeout: 5_000 });
      }
    });

  test("follows a card with a saved height, which keeps it", async ({ page }) => {
    await open(page, await pages[0].seed());
    const left = ["method", "ingredients"];
    const right = ["notes", "associated-items"];
    // Directions at 40% of the reference screen, 360 px: more than its two steps take.
    const saved = await putLayout(page, "recipes.detail", rowsDoc([
      row([10000], 500),
      row([6667, 3333], 6000, { stacks: [
        { x: 0, w: 1, rows: left.map((id) => stackRow([10000], id === "method" ? 4000 : 500)) },
        { x: 1, w: 1, rows: right.map(() => stackRow([10000], 500)) },
      ] }),
    ], [builtin("at-a-glance", 0, 0), ...left.map((id, sub) => stacked(id, 1, 0, sub)), ...right.map((id, sub) => stacked(id, 1, 1, sub))]));
    expect(saved.status).toBe(200);
    await page.reload();
    await expect.poll(async () => Math.abs((await boxOf(block(page, "method"))).height - 360)).toBeLessThanOrEqual(1);
    await expectGaps(page, "recipes.detail");
  });
});
