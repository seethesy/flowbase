import { randomUUID } from "node:crypto";
import { boxOf } from "../box";
import type { Locator } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, signedInUser, type Page } from "../auth-fixture";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { eventCard, openEventTab } from "../event-page";
import { chairs, consumable, fallGala, juniper, lead } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { fakeRealtime } from "../realtime";
import type { PullListKey } from "../../../shared/pull-list";
import { taskInputSchema, taskTemplateInputSchema, type TaskInput } from "../../../shared/tasks";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { createTaskTemplate } from "../../../worker/records/tasks/task-templates";
import { createTask } from "../../../worker/records/tasks/tasks";

// The parts of the pinned event the action bar changes over any page: Food and
// Drinks in the pin menu, and the Pull Lists and Tasks popups. Invented records.
const gala = fallGala();
const eventPage = `/#/events/${gala.id}`;
const operations = `${eventPage}/operations`;
const anyPage = "/#/vendors";
// Everyone may open it.
const myTasks = "/#/tasks";
const user = (role: string) => seedUsers.find((each) => each.role === role)!;

const host = (page: Page) => page.locator("[data-action-bar]");
const pinButton = (page: Page) => host(page).locator("[data-bar-slot='pin']");
const menu = (page: Page) => page.getByRole("menu", { name: gala.title });
const menuRow = (page: Page, key: string) => menu(page).locator(`[data-row='${key}']`);
const section = (page: Page) => menu(page).getByRole("group", { name: "On This Event" });
const toggle = (page: Page, name: string) => section(page).getByRole("menuitem", { name, exact: true });
const menuTabs = (page: Page) => eventCard(page, "kitchen-menu").getByRole("tab");
const popup = (page: Page, name: "Tasks" | "Pull Lists") => page.getByRole("dialog", { name: `${name} · ${gala.title}`, exact: true });
// The page under a popup is hidden from assistive technology, so it is read by its markup.
const under = (page: Page) => page.locator("#main-content");
const sideways = (target: Locator) => target.evaluate((node) => node.scrollWidth - node.clientWidth);

async function seedGala(event: Partial<ReturnType<typeof fallGala>> = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...gala, ...event }] });
}
const pinGala = (userId = signedInUser.id) =>
  browserDb((db) => db.insert(s.actionBarPins).values({ userId, eventId: gala.id }));
async function openMenu(page: Page) {
  await expect(pinButton(page)).toHaveAccessibleName(`Pinned: ${gala.title}`);
  await pinButton(page).click();
  await expect(menu(page)).toBeVisible();
}
async function openPopup(page: Page, name: "Tasks" | "Pull Lists") {
  await openMenu(page);
  await menuRow(page, name === "Tasks" ? "tasks" : "pull_lists").click();
  await expect(popup(page, name)).toBeVisible();
  await expect(menu(page)).toHaveCount(0);
  return popup(page, name);
}
async function expectFillsPhone(page: Page, open: Locator) {
  await expect.poll(async () => {
    const box = await boxOf(open);
    return [box.x, box.y, box.width, box.height].map(Math.round);
  }).toEqual([0, 0, 390, 844]);
  const body = open.locator(".app-dialog-body");
  // The lines scroll inside it, and nothing scrolls sideways.
  expect(await body.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
  expect(await sideways(body)).toBeLessThanOrEqual(0);
  expect(await sideways(page.locator("html"))).toBeLessThanOrEqual(0);
  await expect(open.getByRole("button", { name: "Done", exact: true })).toBeInViewport();
}

test.describe("Food and Drinks in the pin menu", () => {
  // The gala with a dish on Food and a package on Drinks.
  async function seedMenu(event: Partial<ReturnType<typeof fallGala>> = {}) {
    await seedGala(event);
    await browserDb(async (db) => {
      const [risotto] = await db.insert(s.recipes).values({ name: "Mushroom risotto", category: "Mains", yieldServings: 10 }).returning();
      const [list] = await db.insert(s.kitchenMenus).values({ eventId: gala.id }).returning();
      await db.insert(s.kitchenMenuLines).values({ menuId: list.id, recipeId: risotto.id, course: "Mains", plannedQuantity: 120 });
      const [sodas] = await db.insert(s.drinkPackages).values({ name: "Synthetic sodas", type: "non_alcoholic", lines: [] }).returning();
      await db.insert(s.eventDrinks).values({ eventId: gala.id, value: { packages: [{ packageId: sodas.id, quantities: {}, removed: [] }], extras: [] } });
    });
  }

  test("Remove asks first, takes Drinks off the Menu card and leaves the menu open, and Undo puts it back", async ({ page }) => {
    await seedMenu();
    await pinGala();
    await page.goto(eventPage);
    await expect(menuTabs(page)).toHaveText(["Food", "Drinks"]);
    await openMenu(page);
    await expect(menuRow(page, "kitchen_menu").locator(".pin-menu__name")).toHaveText("Food");
    await expect(menuRow(page, "kitchen_menu")).toHaveAttribute("href", `#/kitchen/events/${gala.id}`);
    await expect(section(page).locator(".pin-menu__name")).toHaveText(["Food", "Drinks"]);
    await expect(toggle(page, "Remove Food")).toBeVisible();

    // From the keyboard, so focus has a button to come back to.
    await toggle(page, "Remove Drinks").press("Enter");
    await expect(page.getByRole("alertdialog", { name: "Remove Drinks from this event?" })).toBeVisible();
    // Escape answers the question alone: the menu stays.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(toggle(page, "Remove Drinks")).toBeFocused();
    await expect(menuTabs(page)).toHaveText(["Food", "Drinks"]);

    await toggle(page, "Remove Drinks").click();
    await answerDialog(page, "Remove");
    await expect(menuTabs(page)).toHaveText(["Food"]);
    await expect(toggle(page, "Add Drinks")).toBeVisible();
    const toast = page.getByRole("status").filter({ hasText: "Drinks removed" });
    await expect(toast).toContainText(gala.title);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(menuTabs(page)).toHaveText(["Food", "Drinks"]);
    await expect(toggle(page, "Remove Drinks")).toBeVisible();
  });

  test("Add brings Drinks back with its packages, on the event open in another browser tab too", async ({ page, context }) => {
    await seedMenu();
    await browserDb((db) => db.update(s.events).set({ cardTabs: { drinks: false } }));
    await pinGala();
    const live = await fakeRealtime(page);
    await page.goto(eventPage);
    await live.connected();
    await expect(menuTabs(page)).toHaveText(["Food"]);

    const other = await context.newPage();
    await mockBrowserAuth(other);
    await other.goto(anyPage);
    await openMenu(other);
    await toggle(other, "Add Drinks").click();
    await expect(other.getByRole("status").filter({ hasText: "Drinks added" })).toBeVisible();
    await expect(toggle(other, "Remove Drinks")).toBeVisible();
    await page.bringToFront();
    // What the server tells every open tab once the change is saved.
    live.ping(["events"]);
    await expect(menuTabs(page)).toHaveText(["Food", "Drinks"]);
    await openEventTab(page, "kitchen-menu", "Drinks");
    await expect(eventCard(page, "kitchen-menu")).toContainText("Synthetic sodas");
    await other.close();
  });

  databaseTest("someone who can't edit the event has the Food row and no On This Event", async ({ page }) => {
    const staff = user("staff");
    await seedMenu({ assistantLeadIds: [staff.id] });
    await pinGala(staff.id);
    await mockBrowserAuth(page, { userId: staff.id });
    await page.goto(myTasks);
    await openMenu(page);
    await expect(menuRow(page, "kitchen_menu")).toBeVisible();
    await expect(section(page)).toHaveCount(0);
  });

  test("a pinned lead with no event has no On This Event, and nothing opens from Tasks or Pull Lists", async ({ page }) => {
    const maya = lead({ name: "Maya Ortiz" });
    await seedLeads([maya]);
    await browserDb((db) => db.insert(s.actionBarPins).values({ userId: signedInUser.id, leadId: maya.id }));
    await page.goto(anyPage);
    await expect(pinButton(page)).toHaveAccessibleName(/^Pinned: /);
    await pinButton(page).click();
    const leadMenu = page.getByRole("menu");
    await expect(leadMenu.locator("[data-row='lead']")).toBeVisible();
    await expect(leadMenu.getByRole("group")).toHaveCount(0);
    for (const key of ["tasks", "pull_lists"]) {
      const row = leadMenu.locator(`[data-row='${key}']`);
      await expect(row).toContainText("No event yet");
      await expect(row).toHaveAttribute("aria-disabled", "true");
      // eslint-disable-next-line playwright/no-force-option -- Pressing a greyed-out row must do nothing, and Playwright presses an aria-disabled element only when forced.
      await row.click({ force: true });
    }
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("on a phone the section fits the sheet, with finger-tall buttons, and a short screen scrolls it", async ({ page }) => {
    await seedMenu();
    await pinGala();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(anyPage);
    await openMenu(page);
    await expect(section(page)).toBeVisible();
    for (const name of ["Remove Food", "Remove Drinks"]) {
      const box = (await toggle(page, name).boundingBox())!;
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
    await expectNoCrowding(menu(page));
    expect(await sideways(menu(page))).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 390, height: 420 });
    expect(await menu(page).evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
    const unpin = menu(page).getByRole("menuitem", { name: "Unpin" });
    await unpin.scrollIntoViewIfNeeded();
    await expect(unpin).toBeInViewport();
  });
});

test.describe("the Pull Lists popup", () => {
  async function seedLists(lines: { list: PullListKey; name: string; quantity: number }[],
    { event = {}, puller }: { event?: Partial<ReturnType<typeof fallGala>>; puller?: { list: PullListKey; userId: string } } = {}) {
    await seedGala(event);
    await browserDb(async (db) => {
      const [list] = await db.insert(s.pullLists).values({ eventId: gala.id }).returning();
      await db.insert(s.pullListLines).values(lines.map((line) => ({ pullListId: list.id, ...line })));
      if (puller) await db.insert(s.pullListPullers).values({ pullListId: list.id, ...puller });
    });
  }
  const threeLists: { list: PullListKey; name: string; quantity: number }[] = [
    { list: "rental", name: "Synthetic arch", quantity: 1 },
    { list: "bar", name: "Synthetic ice bins", quantity: 2 },
    { list: "misc", name: "Synthetic vases", quantity: 3 },
  ];
  const items = (root: Locator) => root.locator(".pull-lines .pull-item");
  const card = (page: Page) => eventCard(page, "pull-list");
  const openTab = (open: Locator, name: string) => open.getByRole("tab", { name, exact: true }).click();

  test("opens over the page with the event's lists, and Escape, Done, × and a press outside close it", async ({ page, isMobile }) => {
    await seedLists(threeLists);
    await pinGala();
    await page.goto(anyPage);
    const open = await openPopup(page, "Pull Lists");
    await expect(open.getByRole("tab")).toHaveText(["Rentals", "Bar", "Misc"]);
    await expect(items(open)).toHaveText(["Synthetic arch"]);
    await openTab(open, "Bar");
    await expect(items(open)).toHaveText(["Synthetic ice bins"]);
    await openTab(open, "Misc");
    await expect(items(open)).toHaveText(["Synthetic vases"]);
    await expect(open).toContainText("Changes here show on the event at once.");
    // The page stays where it was.
    await expect(page).toHaveURL(/#\/vendors$/);
    await expect(under(page).getByRole("heading", { level: 1, includeHidden: true })).toHaveText("Vendors");
    const closes: (() => Promise<unknown>)[] = [
      () => page.keyboard.press("Escape"),
      () => open.getByRole("button", { name: "Done", exact: true }).click(),
      () => open.getByRole("button", { name: "Close", exact: true }).click(),
      // On a phone the popup is the whole screen.
      ...(isMobile ? [] : [() => page.mouse.click(4, 4)]),
    ];
    // Escape, Done and Close hand the focus back to the button that opened it.
    for (const [index, close] of closes.slice(0, 3).entries()) {
      if (index) await openPopup(page, "Pull Lists");
      await close();
      await expect(open).toHaveCount(0);
      await expect(pinButton(page)).toBeFocused();
    }
    for (const close of closes.slice(3)) {
      await openPopup(page, "Pull Lists");
      await close();
      await expect(open).toHaveCount(0);
    }
    await expect(page).toHaveURL(/#\/vendors$/);
  });

  test("a line added in it, and one added on the card, are on both without a reload", async ({ page }) => {
    await seedLists(threeLists);
    await pinGala();
    await page.goto(eventPage);
    await expect(items(card(page))).toHaveText(["Synthetic arch"]);
    const open = await openPopup(page, "Pull Lists");
    await open.getByRole("combobox", { name: "Item Name", exact: true }).fill("Synthetic lanterns");
    await page.keyboard.press("Enter");
    await expect(items(open)).toHaveText(["Synthetic arch", "Synthetic lanterns"]);
    await expect(items(card(page))).toHaveText(["Synthetic arch", "Synthetic lanterns"]);
    await open.getByRole("button", { name: "Cross Off Synthetic arch" }).click();
    await expect(card(page).locator(".pull-lines > li[data-checked] .pull-item")).toHaveText(["Synthetic arch"]);
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);

    await card(page).getByRole("combobox", { name: "Item Name", exact: true }).fill("Synthetic ribbon");
    await page.keyboard.press("Enter");
    await expect(items(card(page))).toHaveCount(3);
    await openPopup(page, "Pull Lists");
    await expect(items(open)).toHaveText(["Synthetic arch", "Synthetic lanterns", "Synthetic ribbon"]);
  });

  test("Generate Pull Lists fills the tabs from the event and says which, and asks before doing it again", async ({ page }) => {
    const red = consumable("Synthetic house red", { subtype: "bar", unit: "each", onHand: 40 });
    const glass = { ...chairs(), id: randomUUID(), code: "", subtype: "equipment", name: "Wine Glass – Stemless", item: "Wine Glass", subitem: "Stemless" };
    await seedGala();
    await seedInventory({ items: [red, glass] });
    await browserDb(async (db) => {
      const [pack] = await db.insert(s.drinkPackages).values({ name: "Synthetic open bar", lines: [
        { itemId: red.id, backups: [], amount: { type: "fixed", value: 18 } },
      ] }).returning();
      await db.insert(s.eventDrinks).values({ eventId: gala.id, value: { packages: [{ packageId: pack.id, quantities: {}, removed: [] }], extras: [] } });
      await db.insert(s.associatedItems).values({ sourceType: "bar", sourceId: red.id, items: [
        { item: "Wine Glass", subitem: "Stemless", quantity: 5, basis: "source_unit", perGuests: null, countOnce: false, buffer: { mode: "none" } },
      ] });
    });
    await pinGala();
    await page.goto(eventPage);
    const open = await openPopup(page, "Pull Lists");
    await expect(open).toContainText("Nothing to pull yet.");
    // Nothing on the lists yet, so it makes them at once.
    await open.getByRole("button", { name: "Generate Pull Lists" }).click();
    await expect(page.locator(".toast")).toContainText("Generated · Rentals, Bar and Misc");
    await expect(open.getByLabel("Quantity of Wine Glass – Stemless")).toHaveValue("90");
    await expect(card(page).locator(".pull-item")).toHaveText(["Wine Glass – Stemless"]);
    await openTab(open, "Bar");
    await expect(open.getByLabel("Quantity of Synthetic house red")).toHaveValue("18");

    await open.getByRole("button", { name: "Generate Pull Lists" }).click();
    const question = page.getByRole("dialog", { name: "Generate the pull lists again?" });
    await expect(question).toContainText("Already up to date");
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(open).toBeVisible();
  });

  databaseTest("someone who only pulls Bar checks its lines off, and nothing more", async ({ page }) => {
    const puller = user("technical");
    await seedLists(threeLists, { puller: { list: "bar", userId: puller.id } });
    await pinGala(puller.id);
    await mockBrowserAuth(page, { userId: puller.id });
    await page.goto(myTasks);
    const open = await openPopup(page, "Pull Lists");
    await expect(open.getByRole("tab")).toHaveText(["Bar"]);
    await open.getByRole("button", { name: "Cross Off Synthetic ice bins" }).click();
    await expect(open.getByRole("button", { name: "Cross Off Synthetic ice bins" })).toHaveAttribute("aria-pressed", "true");
    await expect(open.getByRole("combobox")).toHaveCount(0);
    await expect(open.getByLabel(/^Quantity of /)).toHaveCount(0);
    await expect(open.getByRole("button", { name: /^(Generate|Remove|More|Add)/ })).toHaveCount(0);
  });

  test("an event with no pull lists says so, and Add puts one on it", async ({ page }) => {
    await seedGala();
    await browserDb((db) => db.update(s.events).set({ cardTabs: { rental: false, bar: false, misc: false } }));
    await pinGala();
    await page.goto(anyPage);
    const open = await openPopup(page, "Pull Lists");
    await expect(open).toContainText("This event has no pull lists.");
    await expect(open.getByRole("button", { name: "Generate Pull Lists" })).toHaveCount(0);
    await choose(open.getByRole("combobox", { name: "Add a Tab to Pull List" }), { label: "Bar" });
    await expect(open.getByRole("tab")).toHaveText(["Bar"]);
    await expect(open.getByRole("combobox", { name: "Item Name", exact: true })).toBeVisible();
  });

  test("on a phone it fills the screen and its lines scroll inside", async ({ page }) => {
    await seedLists(Array.from({ length: 25 }, (_, n) => ({ list: "rental", name: `Synthetic long table runner number ${n + 1}`, quantity: n + 1 })));
    await pinGala();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(anyPage);
    const open = await openPopup(page, "Pull Lists");
    await expect(items(open)).toHaveCount(25);
    await expectFillsPhone(page, open);
  });
});

test.describe("the Tasks popup", () => {
  const admin = user("admin");
  const seedTasks = async (inputs: TaskInput[], event: Partial<ReturnType<typeof fallGala>> = {}) => {
    await seedGala(event);
    await browserDb(async (db) => {
      for (const input of inputs) await createTask(db, null, taskInputSchema.parse({ eventId: gala.id, managerIds: [admin.id], ...input }));
    });
  };
  const four: TaskInput[] = [
    { title: "Pack linens", dueAt: "2099-11-12T15:00:00.000Z" },
    { title: "Book the band", dueAt: "2099-11-01T15:00:00.000Z", status: "done" },
    { title: "Call the florist", dueAt: "2099-11-10T15:00:00.000Z" },
    { title: "Order ice" },
  ];
  const openTitles = ["Call the florist", "Pack linens", "Order ice"];
  const names = (root: Locator) => root.locator(".task-check__name");
  const views = (open: Locator) => open.getByRole("radiogroup", { name: "Tasks Shown" }).getByRole("radio");
  const card = (page: Page) => page.locator('[data-hub-section="tasks"]').first();

  test("opens over the page with the open tasks, the finished ones on Done and both on All", async ({ page }) => {
    await seedTasks(four);
    await pinGala();
    // The order of the event's own Tasks card.
    await page.goto(operations);
    await expect(names(card(page))).toHaveText(openTitles);
    await page.goto(anyPage);
    await openMenu(page);
    await expect(menuRow(page, "tasks")).toContainText("3 open");
    await page.keyboard.press("Escape");
    const open = await openPopup(page, "Tasks");
    await expect(views(open)).toHaveText(["Open · 3", "Done · 1", "All · 4"]);
    await expect(views(open).first()).toBeChecked();
    await expect(names(open)).toHaveText(openTitles);
    await expect(open).toContainText("1 of 4 Done");
    await expect(open.getByRole("button", { name: /^(Pick Up|Drop)/ })).toHaveCount(0);
    await views(open).nth(1).click();
    await expect(names(open)).toHaveText(["Book the band"]);
    await views(open).nth(2).click();
    await expect(names(open)).toHaveText(["Book the band", ...openTitles]);
    await expect(page).toHaveURL(/#\/vendors$/);
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(pinButton(page)).toBeFocused();
    await expect(page).toHaveURL(/#\/vendors$/);
  });

  test("a task ticked, added or deleted in it is so on the card without a reload", async ({ page }) => {
    await seedTasks(four);
    await pinGala();
    await page.goto(operations);
    await expect(names(card(page))).toHaveText(openTitles);
    const open = await openPopup(page, "Tasks");
    await open.getByRole("checkbox", { name: "Done: Pack linens" }).click();
    await expect(open).toContainText("2 of 4 Done");
    await expect(card(page)).toContainText("2 of 4 Done");
    await expect(names(card(page))).toHaveText(["Call the florist", "Order ice"]);
    await open.getByPlaceholder("Add a task and press Enter").fill("Steam the tablecloths");
    await page.keyboard.press("Enter");
    await expect(names(open).filter({ hasText: "Steam the tablecloths" })).toHaveCount(1);
    await expect(names(card(page)).filter({ hasText: "Steam the tablecloths" })).toHaveCount(1);
    // The toast's Undo works over the popup, which stays open.
    await open.getByRole("button", { name: "Delete Order ice", exact: true }).click();
    await expect(names(card(page)).filter({ hasText: "Order ice" })).toHaveCount(0);
    await page.locator(".toast").filter({ hasText: "Task deleted" }).locator("button", { hasText: "Undo" }).click();
    await expect(names(open).filter({ hasText: "Order ice" })).toHaveCount(1);
    await expect(names(card(page)).filter({ hasText: "Order ice" })).toHaveCount(1);
  });

  test("a task's name opens the task over it, and Escape closes the task and then the popup", async ({ page }) => {
    await seedTasks(four);
    await pinGala();
    await page.goto(anyPage);
    const open = await openPopup(page, "Tasks");
    await open.getByRole("button", { name: "Pack linens", exact: true }).click();
    const task = page.getByRole("dialog", { name: "Pack linens", exact: true });
    await expect(task.getByRole("link", { name: "Open Task" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(task).toHaveCount(0);
    await expect(open).toBeVisible();
    await expect(open.getByRole("button", { name: "Pack linens", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
    await expect(pinButton(page)).toBeFocused();
  });

  test("Generate Tasks opens the event's suggestions, and the tasks made are in the popup", async ({ page }) => {
    await seedGala({ status: "pending", date: "2099-03-20", startsAt: "2099-03-20T22:00:00.000Z" });
    await browserDb((db) => createTaskTemplate(db, { userId: admin.id, role: "admin" }, taskTemplateInputSchema.parse({
      name: "Gala prep", autoAdd: "all", items: ["Order linens", "Print menus", "Seat plan"].map((title) => ({ title, offsetDays: -2, time: "10:00" })),
    })));
    await pinGala();
    await page.goto(anyPage);
    const open = await openPopup(page, "Tasks");
    await expect(open).toContainText("No tasks yet");
    await expect(open).toContainText("3 suggested tasks from 1 template match this event.");
    await open.getByRole("button", { name: "Generate Tasks", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Generate Tasks", exact: true });
    for (const title of ["Order linens", "Seat plan"]) await review.getByRole("checkbox", { name: `Create ${title}` }).check();
    await review.getByRole("button", { name: "Create 2 Tasks" }).click();
    await expect(review).toHaveCount(0);
    await expect(open).toBeVisible();
    await expect(views(open).first()).toHaveText("Open · 2");
    await expect(names(open)).toHaveCount(2);
    for (const title of ["Order linens", "Seat plan"]) await expect(names(open).filter({ hasText: title })).toHaveCount(1);
  });

  databaseTest("someone who sees only their own tasks sees only those", async ({ page }) => {
    // An open task with nobody on it is anyone's to pick up; one given to someone else isn't shown.
    const partTimer = user("part_time_staff");
    await seedTasks([
      { title: "Pack linens", assigneeIds: [partTimer.id] },
      { title: "Prep the canapés", assigneeIds: [user("kitchen_lead").id] },
    ], { assistantLeadIds: [partTimer.id] });
    await pinGala(partTimer.id);
    await mockBrowserAuth(page, { userId: partTimer.id });
    await page.goto(myTasks);
    const open = await openPopup(page, "Tasks");
    await expect(names(open)).toHaveText(["Pack linens"]);
    await views(open).nth(2).click();
    await expect(views(open).nth(2)).toHaveText("All · 1");
    await expect(names(open)).toHaveText(["Pack linens"]);
  });

  test("on a phone it fills the screen and its tasks scroll inside", async ({ page }) => {
    await seedTasks(Array.from({ length: 16 }, (_, n) => ({ title: `Pack the linens and the runners for long table ${n + 1}`, dueAt: "2099-11-12T15:00:00.000Z" })));
    await pinGala();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(anyPage);
    const open = await openPopup(page, "Tasks");
    await expect(names(open)).toHaveCount(16);
    await expectFillsPhone(page, open);
    // × is at the end of the name's line, above the three views.
    const [close, first] = [(await open.getByRole("button", { name: "Close", exact: true }).boundingBox())!, (await views(open).first().boundingBox())!];
    expect(close.x + close.width).toBeGreaterThan(350);
    expect(first.y).toBeGreaterThanOrEqual(close.y + close.height);
  });
});

test("at 1280×800 the pin menu and both popups aren't crowded, and the popups end above the bar", async ({ page, isMobile }) => {
  test.skip(isMobile, "Checked on desktop.");
  await seedGala();
  await seedInventory({ items: [chairs()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: gala.id }).returning();
    await db.insert(s.pullListLines).values(Array.from({ length: 20 }, (_, n) => ({ pullListId: list.id, list: "rental" as const, name: `Synthetic item ${n + 1}`, quantity: n + 1 })));
    for (let n = 1; n <= 20; n++) await createTask(db, null, taskInputSchema.parse({ eventId: gala.id, title: `Synthetic task ${n}`, dueAt: "2099-11-12T15:00:00.000Z", assigneeIds: [user("staff").id] }));
  });
  await pinGala();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(eventPage);
  await openMenu(page);
  await expect(toggle(page, "Add Drinks")).toBeVisible();
  await expectNoCrowding(menu(page));
  await page.keyboard.press("Escape");
  for (const name of ["Tasks", "Pull Lists"] as const) {
    const open = await openPopup(page, name);
    await expect(open.locator(".task-check__name, .pull-item")).toHaveCount(20);
    for (const part of [".app-dialog-head", ".app-dialog-body", ".app-dialog-actions"]) await expectNoCrowding(open.locator(part));
    const bar = (await host(page).locator(".action-bar").boundingBox())!;
    await expect.poll(async () => { const box = await boxOf(open); return box.y + box.height; }).toBeLessThanOrEqual(bar.y);
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
  }
});
