import { test, expect, signedInUser } from "../auth-fixture";
import { browserDb, insertNote } from "../database";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { newNote, notesCard, noteText, openAs, personOf, space, typeNote } from "../notes-card";

// The Notes card on a person's profile: the same card as an event's. Whoever
// manages users writes the Company notes about someone, whoever reads Contact
// details reads them, and each person keeps notes of their own there. Invented
// people and text only.
const helper = personOf("part_time_staff");
const seed = () => browserDb((db) => insertNote(db, { title: "Staff notes", text: "Certified forklift driver", staffId: helper.id, source: `staff:${helper.id}` }));

test("the Notes card is on a person's own Profile tab and on the same profile from the Staff directory", async ({ page }) => {
  await browserDb((db) => insertNote(db, { title: "Staff notes", text: "Opens the kitchen on Mondays", staffId: signedInUser.id }));
  await page.goto("/#/settings?tab=profile");
  await expect(space(notesCard(page), "Company", 1)).toBeChecked();
  await expect(noteText(notesCard(page), "Staff notes")).toHaveText("Opens the kitchen on Mondays");
  await page.goto("/#/staff");
  await page.getByPlaceholder("Search name or email…").fill("Test Admin");
  await page.getByRole("row", { name: /Test Admin/ }).getByRole("cell").last().click();
  await expect(page).toHaveURL(new RegExp(`#/staff/${signedInUser.id}$`));
  await expect(noteText(notesCard(page), "Staff notes")).toHaveText("Opens the kitchen on Mondays");
});

test("an Admin adds a company note without pressing Edit; a manager reads it, and the person sees only notes of their own", async ({ page, browser, isMobile }) => {
  test.skip(isMobile, "One viewport is enough.");
  await seed();
  await page.goto(`/#/staff/${helper.id}`);
  const card = notesCard(page);
  await expect(space(card, "Company", 1)).toBeChecked();
  await newNote(page, card, "Certificates");
  await typeNote(page, card, "Certificates", "Food handler until June");
  // No card of the profile went into Edit for it.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  await space(card, "My Notes", 0).click();
  await newNote(page, card, "Pay review");
  await page.reload();
  await expect(space(card, "Company", 2)).toBeChecked();
  await expect(noteText(card, "Certificates")).toHaveText("Food handler until June");

  const manager = await openAs(browser, "sales_manager");
  await manager.goto(`/#/staff/${helper.id}`);
  const theirs = notesCard(manager);
  await expect(space(theirs, "Company", 2)).toBeChecked();
  await expect(space(theirs, "My Notes", 0)).toBeVisible();
  await expect(theirs.getByText("Food handler until June")).toBeVisible();
  // They read these and change none.
  await expect(theirs.getByRole("textbox")).toHaveCount(0);
  await expect(theirs.getByRole("button", { name: "New Note" })).toHaveCount(0);
  await expect(manager.getByText("Pay review")).toHaveCount(0);
  await manager.context().close();

  const person = await openAs(browser, "part_time_staff");
  await person.goto("/#/settings?tab=profile");
  const own = notesCard(person);
  await expect(own.getByText("No personal notes yet")).toBeVisible();
  await expect(own.getByRole("radio")).toHaveCount(0);
  await expect(person.getByText("Certified forklift driver")).toHaveCount(0);
  await expect(person.getByText("Certificates")).toHaveCount(0);
  await newNote(person, own, "Shift swaps");
  await expect(noteText(own, "Shift swaps")).toBeVisible();
  await person.context().close();
});

test("the profile's Notes card at 1280×800 with the page editor open is uncrowded", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await browserDb((db) => insertNote(db, { title: "Staff notes", text: "Opens the kitchen on Mondays", staffId: signedInUser.id }));
  for (const address of ["/#/settings?tab=profile", `/#/staff/${helper.id}`]) {
    await page.goto(address);
    await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
    await expectNoCrowding(notesCard(page));
    await startEditing(page);
    await expect(notesCard(page).getByRole("toolbar")).toBeVisible();
    await expectNoCrowding(notesCard(page));
    await cancelEditing(page);
  }
});
