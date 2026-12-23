import { test, expect, type Page } from "../auth-fixture";
import { browserDb, insertNote, seedLeads } from "../database";
import { glanceTile } from "../event-page";
import { lead } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { newNote, notesCard, noteText, openAs, space, typeNote } from "../notes-card";

// The lead's Notes card: Company notes whoever opens the lead reads, and each
// person's own. They stay with the lead once it has an event, and the Leads
// table shows the start of the Company note changed last. Invented people and
// text only.
const maya = () => lead({ name: "Maya Ortiz", status: "negotiation", eventName: "Ortiz wedding" });
async function seed(record: ReturnType<typeof lead>, text = "Wants the garden room") {
  await seedLeads([record]);
  await browserDb((db) => insertNote(db, { title: "Lead notes", text, leadId: record.id, source: `lead:${record.id}`, at: new Date(Date.now() - 60 * 60_000) }));
}
const tableRow = (page: Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });

test("Company shows the lead's notes; a personal note shows to no one else, on the page or in the table", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const record = maya();
  await seed(record);
  const manager = await openAs(browser, "sales_manager");
  await manager.goto(`/#/leads/${record.id}`);
  const mine = notesCard(manager);
  await expect(space(mine, "Company", 1)).toBeChecked();
  await expect(noteText(mine, "Lead notes")).toHaveText("Wants the garden room");
  await space(mine, "My notes", 0).click();
  await newNote(manager, mine, "Price ceiling");
  await typeNote(manager, mine, "Price ceiling", "Will not go over the quote");
  // The person's own note isn't the table's either.
  await manager.goto("/#/sales/pipeline");
  await expect(tableRow(manager, "Maya Ortiz").locator(".lead-notes-cell")).toHaveText("Wants the garden room");
  await manager.context().close();

  await page.goto(`/#/leads/${record.id}`);
  const card = notesCard(page);
  await expect(space(card, "Company", 1)).toBeChecked();
  await space(card, "My notes", 0).click();
  await expect(card.getByText("No personal notes yet")).toBeVisible();
  await expect(page.getByText("Price ceiling")).toHaveCount(0);
  // A newer Company note takes over the table's cell.
  await space(card, "Company", 1).click();
  await newNote(page, card, "After the call");
  await typeNote(page, card, "After the call", "Call back on Friday");
  await page.goto("/#/sales/pipeline");
  await expect(tableRow(page, "Maya Ortiz").locator(".lead-notes-cell")).toHaveText("Call back on Friday");
});

test("a lead keeps its notes once it has an event, and the event's card starts with its own", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  const record = maya();
  await seed(record);
  await page.goto(`/#/leads/${record.id}`);
  await choose(page.locator(".record-heading").getByRole("combobox", { name: "Lead status" }), { label: "Closing" });
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirm" }).click();
  await page.locator(".app-toast").getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/#\/events\/[0-9a-f-]{36}$/);
  await expect(space(notesCard(page), "Company", 0)).toBeChecked();
  await expect(notesCard(page).getByText("No company notes yet")).toBeVisible();
  await glanceTile(page, "lead").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${record.id}$`));
  await expect(noteText(notesCard(page), "Lead notes")).toHaveText("Wants the garden room");
});

test("what is typed in New lead's Notes is the new lead's first note", async ({ page, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New lead" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Casey Caller");
  await form.getByRole("textbox", { name: "Notes", exact: true }).fill("Asked about a spring date");
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form).toHaveCount(0);
  await page.goto("/#/leads");
  await expect(tableRow(page, "Casey Caller").locator(".lead-notes-cell")).toHaveText("Asked about a spring date");
  await tableRow(page, "Casey Caller").getByRole("link", { name: "Casey Caller", exact: true }).click();
  await expect(noteText(notesCard(page), "Lead notes")).toHaveText("Asked about a spring date");
});

test("at 390px the lead's note opens over the whole screen and saves", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const record = maya();
  await seed(record);
  await page.goto(`/#/leads/${record.id}`);
  const open = () => notesCard(page).getByRole("list", { name: "Notes" }).getByRole("button", { name: /^Lead notes/ }).click();
  await open();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("button", { name: "History" })).toBeVisible();
  await typeNote(page, sheet, "Lead notes", ", by the fountain");
  await page.reload();
  await open();
  await expect(noteText(sheet, "Lead notes")).toHaveText("Wants the garden room, by the fountain");
});

test("the lead's Notes card at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  const record = maya();
  await seed(record);
  await page.goto(`/#/leads/${record.id}`);
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  await startEditing(page);
  await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
  await expectNoCrowding(notesCard(page));
  await cancelEditing(page);
});
