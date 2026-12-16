import { setDateTime } from "../time-input";
import { choose, optionTexts } from "../dropdown";
import { test, expect, signedInUser } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { chairs, juniper, lead } from "../fixtures";
import { browserDb, seedInventory, seedLeads, seedRecords } from "../database";
import { eq } from "drizzle-orm";
import { events, listValues } from "../../../worker/db/schema";
import { answerDialog } from "../dialog";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { pickSalespeople } from "../salespeople-picker";

const maya = () => lead({ name: "Maya Ortiz", source: "Bark" });
const noah = () => lead({ name: "Noah Kim", source: "Thumbtack", channel: "collector", eventDate: null, needsReview: true });
const priya = () => lead({ name: "Priya Shah", source: "Referral", channel: "manual", status: "pitching", assignedSalespersonId: "a0000000-0000-4000-8000-000000000003" });
const leadRow = (page: import("@playwright/test").Page, name: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
// Ctrl/Cmd+click on a row (outside Status and links) selects it.
// The cells: the warning triangle, Status, then Created.
const ctrlSelect = (page: import("@playwright/test").Page, name: string) =>
  leadRow(page, name).getByRole("cell").nth(2).click({ modifiers: ["ControlOrMeta"] });

test("both Overview lead tables use the shared pager and carry over the old page size", async ({ page }) => {
  await seedLeads([
    ...Array.from({ length: 30 }, (_, index) => lead({ name: `Inquiry ${index + 1}` })),
    ...Array.from({ length: 30 }, (_, index) => lead({ name: `Sales lead ${index + 1}`, status: "negotiation" })),
  ]);
  await page.addInitScript((userId) => {
    localStorage.setItem(`flowbase.leads.page-size.${userId}`, "50");
  }, signedInUser.id);
  for (const route of ["/#/leads", "/#/sales/pipeline"]) {
    await page.goto(route);
    const pager = page.locator(".pagination");
    await expect(pager).toContainText("1–30 of 30 items");
    await expect(page.getByRole("combobox", { name: "Rows per page" })).toHaveAttribute("data-value", "50");
    await choose(page.getByRole("combobox", { name: "Rows per page" }), "10");
    await expect(pager).toContainText("1–10 of 30 items");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(pager).toContainText("11–20 of 30 items");
    await expect(pager).toContainText("Page 2 of 3");
    await expect(pager.getByRole("button", { name: /^\d+$/ })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("combobox", { name: "Rows per page" })).toHaveAttribute("data-value", "10");
  }
});

test("pipeline inbox filters by source, owner and status", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
  await expect(leadRow(page, "Noah Kim")).toBeVisible();
  await choose(page.getByLabel("Sources", { exact: true }), "Thumbtack");
  await expect(leadRow(page, "Noah Kim")).toBeVisible();
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
  await choose(page.getByLabel("Sources", { exact: true }), "Select all");
  await choose(page.getByLabel("Owners", { exact: true }), "unassigned");
  await expect(leadRow(page, "Priya Shah")).toHaveCount(0);
  await choose(page.getByLabel("Owners", { exact: true }), "Select all");
  await choose(page.getByLabel("Statuses", { exact: true }), ["Pitching"]);
  await expect(leadRow(page, "Priya Shah")).toBeVisible();
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
});

test("overview filters and sorts on both headings, keeping choices in the URL", async ({ page }) => {
  await seedLeads([
    lead({ name: "Zed", source: "Bark", receivedAt: "2026-10-01T14:00:00.000Z" }),
    lead({ name: "Amy", source: "Referral", receivedAt: "2026-10-03T14:00:00.000Z" }),
    lead({ name: "Middle", source: "Phone", receivedAt: "2026-10-02T14:00:00.000Z" }),
    lead({ name: "Sales Zed", source: "Bark", status: "negotiation", receivedAt: "2026-10-01T14:00:00.000Z" }),
    lead({ name: "Sales Amy", source: "Referral", status: "negotiation", receivedAt: "2026-10-03T14:00:00.000Z" }),
  ]);
  for (const route of ["/#/leads", "/#/sales/pipeline"]) {
    await page.goto(route);
    const rows = page.locator(".lead-pipeline-table tbody tr");
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Amy" : "Amy");
    await page.locator(".lead-pipeline-table").getByRole("button", { name: "Client" }).click();
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Amy" : "Amy");
    await page.locator(".lead-pipeline-table").getByRole("button", { name: "Client" }).click();
    await expect(rows.first()).toContainText(route.includes("sales") ? "Sales Zed" : "Zed");
    await choose(page.getByRole("combobox", { name: "Sources" }), "Bark");
    await choose(page.getByRole("combobox", { name: "Sources" }), "Referral");
    await expect(rows).toHaveCount(2);
    await expect(page).toHaveURL(/sources=Bark%2CReferral|sources=Referral%2CBark/);
    await page.reload();
    await expect(rows).toHaveCount(2);
    await choose(page.getByRole("combobox", { name: "Sources" }), "Select all");
    await expect(rows).toHaveCount(route.includes("sales") ? 2 : 3);
  }
});

test("column drag keeps width after reload in Leads and Inventory", async ({ page }) => {
  await seedLeads([maya()]);
  await seedInventory({ items: [chairs()] });
  for (const [route, label] of [["/#/leads", "Client"], ["/#/inventory", "Item"]]) {
    await page.goto(route);
    const handle = page.getByRole("separator", { name: `Resize ${label}` }).first();
    const header = handle.locator("xpath=ancestor::th[1]");
    const other = header.locator("xpath=following-sibling::th[1]");
    await expect(handle).toBeVisible();
    const before = await header.evaluate((element) => element.getBoundingClientRect().width);
    const otherBefore = await other.evaluate((element) => element.getBoundingClientRect().width);
    const box = await handle.boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width / 2 + 90, box!.y + box!.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => header.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(before + 50);
    expect(Math.abs(await other.evaluate((element) => element.getBoundingClientRect().width) - otherBefore)).toBeLessThan(2);
    await page.reload();
    await expect.poll(() => header.evaluate((element) => element.getBoundingClientRect().width)).toBeGreaterThan(before + 50);
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll("/", "\\/")}$`));
  }
});

// The owner filter is a filter dropdown like Statuses and Sources,
// with no "Owners" label in front of it, and still filters.
test("the owner filter has the same shape as Statuses and Sources and no label text", async ({ page }) => {
  await seedLeads([maya(), priya()]);
  await page.goto("/#/leads");
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
  const filters = page.locator(".filter-bar").first();
  await expect(filters.getByText("Owners", { exact: true })).toHaveCount(0);
  const owners = page.getByRole("combobox", { name: "Owners", exact: true });
  const statuses = page.getByRole("combobox", { name: "Statuses", exact: true });
  const sources = page.getByRole("combobox", { name: "Sources", exact: true });
  await expect(owners).toHaveText("All owners");
  for (const filter of [owners, statuses, sources]) await expect(filter).toHaveClass(/fb-select--filter/);
  const [owner, status, source] = await Promise.all([owners, statuses, sources].map((filter) => filter.boundingBox()));
  expect(owner!.height).toBe(status!.height);
  expect(owner!.height).toBe(source!.height);
  const style = (filter: typeof owners) => filter.evaluate((element) => {
    const css = getComputedStyle(element);
    return [css.borderRadius, css.fontSize, css.borderColor, css.backgroundColor].join("|");
  });
  expect(await style(owners)).toBe(await style(statuses));
  expect(await optionTexts(owners)).toEqual(expect.arrayContaining(["Deselect all", "Unassigned"]));
  await choose(owners, "unassigned");
  await expect(leadRow(page, "Priya Shah")).toHaveCount(0);
  await expect(leadRow(page, "Maya Ortiz")).toBeVisible();
});

// A lead opens the Event page, whose lead cards hold what the
// lead page showed. The ops header Edit (no event Edit on ops) turns their
// stored fields into inputs in place, saved with the page's Save; calculated
// values stay text.
const card = (page: import("@playwright/test").Page, name: string) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name, exact: true }) });

test("edits a field in each lead card on the Event page and keeps it after a reload", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark", budget: "$12,000", message: "Plated dinner." });
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true }).click();
  // First response is calculated: text, no input.
  await expect(card(page, "Lead source").locator("[data-readonly]", { hasText: "First response" })).toBeVisible();
  await expect(card(page, "Lead source").locator("[data-readonly]", { hasText: "First response" }).locator("input")).toHaveCount(0);

  await card(page, "Lead contact").getByRole("textbox", { name: "Email" }).fill("maya.o@example.com");
  // Any text.
  await card(page, "Lead contact").getByRole("textbox", { name: "Budget" }).fill("$15–20k");
  await card(page, "Lead contact").getByRole("textbox", { name: "Message" }).fill("Buffet for 60.");
  await choose(card(page, "Lead source").getByRole("combobox", { name: "Source" }), { label: "Referral" });
  await choose(card(page, "Lead source").getByRole("combobox", { name: "Channel" }), { label: "Manual" });
  await setDateTime(card(page, "Lead source"), "Received", "2026-10-05T09:30");
  await card(page, "Lead source").getByRole("textbox", { name: "Source lead", exact: true }).fill("ref-7");
  await card(page, "Lead notes").getByRole("textbox", { name: "Lead notes" }).fill("Call back Friday.");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true })).toBeVisible();

  await page.reload();
  await expect(card(page, "Lead contact")).toContainText("maya.o@example.com");
  await expect(card(page, "Lead contact")).toContainText("$15–20k");
  await expect(card(page, "Lead contact")).toContainText("Buffet for 60.");
  await expect(card(page, "Lead source")).toContainText("Referral");
  await expect(card(page, "Lead source")).toContainText("Manual");
  await expect(card(page, "Lead source")).toContainText("Oct 5, 2026");
  await expect(card(page, "Lead source")).toContainText("ref-7");
  await expect(card(page, "Lead notes")).toContainText("Call back Friday.");
});

// A lead from a site's email carries its link on the site.
test("the Lead source card opens the lead on its site in a new tab, and shows nothing without a link", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is desktop.");
  const linked = lead({ name: "Sam Example", source: "Bark", sourceLeadId: "7f3a9c21", sourceLeadUrl: "https://www.bark.com/sellers/leads/7f3a9c21/" });
  const unlinked = lead({ name: "Casey Example", source: "Eventective", sourceLeadUrl: "" });
  await seedLeads([linked, unlinked]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/#/events/${linked.id}/operations`);
  const open = card(page, "Lead source").getByRole("link", { name: "Open on Bark ↗" });
  await expect(open).toHaveAttribute("href", "https://www.bark.com/sellers/leads/7f3a9c21/");
  await expect(open).toHaveAttribute("target", "_blank");
  await expect(card(page, "Lead source")).toContainText("7f3a9c21");
  // With the editor open the link stays visible and nothing in the card crowds.
  await startEditing(page);
  await expect(card(page, "Lead source").getByText("Open on Bark ↗")).toBeVisible();
  await expectNoCrowding(card(page, "Lead source").locator(".info-grid"));
  await cancelEditing(page);

  await page.goto(`/#/events/${unlinked.id}/operations`);
  await expect(card(page, "Lead source")).toContainText("Eventective");
  await expect(card(page, "Lead source").getByText(/Open on/)).toHaveCount(0);
});

test("Cancel on the lead cards discards the changes", async ({ page }) => {
  const seeded = lead({ name: "Maya Ortiz", source: "Bark" });
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true }).click();
  await card(page, "Lead contact").getByRole("textbox", { name: "Name", exact: true }).fill("Someone else");
  await choose(page.getByRole("combobox", { name: "Channel" }), { label: "Import" });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await answerDialog(page, "Discard");
  await expect(card(page, "Lead contact")).toContainText("Maya Ortiz");
  await expect(page.getByText("Someone else")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "Lead source")).toContainText("Webhook");
});

test("bulk assigns selected unassigned leads", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  await choose(page.getByLabel("Owners", { exact: true }), "unassigned");
  await ctrlSelect(page, "Maya Ortiz");
  await ctrlSelect(page, "Noah Kim");
  await expect(page).toHaveURL(/#\/leads\?owners=unassigned$/);
  await expect(page.getByText("2 selected")).toBeVisible();
  // Owners are active sales users.
  const owner = seedUsers.find((user) => user.role === "salesperson")!;
  // The Salespeople picker.
  await pickSalespeople(page.locator("form", { has: page.getByRole("button", { name: "Assign selected" }) }), [owner.name]);
  await page.getByRole("button", { name: "Assign selected" }).click();
  await expect(leadRow(page, "Maya Ortiz")).toHaveCount(0);
  await expect(leadRow(page, "Noah Kim")).toHaveCount(0);
});

test("edits lead details and keeps a lost reason on the Event page", async ({ page }) => {
  // Each fixture call takes a new id, so keep the seeded one.
  const seeded = maya();
  await seedLeads([seeded]);
  await page.goto(`/#/events/${seeded.id}/operations`);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  await page.locator(".record-heading").getByRole("button", { name: "Edit", exact: true }).click();
  await card(page, "Lead contact").getByLabel("Phone").fill("2025550199");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("(202) 555-0199")).toBeVisible();
  await page.getByRole("combobox", { name: "Event status" }).click();
  await page.getByRole("option", { name: "Pitching" }).click();
  await expect(page.getByRole("combobox", { name: "Event status" })).toContainText("Pitching");
  await page.getByRole("combobox", { name: "Event status" }).click();
  await page.getByRole("option", { name: "Lost" }).click();
  // A confirm dialog with an optional reason, not the browser's prompt.
  const lost = page.getByRole("alertdialog", { name: "Mark Maya Ortiz as Lost?" });
  await lost.getByRole("textbox", { name: "Reason (optional)" }).fill("Booked another caterer");
  await lost.getByRole("button", { name: "Mark lost", exact: true }).click();
  await expect(card(page, "Lead source")).toContainText("Booked another caterer");
});

test("an old lead link opens the Event page, with no Convert step", async ({ page }) => {
  const target = lead({ name: "Maya Ortiz", status: "p_creation", eventType: "Wedding" });
  await seedLeads([target]);
  await page.goto(`/#/leads/${target.id}`);
  await expect(page).toHaveURL(new RegExp(`#/events/${target.id}$`));
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Linked events" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Convert/ })).toHaveCount(0);
});

test("possible duplicates can be merged from the Event page", async ({ page }) => {
  const bark = lead({ name: "Maya Ortiz", source: "Bark", sourceLeadId: "bark-77" });
  const thumbtack = lead({ name: "Maya O.", source: "Thumbtack", sourceLeadId: "tt-88", email: bark.email });
  await seedLeads([bark, thumbtack], [{ leadId: thumbtack.id, matchedLeadId: bark.id, reason: "email" }]);
  await page.goto(`/#/events/${bark.id}/operations`);
  const section = page.locator("section", { hasText: "Possible duplicates" });
  await expect(section.getByRole("link", { name: "Maya O." })).toBeVisible();
  await section.getByRole("button", { name: "Merge into this lead" }).click();
  await expect(page.getByText("Possible duplicates")).toHaveCount(0);
  const links = page.getByRole("list", { name: "Source links" });
  await expect(links.getByText("bark-77")).toBeVisible();
  await expect(links.getByText("tt-88")).toBeVisible();
});

test("logging a call with a follow-up shows it in the lead's log and creates a task", async ({
  page,
}) => {
  await seedLeads([maya()]);
  await page.goto("/#/leads");
  // The client name links to the record's Event page.
  await page.getByRole("link", { name: "Maya Ortiz", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Maya Ortiz", level: 1 }),
  ).toBeVisible();
  // Operations is in the event header's More.
  await choose(page.locator('[data-page-header="events.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Operations" });
  await expect(page.getByText("Nothing logged yet.")).toBeVisible();

  // The form opens from "Log a conversation".
  await page.getByRole("button", { name: "Log a conversation" }).click();
  await page.getByRole("button", { name: "Log conversation" }).click();
  await expect(page.getByRole("alert")).toContainText("Enter a summary.");
  await page.getByLabel("Summary *").fill("Wants a tasting before booking.");
  await page.getByLabel("Next follow-up").fill("2030-06-14");
  await page.getByRole("button", { name: "Log conversation" }).click();

  const entry = page.locator(".communication-log li");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("Call");
  await expect(entry).toContainText("Wants a tasting before booking.");
  await expect(entry).toContainText("Follow-up Jun 14, 2030 · open");
  await entry.getByRole("link", { name: "View task" }).click();
  await expect(
    page.getByRole("heading", { name: "Follow up: Maya Ortiz", level: 1 }),
  ).toBeVisible();
});

test("a row click opens the lead, only Status edits in the table, and selecting doesn't navigate", async ({ page }) => {
  await seedLeads([maya(), noah(), priya()]);
  await page.goto("/#/leads");
  const table = page.locator("table.lead-pipeline-table");
  // No Open column.
  await expect(table.getByRole("columnheader", { name: "Open" })).toHaveCount(0);
  await expect(table.getByRole("columnheader", { name: "BEO" })).toBeVisible();
  // Status is the only control in a row besides links.
  await expect(leadRow(page, "Maya Ortiz").getByRole("textbox")).toHaveCount(0);
  await expect(leadRow(page, "Maya Ortiz").getByRole("combobox")).toHaveCount(1);
  // The BEO cell shows — when there's none.
  await expect(leadRow(page, "Maya Ortiz").getByRole("cell").last()).toHaveText("—");

  // Drag and Shift select instead of opening.
  const cell = (name: string) => leadRow(page, name).getByRole("cell").nth(2);
  await cell("Maya Ortiz").hover();
  await page.mouse.down();
  await cell("Noah Kim").hover();
  await page.mouse.up();
  await expect(page.getByText("2 selected")).toBeVisible();
  await expect(page).toHaveURL(/#\/leads$/);
  await cell("Priya Shah").click({ modifiers: ["Shift"] });
  await expect(page).toHaveURL(/#\/leads$/);
  await page.getByRole("button", { name: "Clear", exact: true }).click();

  // Opening the Status dropdown doesn't open the lead.
  await leadRow(page, "Maya Ortiz").getByRole("combobox").click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/leads$/);

  // A plain click anywhere else on the row opens the record's Event page.
  await cell("Maya Ortiz").click();
  await expect(page).toHaveURL(/#\/events\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Maya Ortiz", level: 1 })).toBeVisible();
});

// The Client column shows the event's client as a bubble, else
// the contact, else nothing; Event shows "Inquiry" or the event type instead of
// repeating the person's name. Warnings are a yellow row and a triangle at the
// far left, never words. Checked at 1280 with the editor open.
test("Leads and Sales overview show the event's client, a warning triangle instead of badges, and Inquiry for no event name", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  await seedLeads([
    lead({ name: "", email: "", phone: "", status: "negotiation", convertedClientId: juniper().id, eventName: "Juniper gala", needsReview: true }),
    lead({ name: "Tara Thumb", source: "Thumbtack", eventType: "" }),
    lead({ name: "", source: "Thumbtack", eventType: "Birthday" }),
  ]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/sales/pipeline");
  const booked = page.getByRole("row").filter({ hasText: "Juniper gala" });
  await expect(booked.getByRole("link", { name: "Juniper & Co." })).toBeVisible();
  await expect(booked).not.toContainText("Unnamed lead");
  await expect(booked).not.toContainText("Needs review");
  // No email or phone: Needs review, as a triangle on a yellow row.
  await expect(booked).toHaveClass(/lead-needs-review/);
  const triangle = booked.getByRole("img", { name: "Needs review" });
  await expect(triangle).toBeVisible();
  await triangle.hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("No email or phone");
  await expect(tip).toContainText("Open the record to dismiss.");
  await page.mouse.move(0, 0);
  // Keyboard focus shows it too.
  await triangle.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await triangle.blur();
  await startEditing(page);
  await expectNoCrowding(booked.getByRole("cell").first());
  await expectNoCrowding(booked.getByRole("cell").nth(1));
  await cancelEditing(page);

  await page.goto("/#/leads");
  const named = leadRow(page, "Tara Thumb");
  await expect(named.getByRole("img", { name: /review|duplicate/ })).toHaveCount(0);
  await expect(named).not.toHaveClass(/lead-needs-review/);
  await expect(named.getByRole("cell", { name: "Inquiry", exact: true })).toBeVisible();
  const nameless = page.getByRole("row").filter({ hasText: "Birthday" });
  await expect(nameless).not.toContainText("Unnamed lead");
  await expect(nameless.getByRole("cell", { name: "Birthday", exact: true })).toBeVisible();
});

// New lead is an add form: Source (starting as Phone) and Name in the
// Required box; the optional fields under Contact and Event, then Salespeople
// and Notes; the message under Name after the first press.
test("New lead asks for Source and Name, groups the rest under Contact and Event, and shows a missing name under it", async ({ page }) => {
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New lead" });
  // No line under the title.
  await expect(form).not.toHaveAttribute("aria-describedby");
  await expect(form.getByText(/didn't arrive on its own/)).toHaveCount(0);
  await expect(form.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create lead"]);
  await expect(form.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Source\s*Required$/, /^Name\s*Required$/]);
  await expect(form.locator(".add-field__label").filter({ hasText: "*" })).toHaveCount(0);
  await expect(form.getByRole("combobox", { name: "Source", exact: true })).toHaveText(/Phone/);
  await expect(form.getByRole("region", { name: "Contact", exact: true }).locator(".add-field__label > :first-child")).toHaveText(["Phone", "Email"]);
  await expect(form.getByRole("region", { name: "Event", exact: true }).locator(".add-field__label > :first-child"))
    .toHaveText(["Event date", "Guests", "Event type", "Location", "Budget"]);
  await expect(form.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child"))
    .toHaveText(["Phone", "Email", "Event date", "Guests", "Event type", "Location", "Budget", "Salespeople", "Notes"]);

  await expect(form.locator(".add-field__error")).toHaveCount(0);
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Enter the lead's name."]);
  await expect(form.getByRole("alert")).toHaveCount(1);
  await expect(form.getByRole("alert")).toHaveText(/^1 required field is empty\./);
  await expect(form.getByText("Fill in 1 required field")).toBeVisible();
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toBeFocused();
});

// Event type is picked from Settings › Lists › Event types, never typed,
// and leaves out Internal (a lead is always a client event). The type is
// saved on the lead's event.
test("New lead's Event type offers the Event types list without Internal, and the lead's event keeps the chosen type", async ({ page }) => {
  await browserDb((db) => db.insert(listValues).values([
    { listKey: "event_type", label: "Barn dance", sortOrder: 10 },
    { listKey: "event_type", label: "Internal", sortOrder: 11 },
  ]));
  await page.goto("/#/leads");
  await page.getByRole("button", { name: "New lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New lead" });
  const type = form.getByRole("combobox", { name: "Event type", exact: true });
  expect(await optionTexts(type)).toEqual(["Not set", "Corporate", "Wedding", "Private", "Barn dance"]);
  await expect(form.getByRole("textbox", { name: "Event type" })).toHaveCount(0);
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Synthetic Hollis");
  await choose(type, { label: "Barn dance" });
  await expect(type).toHaveText(/Barn dance/);
  await expect(form.getByText("Required fields filled")).toBeVisible();
  await form.getByRole("button", { name: "Create lead" }).click();
  await expect(form).toHaveCount(0);

  const [row] = await browserDb((db) => db.select().from(events).where(eq(events.title, "Synthetic Hollis")));
  expect(row.eventType).toBe("Barn dance");
  expect(row.internal).toBe(false);
  await page.goto(`/#/events/${row.id}`);
  await expect(page.locator('[data-block-id="event-details"]')).toContainText("Barn dance");
});

// At 1280×800: with the page editor open the New lead button doesn't
// crowd (the form is modal, so the editor can't stay open behind it); open,
// its Required box, Event part, labels and footer don't crowd.
test("New lead doesn't crowd at 1280×800, its button with the editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/leads");
  const opener = page.getByRole("button", { name: "New lead", exact: true }).first();
  await startEditing(page);
  await expectNoCrowding(opener.locator(".."));
  await cancelEditing(page);
  await opener.click();
  const form = page.getByRole("dialog", { name: "New lead" });
  await expectNoCrowding(form.getByRole("region", { name: "Required" }));
  await expectNoCrowding(form.getByRole("region", { name: "Contact", exact: true }));
  await expectNoCrowding(form.getByRole("region", { name: "Event", exact: true }));
  for (const label of await form.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expectNoCrowding(form.locator(".form-actions"));
  await expect(form.getByRole("button", { name: "Create lead" })).toBeInViewport();
});
