import { eq } from "drizzle-orm";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, discardQuestion, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editEvent, eventBasics, eventHeader } from "../event-page";
import { block, editRecord, expectEditing, recordHeader } from "../record-page";
import { openAs } from "../notes-card";
import { shortcutIds, shortcuts } from "../../../shared/shortcuts";
import { recipes, users } from "../../../worker/db/schema";

// Keyboard shortcuts on the running app: each one on a Windows PC's and a Mac's
// keys, where they do nothing, and where they are listed.
const path = `/#/events/${fallGala().id}`;
const seed = () => seedRecords({ clients: [juniper()], events: [fallGala()] });
const onMac = (page: Page) => page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
const shell = (page: Page) => page.locator(".app-shell");
const barIcon = (page: Page) => page.getByRole("button", { name: /^Open the Actions bar/ });
const newTask = (page: Page) => page.getByRole("dialog", { name: "New Task" });
// Loaded, with nothing focused.
async function open(page: Page, address: string, heading: string | RegExp) {
  await page.goto(address);
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  await expect(shell(page)).toBeVisible();
}
// Whether the last keys were kept from the browser (its Save page dialog).
async function watchKeys(page: Page) {
  await page.evaluate(() => window.addEventListener("keydown", (event) => {
    document.body.dataset.lastKey = `${event.key.toLowerCase()} ${event.defaultPrevented ? "kept" : "passed on"}`;
  }));
}

for (const [device, mod] of [["Windows", "Control"], ["Mac", "Meta"]] as const)
  test(`every shortcut works with ${device} keys`, async ({ page, isMobile }) => {
    test.skip(isMobile, "Shortcuts need a keyboard.");
    test.setTimeout(60_000);
    if (device === "Mac") await onMac(page);
    await seed();
    await open(page, "/#/tasks", "Tasks");

    await page.keyboard.press(`${mod}+k`);
    const search = page.getByRole("dialog", { name: "Search Your Workspace" });
    await expect(search).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(search).toHaveCount(0);

    await expect(shell(page)).toHaveAttribute("data-sidebar", "open");
    await page.keyboard.press(`${mod}+b`);
    await expect(shell(page)).toHaveAttribute("data-sidebar", "collapsed");
    await page.keyboard.press(`${mod}+b`);
    await expect(shell(page)).toHaveAttribute("data-sidebar", "open");

    await page.keyboard.press(`${mod}+j`);
    await expect(barIcon(page)).toBeVisible();
    await page.keyboard.press(`${mod}+j`);
    await expect(page.locator("[data-action-bar] [data-bar-button]").first()).toBeFocused();

    await page.keyboard.press("?");
    const list = page.getByRole("dialog", { name: "Keyboard Shortcuts" });
    await expect(list).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(list).toHaveCount(0);

    // New task and New lead open over any page.
    // Each page is on screen before the next keys: the address changes first,
    // and until the page is there the one before still takes the keys.
    for (const [keys, to, heading] of [
      ["l", /#\/leads/, "Leads"], ["e", /#\/events\/overview/, "Events Calendar"], ["t", /#\/tasks$/, "Tasks"],
      ["c", /#\/events\/overview/, "Events Calendar"], ["d", /#\/$/, "Dashboard"],
    ] as const) {
      await page.keyboard.press("g");
      await page.keyboard.press(keys);
      await expect(page, `g then ${keys}`).toHaveURL(to);
      await expect(page.getByRole("heading", { name: heading, level: 1, exact: true }), `g then ${keys}`).toBeVisible();
    }
    await page.keyboard.press("n");
    await expect(newTask(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(newTask(page)).toHaveCount(0);
    await page.keyboard.press("Shift+N");
    const newLead = page.getByRole("dialog", { name: "New Lead" });
    await expect(newLead).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(newLead).toHaveCount(0);

    // Edit, then Save, on a record.
    await page.goto(path);
    const header = eventHeader(page);
    await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await page.keyboard.press("e");
    await expect(header.getByRole("button", { name: "Save Changes", exact: true })).toBeVisible();
    const saved = page.waitForResponse((response) => response.url().includes(`/api/events/${fallGala().id}`) && response.request().method() !== "GET" && response.ok());
    await header.getByLabel("Event Name", { exact: true }).fill("Winter gala");
    await page.keyboard.press(`${mod}+s`);
    await saved;
    await expect(header.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Winter gala", level: 1 })).toBeVisible();
  });

test("saves the form that is open, and nothing with none open, without the browser's Save page", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await open(page, "/#/tasks", "Tasks");
  await watchKeys(page);
  await page.keyboard.press("Control+s");
  await expect(page.locator("body")).toHaveAttribute("data-last-key", "s kept");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.keyboard.press("n");
  // The key that opened the form isn't typed in it, and there it only types.
  const title = newTask(page).getByRole("textbox", { name: "Title" });
  await expect(title).toBeFocused();
  await expect(title).toHaveValue("");
  await page.keyboard.type("Bring dinner plates");
  await expect(title).toHaveValue("Bring dinner plates");
  await page.keyboard.press("Control+s");
  await expect(newTask(page)).toHaveCount(0);
  await expect(page.locator("#main-content").getByText("Bring dinner plates").first()).toBeVisible();
});

test("a person's own keys open and close quick actions, once however long they are held", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await browserDb((db) => db.update(users).set({ shortcuts: { "quick-actions": "mod+e" } }).where(eq(users.id, signedInUser.id)));
  await page.goto("/#/settings");
  await expect(page.locator('[data-shortcut-row="quick-actions"] td').nth(1)).toHaveText("Ctrl+E");
  await page.keyboard.down("Control");
  await page.keyboard.down("e");
  await expect(barIcon(page)).toBeVisible();
  for (let repeat = 0; repeat < 3; repeat++) await page.keyboard.down("e");
  await expect(barIcon(page)).toBeVisible();
  await page.keyboard.up("e");
  await page.keyboard.press("e");
  await expect(page.locator("[data-action-bar] [data-bar-button]").first()).toBeFocused();
  await page.keyboard.up("Control");
});

const recipePage = "recipes.detail";
async function openRecipe(page: Page) {
  const [recipe] = await browserDb((db) => db.insert(recipes).values({ name: "Synthetic pesto", category: "Mains" }).returning());
  await page.goto(`/#/recipes/${recipe.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic pesto", level: 1 })).toBeVisible();
}

test("Escape cancels a recipe's Edit: at once with nothing changed, asking with something, and after what is open over it", async ({ page, isMobile }) => {
  test.skip(isMobile, "Escape needs a keyboard.");
  await openRecipe(page);
  const edit = recordHeader(page, recipePage).getByRole("button", { name: "Edit", exact: true });
  // Outside Edit it leaves the page as it is.
  await page.keyboard.press("Escape");
  await expect(edit).toBeVisible();
  await editRecord(page, recipePage);
  await page.keyboard.press("Escape");
  await expect(edit).toBeVisible();
  await expect(discardQuestion(page)).toHaveCount(0);

  await editRecord(page, recipePage);
  const description = block(page, "at-a-glance").getByRole("textbox", { name: "Description", exact: true });
  await description.fill("Basil and pine nuts");
  // An open list closes first.
  await block(page, "at-a-glance").getByRole("combobox", { name: "Category", exact: true }).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expectEditing(page, recipePage);
  await expect(discardQuestion(page)).toHaveCount(0);
  // So does a dialog.
  await page.keyboard.press("Control+k");
  const search = page.getByRole("dialog", { name: "Search Your Workspace" });
  await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expectEditing(page, recipePage);
  await expect(discardQuestion(page)).toHaveCount(0);
  // Then it asks, and in the question it keeps editing.
  await page.keyboard.press("Escape");
  await expect(discardQuestion(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(description).toHaveValue("Basil and pine nuts");
  await page.keyboard.press("Escape");
  await discardQuestion(page).getByRole("button", { name: "Discard", exact: true }).click();
  await expect(edit).toBeVisible();
});

test("Escape cancels an event's Edit, asking about a changed name", async ({ page, isMobile }) => {
  test.skip(isMobile, "Escape needs a keyboard.");
  await seed();
  await page.goto(path);
  await editEvent(page);
  await page.keyboard.press("Escape");
  await expect(eventBasics(page)).toHaveCount(0);
  await editEvent(page);
  const name = eventHeader(page).getByLabel("Event Name", { exact: true });
  await name.fill("Winter gala");
  await page.keyboard.press("Escape");
  await expect(discardQuestion(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(discardQuestion(page)).toHaveCount(0);
  await expect(name).toHaveValue("Winter gala");
});

test("E does nothing on an event the person can't edit", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await seed();
  await page.goto(path);
  await expect(eventHeader(page).getByRole("button", { name: "Edit", exact: true })).toHaveAttribute("title", "Edit This Record (E)");
  const reader = await openAs(browser, "marketing");
  await reader.goto(path);
  await expect(reader.getByRole("heading", { name: fallGala().title, level: 1 })).toBeVisible();
  await expect(eventHeader(reader).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await reader.keyboard.press("e");
  await expect(eventHeader(reader).getByRole("button", { name: "Save Changes", exact: true })).toHaveCount(0);
  await expect(reader).toHaveURL(new RegExp(`${path.slice(1)}$`));
  await reader.context().close();
});

test("Show shortcuts and Help list every shortcut with Windows and Mac keys, and New task shows its own", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await open(page, "/#/tasks", "Tasks");
  await expect(page.locator(".fixed-page-header, .page-header").getByRole("button", { name: "New Task" }).first()).toHaveAttribute("title", "New Task (N)");
  await page.goto("/#/help");
  const help = page.locator("#main-content .shortcut-table");
  await expect(help).toBeVisible();
  await page.keyboard.press("?");
  const list = page.getByRole("dialog", { name: "Keyboard Shortcuts" }).locator(".shortcut-table");
  for (const table of [help, list]) {
    await expect(table.locator("thead th")).toHaveText(["Action", "Windows", "Mac"]);
    await expect(table.locator(".shortcut-group")).toHaveText(["General", "Create", "Go to"]);
    await expect(table.locator("[data-shortcut-row]")).toHaveCount(shortcutIds.length);
    for (const id of shortcutIds) await expect(table.locator(`[data-shortcut-row="${id}"] td`).first()).toHaveText(shortcuts[id].name);
    await expect(table.locator('[data-shortcut-row="search"] td')).toHaveText(["Search", "Ctrl+K", "⌘K"]);
    await expect(table.locator('[data-shortcut-row="go-leads"] td')).toHaveText(["Go to Leads", "G then L", "G then L"]);
  }
});

test("a Mac's keys come first on a Mac", async ({ page, isMobile }) => {
  test.skip(isMobile, "Shortcuts need a keyboard.");
  await onMac(page);
  await page.goto("/#/help");
  await expect(page.locator("#main-content .shortcut-table thead th")).toHaveText(["Action", "Mac", "Windows"]);
  await expect(page.locator(".global-search-trigger")).toHaveAttribute("title", "Search (⌘K)");
});

test("Help and Show shortcuts fit at 1280×800 with the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "/#/help", "Help & Resources");
  await startEditing(page);
  await expectNoCrowding(page.locator("#main-content .shortcut-table"));
  await page.keyboard.press("?");
  const list = page.getByRole("dialog", { name: "Keyboard Shortcuts" });
  await expect(list.locator(".shortcut-table")).toBeVisible();
  await expectNoCrowding(list);
  // A press on its words would edit them, as on any words outside the page.
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await cancelEditing(page);
});
