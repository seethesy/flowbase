import { test, expect } from "../auth-fixture";
import { browserDb, insertNote, leadIdOf, seedRecords } from "../database";
import { proposals } from "../../../worker/db/schema";
import { answerDialog } from "../dialog";
import { choose } from "../dropdown";
import { fallGala, juniper } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, openAs, space, typeNote } from "../notes-card";

// The proposal's Notes card: the same card as the event's, with Company notes
// whoever opens the proposal reads and each person's own. Invented people and
// text only.
const proposalId = "f0000000-0000-4000-8000-000000000992";
async function seed() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
    await insertNote(db, { title: "Proposal notes", text: "Swap the soup", proposalId, source: `proposal:${proposalId}` });
  });
}

test("a Company note is added, read by someone else, changed and deleted; a personal one stays with its author", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/proposals/${proposalId}`);
  const card = notesCard(page);
  await expect(space(card, "Company", 1)).toBeChecked();
  await expect(noteText(card, "Proposal notes")).toHaveText("Swap the soup");
  await newNote(page, card, "After the tasting");
  await typeNote(page, card, "After the tasting", "They liked the plated menu");
  await space(card, "My notes", 0).click();
  await newNote(page, card, "Price ceiling");

  const manager = await openAs(browser, "sales_manager");
  await manager.goto(`/#/proposals/${proposalId}`);
  const theirs = notesCard(manager);
  await expect(space(theirs, "Company", 2)).toBeChecked();
  await expect(space(theirs, "My notes", 0)).toBeVisible();
  await expect(noteText(theirs, "After the tasting")).toHaveText("They liked the plated menu");
  await expect(manager.getByText("Price ceiling")).toHaveCount(0);
  await typeNote(manager, theirs, "After the tasting", ", with fish");
  await manager.context().close();

  await page.reload();
  await expect(noteText(card, "After the tasting")).toHaveText("They liked the plated menu, with fish");
  await choose(card.getByRole("combobox", { name: "Note menu" }), { label: "Delete" });
  await answerDialog(page, "Delete");
  await expect(space(card, "Company", 1)).toBeVisible();
  await expect(noteText(card, "Proposal notes")).toHaveText("Swap the soup");
});

test("no proposal form or card has a notes field", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/proposals/${proposalId}`);
  const facts = page.locator('[data-block-id="proposal-facts"]');
  await expect(facts).toContainText("Salesperson");
  await expect(facts.getByText("Notes", { exact: true })).toHaveCount(0);
  await facts.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(facts.getByLabel("Title", { exact: true })).toBeVisible();
  await expect(facts.getByLabel("Notes", { exact: true })).toHaveCount(0);
  await facts.getByRole("button", { name: "Cancel" }).click();
  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New proposal" });
  await expect(drawer.getByLabel("Title")).toBeVisible();
  await expect(drawer.getByLabel("Notes")).toHaveCount(0);
});

test("the proposal's Notes card at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await page.goto(`/#/proposals/${proposalId}`);
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  // At a glance, then Notes, then the Document.
  const top = async (id: string) => (await page.locator(`[data-block-id="${id}"]`).first().boundingBox())!.y;
  expect(await top("at-a-glance")).toBeLessThan(await top("notes"));
  expect(await top("notes")).toBeLessThan(await top("document"));
  await startEditing(page);
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  await cancelEditing(page);
});
