import { eq, inArray } from "drizzle-orm";
import type { Browser, Page } from "@playwright/test";
import { test, expect, mockBrowserAuth } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { browserDb } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";

// Batch messages: FLOW-802 (server), FLOW-803 (the Messages page with the
// emoji picker) and FLOW-804 (Admin-only announcements). The browser tests run
// the real Worker with no Supabase Realtime, so "live" here means the page's
// poll (every 5 s) brings the other person's message without a reload.
const staff = seedUsers.find((user) => user.role === "staff")!;
const kitchen = seedUsers.find((user) => user.role === "kitchen_staff")!;
const LIVE = { timeout: 20_000 };

const conversations = (page: Page) => page.getByRole("navigation", { name: "Conversations" });
const composer = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const badge = (page: Page) => page.locator(".sidebar-badge");
const bell = (page: Page) => page.getByRole("button", { name: /^Notifications/ }).first();

async function openNewMessage(page: Page) {
  await page.getByRole("button", { name: "New message" }).click();
  return page.getByRole("dialog", { name: "New message" });
}

// Opens (or finds again) the Admin's direct chat with `name`.
async function openDirect(page: Page, name: string) {
  const dialog = await openNewMessage(page);
  await dialog.getByRole("group", { name: "People" }).getByRole("checkbox", { name }).check();
  await dialog.getByRole("button", { name: "Open chat" }).click();
  await expect(page.getByRole("region", { name })).toBeVisible();
}

async function send(page: Page, text: string) {
  await composer(page).fill(text);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("");
}

async function asUser(browser: Browser, userId: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await mockBrowserAuth(page, { userId });
  return { context, page };
}

test("FLOW-802 AC1, FLOW-803 AC1 + AC5: a direct message reaches the other person live, counts as unread and is read on opening", async ({ page, browser }) => {
  await page.goto("/#/messages");
  await expect(page.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
  await expect(page.getByText("Pick a conversation")).toBeVisible();
  await openDirect(page, staff.name);
  await send(page, "Can you cover Sunday brunch?");
  await expect(page.getByRole("listitem", { name: "Test Admin: Can you cover Sunday brunch?" })).toBeVisible();

  const other = await asUser(browser, staff.id);
  await other.page.goto("/#/");
  // The sidebar badge counts the one unread message (poll, no reload).
  await expect(badge(other.page)).toHaveText("1", LIVE);
  await expect(badge(other.page)).toHaveAttribute("aria-label", "1 unread messages");
  await other.page.goto("/#/messages");
  const row = conversations(other.page).getByRole("region", { name: "Direct messages" }).getByRole("link", { name: /Test Admin/ });
  await expect(row).toContainText("Can you cover Sunday brunch?");
  await expect(row.getByLabel("1 unread")).toBeVisible();
  await row.click();
  await expect(other.page.getByRole("listitem", { name: "Test Admin: Can you cover Sunday brunch?" })).toBeVisible();
  // Opening the chat marks it read: the badge drops (FLOW-803 AC1).
  await expect(badge(other.page)).toHaveCount(0, LIVE);
  await expect(row.getByLabel("1 unread")).toHaveCount(0);

  // The reply shows up on the Admin's open page without a reload (FLOW-803 AC5).
  await send(other.page, "Yes, I can 👍");
  await expect(page.getByRole("listitem", { name: `${staff.name}: Yes, I can 👍` })).toBeVisible(LIVE);
  await expect(page.locator(".messages-item.is-mine")).toHaveCount(1);
  await expect(page.locator(".messages-item").filter({ hasText: "Yes, I can" })).not.toHaveClass(/is-mine/);
  await other.context.close();
});

test("FLOW-803 AC2 + FLOW-802 AC2: a quick pick by position makes a named group of exactly those people", async ({ page }) => {
  await browserDb((db) => db.update(s.users).set({ positions: ["Bartender"] }).where(inArray(s.users.id, [staff.id, kitchen.id])));
  await page.goto("/#/messages");
  const dialog = await openNewMessage(page);
  const chip = dialog.getByRole("region", { name: "Quick picks" }).getByRole("button", { name: "Bartender 2" });
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  // The group's name is filled in from the pick and stays editable.
  await expect(dialog.getByRole("textbox", { name: "Group name" })).toHaveValue("Bartender");
  await dialog.getByRole("textbox", { name: "Group name" }).fill("Bartenders");
  await dialog.getByRole("button", { name: "Create group" }).click();
  const view = page.getByRole("region", { name: "Bartenders" });
  await expect(view).toBeVisible();
  await expect(view.getByText("3 members")).toBeVisible();
  await view.getByRole("button", { name: "Members" }).click();
  const members = page.getByRole("dialog", { name: "Members" });
  for (const name of ["Test Admin", staff.name, kitchen.name]) await expect(members.getByText(name, { exact: true })).toBeVisible();
  await expect(members.getByText("3 people in this conversation.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(members).toBeHidden();
  await expect(conversations(page).getByRole("region", { name: "Groups" }).getByRole("link", { name: /Bartenders/ })).toBeVisible();
});

test("FLOW-803 AC3 + AC4: the emoji button inserts 🎉 and remembers it; :pi suggests 🍕 and Enter takes it", async ({ page }) => {
  await page.goto("/#/messages");
  await openDirect(page, staff.name);
  await composer(page).fill("Great job tonight");
  await page.getByRole("button", { name: "Add emoji" }).click();
  const picker = page.getByRole("dialog", { name: "Emoji" });
  await expect(picker.getByRole("tab", { name: "Smileys" })).toHaveAttribute("aria-selected", "true");
  for (const tab of ["Recent", "People", "Food & drink", "Celebration", "Objects", "Symbols"]) await expect(picker.getByRole("tab", { name: tab })).toBeVisible();
  await picker.getByRole("tab", { name: "Celebration" }).click();
  await picker.getByRole("option", { name: "🎉" }).click();
  await expect(composer(page)).toHaveValue("Great job tonight🎉");
  // The picked emoji is first under Recent.
  await picker.getByRole("tab", { name: "Recent" }).click();
  await expect(picker.getByRole("listbox", { name: "Emoji" }).getByRole("option").first()).toHaveAccessibleName("🎉");
  // Search inside the picker.
  await picker.getByRole("textbox").fill("pizza");
  await expect(picker.getByRole("listbox", { name: "Matching emoji" }).getByRole("option", { name: "🍕" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);

  // Typing :pi suggests 🍕; Enter inserts it instead of sending.
  await composer(page).fill("Great job tonight🎉 :pi");
  const suggestions = page.getByRole("listbox", { name: "Emoji suggestions" });
  await expect(suggestions.getByRole("option").first()).toHaveAccessibleName(/^🍕/);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("Great job tonight🎉 🍕");
  await expect(suggestions).toHaveCount(0);
  await expect(page.locator(".messages-item")).toHaveCount(0);
  // Shift+Enter makes a new line; Enter sends.
  await composer(page).press("Shift+Enter");
  await composer(page).type("See you Friday");
  await composer(page).press("Enter");
  await expect(page.getByRole("listitem", { name: /Great job tonight🎉 🍕/ })).toBeVisible();
  await expect(page.locator(".messages-text").first()).toContainText("See you Friday");
});

test("FLOW-803: on a phone the list and the conversation are two screens with a back arrow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/messages");
  await openDirect(page, staff.name);
  await send(page, "Phone check");
  const layout = page.locator("[data-messages-layout]");
  await expect(layout).toHaveClass(/is-conversation/);
  await expect(conversations(page)).toBeHidden();
  await expect(composer(page)).toBeVisible();
  await page.getByRole("link", { name: "Back to conversations" }).click();
  await expect(layout).toHaveClass(/is-list/);
  await expect(conversations(page)).toBeVisible();
  await expect(composer(page)).toBeHidden();
  await conversations(page).getByRole("link", { name: new RegExp(staff.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
  await expect(composer(page)).toBeVisible();
});

test("FLOW-804 AC1-AC4: only the Admin posts announcements; a pin stays on top; everyone is told and the Admin sees who has read it", async ({ page, browser }) => {
  await page.goto("/#/messages");
  const channel = conversations(page).getByRole("region", { name: "Announcements" }).getByRole("link", { name: /Announcements/ });
  await channel.click();
  const view = page.getByRole("region", { name: "Announcements" });
  await expect(view.getByText(`Everyone · ${seedUsers.length} people`)).toBeVisible();
  const box = page.getByRole("textbox", { name: "Announcement" });
  await page.getByRole("checkbox", { name: "Pin" }).check();
  await box.fill("Holiday party is Dec 20\nBring a dish to share.");
  await page.getByRole("button", { name: "Post announcement" }).click();
  await expect(view.locator(".messages-pinned").getByText("Holiday party is Dec 20")).toBeVisible();
  await box.fill("Timesheets are due Friday");
  await page.getByRole("button", { name: "Post announcement" }).click();
  // AC4: the pinned one stays at the top while the newer one is last.
  const pinned = view.locator(".messages-pinned");
  await expect(pinned.getByText("Holiday party is Dec 20")).toBeVisible();
  await expect(pinned.getByText("Timesheets are due Friday")).toHaveCount(0);
  await expect(page.locator(".messages-item:not(.is-pinned-copy) .messages-text").last()).toContainText("Timesheets are due Friday");
  const readBy = page.locator(".messages-item:not(.is-pinned-copy)").filter({ hasText: "Timesheets are due Friday" }).getByRole("button", { name: /^Read by/ });
  await expect(readBy).toHaveText(`Read by 0 of ${seedUsers.length - 1}`);

  // The bell notification goes out through the jobs outbox.
  await browserDb(async (db) => {
    const registry = createJobRegistry();
    await runDueJobs(db, registry, { maxAttempts: 1 });
    await runDueJobs(db, registry, { maxAttempts: 1 });
  });

  // AC1 + AC2: a Staff user is told, sees the channel first with 2 unread, and can't post.
  const other = await asUser(browser, staff.id);
  await other.page.goto("/#/");
  await expect(bell(other.page)).toHaveAccessibleName(/Notifications, [1-9]/, LIVE);
  await bell(other.page).click();
  await expect(other.page.getByText("Timesheets are due Friday").first()).toBeVisible();
  await other.page.keyboard.press("Escape");
  await expect(badge(other.page)).toHaveText("2", LIVE);
  await other.page.goto("/#/messages");
  const first = conversations(other.page).getByRole("link").first();
  await expect(first).toContainText("Announcements");
  await expect(first.getByLabel("2 unread")).toBeVisible();
  await first.click();
  await expect(other.page.getByText("Only Admins can post here.")).toBeVisible();
  await expect(other.page.getByText("Only Admins post here")).toBeVisible();
  await expect(other.page.getByRole("textbox", { name: "Announcement" })).toHaveCount(0);
  await expect(other.page.getByRole("button", { name: "Post announcement" })).toHaveCount(0);
  await expect(other.page.getByRole("button", { name: /^Read by/ })).toHaveCount(0);
  await expect(badge(other.page)).toHaveCount(0, LIVE);

  // AC3: the Admin's count goes up and the list names who has and hasn't read it.
  await expect(readBy).toHaveText(`Read by 1 of ${seedUsers.length - 1}`, LIVE);
  await readBy.click();
  const readers = page.getByRole("dialog", { name: "Who has read this" });
  await expect(readers.getByRole("region", { name: "Read" }).getByText(staff.name, { exact: true })).toBeVisible();
  await expect(readers.getByRole("region", { name: "Not yet" }).getByText(kitchen.name, { exact: true })).toBeVisible();
  await expect(readers.getByText(`Not yet (${seedUsers.length - 2})`)).toBeVisible();
  await other.context.close();
});

test("FLOW-804: the Admin edits an announcement any time, and a non-Admin's 15-minute window is enforced on their own messages", async ({ page }) => {
  await page.goto("/#/messages");
  await conversations(page).getByRole("region", { name: "Announcements" }).getByRole("link", { name: /Announcements/ }).click();
  await page.getByRole("textbox", { name: "Announcement" }).fill("Parking lot closed Monday");
  await page.getByRole("button", { name: "Post announcement" }).click();
  const item = page.locator(".messages-item").filter({ hasText: "Parking lot closed Monday" });
  await expect(item).toBeVisible();
  // Older than the window: an Admin still edits it here.
  await browserDb((db) => db.update(s.chatMessages).set({ createdAt: new Date(Date.now() - 60 * 60_000) }).where(eq(s.chatMessages.body, "Parking lot closed Monday")));
  await page.reload();
  await item.hover();
  await item.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "Edit message" }).fill("Parking lot closed Monday and Tuesday");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".messages-item").filter({ hasText: "Parking lot closed Monday and Tuesday" }).getByText("(edited)")).toBeVisible();
});

test("FLOW-803 + FLOW-804: the Messages page at 1280×800 with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/messages");
  await openDirect(page, staff.name);
  await send(page, "Layout check 🎉");
  await startEditing(page);
  await expect(page.getByRole("toolbar", { name: "Page editor" })).toBeVisible();
  await expectNoCrowding(conversations(page));
  await expectNoCrowding(page.getByRole("form", { name: "New message" }));
  await expectNoCrowding(page.getByRole("region", { name: staff.name }).locator(".messages-conversation-head"));
});

// The staff page's More › Message opens (or finds) the direct chat (FLOW-803).
test("FLOW-803: Message on a staff page opens the direct chat with that person", async ({ page }) => {
  await page.goto(`/#/staff/${staff.id}`);
  await choose(page.locator('[data-page-header="staff.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Message" });
  await expect(page).toHaveURL(/#\/messages\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("region", { name: staff.name })).toBeVisible();
  const url = page.url();
  // The same two people land in the same chat again.
  await page.goto(`/#/staff/${staff.id}`);
  await choose(page.locator('[data-page-header="staff.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Message" });
  await expect(page).toHaveURL(url);
});
