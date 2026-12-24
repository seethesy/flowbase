import { setTime } from "../time-input";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { seedUsers } from "../../../worker/db/seed";
import { isAdminRole } from "../../../shared/access";
import * as schema from "../../../worker/db/schema";
import type { Page } from "@playwright/test";
import { editEvent, eventBasics, glanceTile, openEventHistory, saveEvent } from "../event-page";
import { openSalespeople } from "../salespeople-picker";
import { editRecord, recordHeader, saveRecord } from "../record-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// The client page's one Edit, in its header (page-wide, as on the event page):
// the name is edited in the title; Save changes saves every card at once.
const card = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
const editClient = (page: Page) => editRecord(page, "clients.detail");
const saveClient = (page: Page) => saveRecord(page, "clients.detail");
const clientName = (page: Page) => recordHeader(page, "clients.detail").getByRole("textbox", { name: "Client Name" });

test("client create, edit, archive and restore", async ({ page }) => {
  await seedRecords();
  await page.goto("/#/sales/network");
  await page.getByRole("button", { name: "New Client", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create Client" }).click();
  await expect(dialog.locator(".add-field__error")).toHaveText(["Give the client a name."]);
  await dialog.getByLabel("Name", { exact: true }).fill("Orchard Events");
  await dialog
    .getByLabel("Contact Name *", { exact: true })
    .fill("Avery Stone");
  await dialog
    .getByLabel("Email", { exact: true })
    .fill("avery@orchard.example");
  await dialog.getByRole("button", { name: "Create Client" }).click();
  await expect(
    page.getByRole("heading", { name: "Orchard Events", level: 1 }),
  ).toBeVisible();

  // The page's Edit edits in place, the name in the title.
  await editClient(page);
  await clientName(page).fill("Orchard Events Co.");
  await saveClient(page);
  await expect(
    page.getByRole("heading", { name: "Orchard Events Co.", level: 1 }),
  ).toBeVisible();

  // Archive is under More, last.
  await choose(page.locator('[data-page-header="clients.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Archive" });
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(
    page.getByRole("heading", { name: "Clients", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Orchard Events Co.")).toHaveCount(0);
  await page.getByLabel("Show Archived").check();
  await page.getByRole("row", { name: /Orchard Events Co\./ })
    .getByRole("cell").first().click();
  await choose(page.locator('[data-page-header="clients.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Restore" });
  await expect(page.getByText("Archived", { exact: true })).toHaveCount(0);
});

// New client is an add form: Name alone in the Required box, the rest
// optional with Contacts last, Tags' hint behind ⓘ, and the message under
// Name after the first press.
test("New client asks only for Name, keeps Tags' hint behind ⓘ and shows the missing name under the field", async ({ page }) => {
  await seedRecords();
  await page.goto("/#/sales/network");
  await page.getByRole("button", { name: "New Client", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New Client" });
  await expect(form).not.toHaveAttribute("aria-describedby");
  await expect(form.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Client"]);
  await expect(form.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Name\s*Required$/]);
  await expect(form.getByText("Name *", { exact: true })).toHaveCount(0);
  const optional = form.getByRole("region", { name: "Optional" });
  // No Notes field: a client's notes are written on its page's Notes card.
  await expect(optional.locator(".add-field__label > :first-child")).toHaveText(["Type", "Salespeople", "Tags"]);
  await expect(optional.locator(".form-subheading")).toHaveText(["Contacts"]);
  const tagsBox = (await optional.locator(".add-field").filter({ has: page.locator(".add-field__label", { hasText: "Tags" }) }).boundingBox())!;
  expect((await optional.locator(".form-subheading").boundingBox())!.y).toBeGreaterThan(tagsBox.y + tagsBox.height);
  await expect(form.getByRole("combobox", { name: "Type", exact: true })).toHaveText(/Organization/);

  // Tags' hint shows only from its ⓘ.
  const hint = form.getByText("Separate tags with commas.");
  await expect(hint).toBeHidden();
  const tip = form.getByRole("button", { name: "About Tags" });
  await tip.hover();
  await expect(hint).toBeVisible();
  await tip.focus();
  await expect(tip).toHaveAccessibleDescription("Separate tags with commas.");

  // Nothing red before the first press; then the message under Name and
  // only the shared banner at the top.
  await expect(form.locator(".add-field__error")).toHaveCount(0);
  await form.getByRole("button", { name: "Create Client" }).click();
  await expect(form.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Give the client a name."]);
  await expect(form.getByRole("alert")).toHaveCount(1);
  await expect(form.getByRole("alert")).toHaveText(/^1 required field is empty\./);
  await expect(form.getByText("Name is required.")).toHaveCount(0);
  await expect(form.getByText("Fill in 1 required field")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
});

test("a client is created from its name alone, and a likely duplicate still warns with Create anyway", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/sales/network");
  await page.getByRole("button", { name: "New Client", exact: true }).first().click();
  let form = page.getByRole("dialog", { name: "New Client" });
  await form.getByLabel("Name", { exact: true }).fill("Synthetic Solo Co.");
  await expect(form.getByText("Required fields filled")).toBeVisible();
  await form.getByRole("button", { name: "Create Client" }).click();
  await expect(page.getByRole("heading", { name: "Synthetic Solo Co.", level: 1 })).toBeVisible();

  await page.goto("/#/sales/network");
  await page.getByRole("button", { name: "New Client", exact: true }).first().click();
  form = page.getByRole("dialog", { name: "New Client" });
  await form.getByLabel("Name", { exact: true }).fill("Juniper Holdings");
  await form.getByLabel("Contact Name *", { exact: true }).fill("Olivia B.");
  await form.getByLabel("Email", { exact: true }).fill(juniper().contacts[0].email!);
  await form.getByRole("button", { name: "Create Client" }).click();
  const warning = form.getByRole("alert").filter({ hasText: "already exists" });
  await expect(warning).toBeVisible();
  await expect(warning.getByRole("link", { name: juniper().name })).toBeVisible();
  await warning.getByRole("button", { name: "Create Anyway" }).click();
  await expect(page.getByRole("heading", { name: "Juniper Holdings", level: 1 })).toBeVisible();
});

// New venue: Name in the Required box; Address, Jurisdiction (no hint),
// Load-in and Parking notes, then Areas and Venue contacts last.
test("New venue asks only for Name, lists Areas and Venue contacts last and has no Jurisdiction hint", async ({ page }) => {
  await seedRecords();
  await page.goto("/#/sales/network?view=venues");
  await page.getByRole("button", { name: "New Venue", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New Venue" });
  await expect(form).not.toHaveAttribute("aria-describedby");
  await expect(form.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Venue"]);
  await expect(form.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Name\s*Required$/]);
  const optional = form.getByRole("region", { name: "Optional" });
  await expect(optional.locator(".add-field__label > :first-child")).toHaveText(["Address", "Jurisdiction", "Load-In Notes", "Parking Notes"]);
  await expect(optional.locator(".form-subheading")).toHaveText(["Areas", "Venue Contacts"]);
  const parking = (await optional.getByRole("textbox", { name: "Parking Notes", exact: true }).boundingBox())!;
  expect((await optional.locator(".form-subheading").first().boundingBox())!.y).toBeGreaterThan(parking.y + parking.height);
  await expect(form.getByText("Stored for future tax use.")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "About Jurisdiction" })).toHaveCount(0);

  await form.getByRole("button", { name: "Create Venue" }).click();
  await expect(form.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Give the venue a name."]);
  await expect(form.getByRole("alert")).toHaveCount(1);
  await expect(form.getByRole("alert")).toHaveText(/^1 required field is empty\./);
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
  // A name alone creates the venue.
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic Hall");
  await form.getByRole("button", { name: "Create Venue" }).click();
  await expect(page.getByRole("heading", { name: "Synthetic Hall", level: 1 })).toBeVisible();
});

// At 1280×800: with the page editor open the New client and New venue
// buttons don't crowd (the forms are modal, so the editor can't stay open
// behind them); open, each form's Required box, labels and footer don't crowd.
test("New client and New venue don't crowd at 1280×800, their buttons with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords();
  for (const { path, open } of [
    { path: "/sales/network", open: "New Client" },
    { path: "/sales/network?view=venues", open: "New Venue" },
  ]) {
    await page.goto(`/#${path}`);
    // The header's button (an empty list shows its own too).
    const opener = page.getByRole("button", { name: open, exact: true }).first();
    await startEditing(page);
    await expectNoCrowding(opener.locator(".."));
    await cancelEditing(page);
    await opener.click();
    const form = page.getByRole("dialog", { name: open });
    await expectNoCrowding(form.getByRole("region", { name: "Required" }));
    for (const label of await form.locator(".add-field__label").all()) await expectNoCrowding(label);
    await expectNoCrowding(form.locator(".form-actions"));
    await expect(form.getByRole("button", { name: open.replace("New", "Create") })).toBeInViewport();
    await form.locator(".drawer-foot").getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
  }
});

test("event created at a venue picks up its address and areas, then edits", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto("/#/sales/network?view=venues");
  await page.getByRole("button", { name: "New Venue", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("The Glasshouse");
  await dialog
    .getByLabel("Address", { exact: true })
    .fill("100 Garden Way, Arlington, VA");
  await choose(dialog.getByLabel("Jurisdiction"), "VA");
  await dialog.getByRole("button", { name: "Add Area" }).click();
  await dialog.getByLabel("Area 1", { exact: true }).fill("Inside Tent");
  await dialog.getByRole("button", { name: "Add Area" }).click();
  await dialog.getByLabel("Area 2", { exact: true }).fill("Outside Tent");
  await dialog.getByRole("button", { name: "Create Venue" }).click();
  await expect(
    page.getByRole("heading", { name: "The Glasshouse", level: 1 }),
  ).toBeVisible();

  await page.goto("/#/events/overview");
  await page.getByRole("button", { name: "New Event", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Title" }).fill("Fall gala");
  await dialog.getByLabel("Date", { exact: true }).fill("2026-11-14");
  await setTime(dialog, "Start Time", "18:00");
  await choose(dialog.getByRole("combobox", { name: "Client" }), { label: "Juniper & Co." });
  await choose(dialog.getByRole("combobox", { name: "Venue" }), { label: "The Glasshouse" });
  await dialog.getByRole("button", { name: "Create Event" }).click();
  await expect(
    page.getByRole("heading", { name: "Fall gala", level: 1 }),
  ).toBeVisible();
  // The venue and its address are in At a glance; the event has the venue's areas.
  await expect(glanceTile(page, "venue")).toContainText("The Glasshouse");
  await expect(glanceTile(page, "venue")).toContainText("100 Garden Way, Arlington, VA");

  // The page's one Edit edits the event in place, not in a drawer.
  await editEvent(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await eventBasics(page).getByLabel("Date", { exact: true }).fill("2026-11-21");
  // Status changes in the dropdown beside the name, not in Edit's boxes.
  await expect(eventBasics(page).getByRole("combobox", { name: "Event Status" })).toHaveCount(0);
  await saveEvent(page);
  await expect(eventBasics(page)).toHaveCount(0);
  await expect(glanceTile(page, "date")).toContainText("Nov 21, 2026");

  // The status is a pill picker under the title. An event made here has no
  // lead: it starts at Confirmed and offers the same four statuses.
  const status = page.locator("#main-content").getByRole("combobox", { name: "Event Status" });
  await expect(status).toHaveAttribute("data-value", "preparation");
  await status.click();
  await expect(page.getByRole("listbox").last().getByRole("option")).toHaveText(["Pending", "Confirmed", "Finished", "Canceled"]);
  await page.getByRole("option", { name: "Finished", exact: true }).click();
  await expect(status).toHaveAttribute("data-value", "finished");
  await expect(page.getByRole("heading", { name: "Status", exact: true })).toHaveCount(0);
  const areas = await browserDb((db) => db.select().from(schema.eventAreas));
  expect(areas.map((area) => area.name).sort()).toEqual(["Inside Tent", "Outside Tent"]);
  await expect((await openEventHistory(page)).getByText("changed Status from Confirmed to Finished")).toBeVisible();
});

// A save made from a copy another page has since changed is refused,
// and the form shows the current version.
test("a stale client save from a second page shows the conflict and the current version", async ({
  page,
  context,
}) => {
  const client = juniper();
  await seedRecords({ clients: [client] });
  const second = await context.newPage();
  await page.goto(`/#/clients/${client.id}`);
  await second.goto(`/#/clients/${client.id}`);
  // Both pages edit the client on the same version.
  await editClient(page);
  await editClient(second);

  await clientName(second).fill("Juniper Holdings");
  await saveClient(second);
  await expect(
    second.getByRole("heading", { name: "Juniper Holdings", level: 1 }),
  ).toBeVisible();

  await clientName(page).fill("Juniper Events");
  await recordHeader(page, "clients.detail").getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "This client changed since you opened it",
  );
  await expect(clientName(page)).toHaveValue("Juniper Holdings");
  // Saving from the current version works.
  await clientName(page).fill("Juniper Events");
  await saveClient(page);
  await expect(
    page.getByRole("heading", { name: "Juniper Events", level: 1 }),
  ).toBeVisible();
});

// A Person client is named for its Primary POC.
test("a Person client takes its POC's name, and renaming the POC renames it", async ({ page }) => {
  await seedRecords();
  await page.goto("/#/sales/network");
  await page.getByRole("button", { name: "New Client", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await choose(dialog.getByLabel("Type"), { label: "Person" });
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveCount(0);
  await dialog.getByLabel("Contact Name *", { exact: true }).fill("Rowan Hale");
  await dialog.getByRole("button", { name: "Create Client" }).click();
  await expect(page.getByRole("heading", { name: "Rowan Hale", level: 1 })).toBeVisible();

  // The page's Edit: the title isn't an input; the POC's name is, in Contacts,
  // and the title follows it as typed.
  await editClient(page);
  await expect(clientName(page)).toHaveCount(0);
  await card(page, "contacts").getByLabel("Contact Name *", { exact: true }).fill("Rowan Hale-Ito");
  await expect(page.getByRole("heading", { name: "Rowan Hale-Ito", level: 1 })).toBeVisible();
  await saveClient(page);
  await expect(page.getByRole("heading", { name: "Rowan Hale-Ito", level: 1 })).toBeVisible();

  // Back to Organization: the name stays and is editable again.
  await editClient(page);
  await choose(card(page, "client-facts").getByLabel("Type", { exact: true }), { label: "Organization" });
  await expect(clientName(page)).toHaveValue("Rowan Hale-Ito");
  await clientName(page).fill("Hale Events");
  await saveClient(page);
  await expect(page.getByRole("heading", { name: "Hale Events", level: 1 })).toBeVisible();
});

// One page of cards, no tabs or Proposal tracker; Client facts edits
// in place with the page's Edit; the Salespeople picker lists people by their
// role's levels.
test("client page: cards on one page, Client facts edits in place", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await page.goto(`/#/clients/${juniper().id}`);
  await expect(page.getByRole("tab")).toHaveCount(0);
  await expect(page.getByText("Proposal Tracker")).toHaveCount(0);
  for (const heading of ["Client Facts", "Contacts", "Events"])
    await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
  await expect(page.getByText("Olivia Bennett", { exact: true })).toBeVisible();

  await editClient(page);
  await page.locator(".account-info").getByRole("textbox", { name: "Tags" }).fill("vip, gala");

  // The client's Salespeople picker.
  const list = await openSalespeople(page.locator(".account-info"));
  // The picker follows the role, not the Leads and Events levels:
  // Sales Managers, Salespeople and Marketing are offered, the other roles not.
  const offered = ["sales_manager", "salesperson", "marketing"];
  // The people list may still be loading when the picker opens.
  const names = seedUsers.filter((user) => offered.includes(user.role)).map((user) => user.name);
  await expect.poll(async () => {
    const texts = await list.getByRole("option").allTextContents();
    return names.every((name) => texts.some((text) => text.includes(name)));
  }).toBe(true);
  const options = await list.getByRole("option").allTextContents();
  for (const user of seedUsers.filter((user) => !isAdminRole(user.role)))
    expect(options.some((text) => text.includes(user.name)), `${user.role} ${user.name}`).toBe(offered.includes(user.role));
  await page.keyboard.press("Escape");
  await saveClient(page);
  await expect(page.locator(".account-info")).toContainText("vip, gala");
  await page.reload();
  await expect(page.locator(".account-info")).toContainText("vip, gala");
});
