import { test, expect, type Page } from "../auth-fixture";
import { browserDb, insertNote, seedInventory, seedRecords } from "../database";
import { chairs, juniper } from "../fixtures";
import { cancelEditing, editorBar, saveAndExit, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, noteText, openAs, space, typeNote } from "../notes-card";
import { builtin, editBlock, namedBlock, putLayout, row, rowsDoc, viewBlock } from "../settings/page-grid-helpers";
import * as s from "../../../worker/db/schema";
import { createTask } from "../../../worker/records/tasks/tasks";
import { taskInputSchema } from "../../../shared/tasks";

// The Notes card on a client, a vendor and an inventory item: the notes the
// record holds are its Company notes, a person's own notes show to nobody
// else, and the card is a block the page editor moves like any other.
// Invented names and text only.
const vendorId = "e0000000-0000-4000-8000-000000001074";
const notes = (page: Page) => page.locator('[data-block-id="notes"]').first();

async function seedVendor() {
  await browserDb(async (db) => {
    await db.insert(s.vendors).values({ id: vendorId, name: "Synthetic Produce Co", type: "food_distributor" });
    await insertNote(db, { title: "Vendor notes", text: "Ask for the cold truck", vendorId, source: `vendor:${vendorId}` });
  });
  return `/#/vendors/${vendorId}`;
}

const pages = [
  {
    name: "client", pageKey: "clients.detail", title: juniper().name, note: "Client notes", text: "Prefers email",
    seed: async () => {
      await seedRecords({ clients: [{ ...juniper(), notes: "Prefers email" }] });
      return `/#/clients/${juniper().id}`;
    },
  },
  { name: "vendor", pageKey: "vendors.detail", title: "Synthetic Produce Co", note: "Vendor notes", text: "Ask for the cold truck", seed: seedVendor },
  {
    name: "inventory item", pageKey: "inventory.detail", title: chairs().name, note: "Item notes", text: "Stack in tens",
    seed: async () => {
      await seedInventory({ items: [chairs()] });
      await browserDb((db) => insertNote(db, { title: "Item notes", text: "Stack in tens", itemId: chairs().id, source: `item:${chairs().id}` }));
      return `/#/inventory/${chairs().id}`;
    },
  },
];

for (const entry of pages)
  test(`the ${entry.name} page's Notes card holds the record's notes, moves in the page editor and stays, uncrowded at 1280×800`, async ({ page, browser, isMobile }) => {
    test.skip(isMobile, "The page editor is desktop.");
    await page.setViewportSize({ width: 1280, height: 800 });
    const path = await entry.seed();
    await page.goto(path);
    await expect(page.getByRole("heading", { name: entry.title, level: 1 })).toBeVisible();
    // The record's notes are its Company note, open in the card.
    await expect(space(notes(page), "Company", 1)).toBeChecked();
    await expect(noteText(notes(page), entry.note)).toHaveText(entry.text);

    // A saved layout with room beside the card.
    const saved = await putLayout(page, entry.pageKey, rowsDoc([row([5000, 5000], 4000)], [builtin("notes", 0, 0)]));
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    await page.reload();
    await expect(noteText(viewBlock(page, entry.pageKey, "notes"), entry.note)).toHaveText(entry.text);

    await startEditing(page);
    await expectNoCrowding(editBlock(page, entry.pageKey, "notes"));
    // Space picks the card up, an arrow key moves it, Enter drops it.
    const card = namedBlock(page, entry.pageKey, "Notes");
    await card.focus();
    await card.press("Space");
    await expect(editorBar(page).getByRole("status")).toContainText("Picked up Notes");
    await card.press("ArrowRight");
    await card.press("Enter");
    await expect(editBlock(page, entry.pageKey, "notes")).toHaveAttribute("aria-label", /^Notes, row 1, column 2/);
    await saveAndExit(page);

    // It stays there, with its notes, for the next person too.
    await page.reload();
    await expect(viewBlock(page, entry.pageKey, "notes")).toHaveAttribute("style", /grid-column: 2 \/ span 1;/);
    await expect(noteText(viewBlock(page, entry.pageKey, "notes"), entry.note)).toHaveText(entry.text);
    const other = await openAs(browser, "sales_manager");
    await other.goto(path);
    await expect(viewBlock(other, entry.pageKey, "notes")).toHaveAttribute("style", /grid-column: 2 \/ span 1;/);
    await other.context().close();
  });

test("a vendor's company notes show to everyone who opens it; a personal note shows to nobody else", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const path = await seedVendor();
  // Marketing reads a distributor without changing it: its Company notes only read.
  const reader = await openAs(browser, "marketing");
  await reader.goto(path);
  const theirs = notes(reader);
  await expect(space(theirs, "Company", 1)).toBeChecked();
  await expect(theirs.locator(".note-doc-view")).toHaveText("Ask for the cold truck");
  await expect(theirs.getByRole("textbox")).toHaveCount(0);
  await expect(theirs.getByRole("button", { name: "New Note" })).toHaveCount(0);
  // Their own notes are theirs to write.
  await space(theirs, "My Notes", 0).click();
  await newNote(reader, theirs, "Shoot list");
  await typeNote(reader, theirs, "Shoot list", "Ask about the herb garden");
  await reader.context().close();

  // The Admin writes the Company notes and never sees the other person's.
  await page.goto(path);
  const card = notes(page);
  await expect(noteText(card, "Vendor notes")).toHaveText("Ask for the cold truck");
  await newNote(page, card, "Deliveries");
  await typeNote(page, card, "Deliveries", "Back door before nine");
  await space(card, "My Notes", 0).click();
  await expect(card.getByText("No personal notes yet")).toBeVisible();
  await expect(page.getByText("Shoot list")).toHaveCount(0);
});

test("the task, influencer and Marketing tab Notes cards are uncrowded at 1280×800 with a note open and the page editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The page editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const influencerId = "a0000000-0000-4000-8000-000000001073";
  // Notes typed with a new task are its first Company note.
  const taskId = await browserDb(async (db) => {
    const id = await createTask(db, null, taskInputSchema.parse({ title: "Confirm the venue", managerIds: [], notes: "Call the venue Friday" }));
    await db.insert(s.influencers).values({ id: influencerId, name: "Synthetic Sunny Eats" });
    await insertNote(db, { title: "Influencer notes", text: "Met at the market", influencerId, source: `influencer:${influencerId}` });
    await insertNote(db, { title: "Tab notes", text: "Post on Fridays", tab: "marketing.socials", source: "tab:marketing.socials" });
    return id;
  });
  for (const [path, title, text] of [
    [`/#/tasks/${taskId}`, "Task notes", "Call the venue Friday"],
    [`/#/marketing/influencers/${influencerId}`, "Influencer notes", "Met at the market"],
    ["/#/marketing/notes?note=socials", "Tab notes", "Post on Fridays"],
  ]) {
    await page.goto(path);
    const card = page.locator("section.panel").filter({ has: page.getByRole("heading", { name: /^(Notes|Tab Notes)$/ }) }).first();
    await expect(noteText(card, title), path).toHaveText(text);
    await startEditing(page);
    await expectNoCrowding(page.locator("section.panel").filter({ has: page.getByRole("heading", { name: /^(Notes|Tab Notes)$/ }) }).first());
    await cancelEditing(page);
  }
});
