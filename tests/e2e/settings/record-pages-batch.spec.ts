import { eq } from "drizzle-orm";
import type { Locator } from "@playwright/test";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { browserDb, seedInventory, seedRecords } from "../database";
import { chairs, fallGala, juniper } from "../fixtures";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editRecord, saveRecord } from "../record-page";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { actorFor } from "../../../shared/access";
import { baseInvoiceContent } from "../../../shared/document-template";
import { recipeInputSchema } from "../../../shared/recipes";
import { sopInputSchema } from "../../../shared/sops";
import { taskInputSchema, type TaskInput } from "../../../shared/tasks";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";
import { createRecipe } from "../../../worker/records/kitchen/recipes";
import { createSop } from "../../../worker/records/tasks/sops";
import { createTask } from "../../../worker/records/tasks/tasks";
import { createNote } from "../../../worker/records/notes/notes-docs";

// FLOW-607 to FLOW-610: the Option A record pages. The header holds the
// record's title and its own actions; At a glance sits above a wide column and
// a rail. The client, venue and vendor pages have one page-wide Edit in the
// header; the others' fact cards each have their own Edit that turns only that
// card into a form. Checked at 1280×800, with the editor open for crowding.
const admin = actorFor(signedInUser.id, seedUsers[0].role);
const heading = (page: Page) => page.locator(".page-heading").first();
const glance = (page: Page) => page.locator('section[aria-label="At a glance"]').first();
const block = (page: Page, id: string) => page.locator(`[data-block-id="${id}"]`);
const editButton = (scope: Locator) => scope.getByRole("button", { name: "Edit", exact: true });

// The page opens on the record: its title in the header, and a page-wide Edit
// there only on a page that has one.
async function openRecord(page: Page, path: string, title: string | RegExp, { pageEdit = false } = {}) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(path);
  await expect(heading(page).locator("h1")).toHaveText(title);
  await expect(editButton(heading(page))).toHaveCount(pageEdit ? 1 : 0);
}

// Exactly these At a glance tiles (a tile with no value is left out).
async function expectGlance(page: Page, keys: string[]) {
  await expect(glance(page).locator(".glance-tile")).toHaveCount(keys.length);
  for (const key of keys) await expect(glance(page).locator(`[data-glance="${key}"]`)).toBeVisible();
}

// A card's own Edit turns only that card into a form (another card hides its
// Edit meanwhile); Save stores the change, so it is there after a reload.
async function editCard(page: Page, { card, other, input, value, save = "Save", saved }: {
  card: string; other?: string; input: (card: Locator) => Locator; value: string; save?: string; saved?: Locator;
}) {
  const scope = block(page, card);
  await expect(input(scope)).toHaveCount(0);
  if (other) await expect(editButton(block(page, other)).first()).toBeVisible();
  await editButton(scope).first().click();
  await expect(input(scope)).toBeVisible();
  if (other) await expect(editButton(block(page, other))).toHaveCount(0);
  await input(scope).fill(value);
  await scope.getByRole("button", { name: save, exact: true }).click();
  await expect(input(scope)).toHaveCount(0);
  await page.reload();
  await expect(saved ?? scope).toContainText(value);
}

// Page-wide Edit: the header's Edit turns the card's fields into inputs (the
// card has no Edit of its own); Save changes stores the change, so it is there
// after a reload.
async function editWholePage(page: Page, { pageKey, card, input, value, saved }: {
  pageKey: string; card: string; input: (card: Locator) => Locator; value: string; saved?: Locator;
}) {
  const scope = block(page, card);
  await expect(input(scope)).toHaveCount(0);
  await expect(editButton(scope)).toHaveCount(0);
  await editRecord(page, pageKey);
  await expect(input(scope)).toBeVisible();
  await expect(editButton(scope)).toHaveCount(0);
  await input(scope).fill(value);
  await saveRecord(page, pageKey);
  await expect(input(scope)).toHaveCount(0);
  await page.reload();
  await expect(saved ?? scope).toContainText(value);
}

// With the page editor open, the header and the glance don't crowd.
async function expectRoomyWhileEditing(page: Page, { withGlance = true } = {}) {
  await startEditing(page);
  await expectNoCrowding(heading(page));
  if (withGlance) await expectNoCrowding(glance(page));
}

const venueId = "d0000000-0000-4000-8000-000000000607";
const vendorId = "e0000000-0000-4000-8000-000000000607";
const sopDoc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Wipe every station before close." }] }] };

type RecordCase = {
  name: string; seed: () => Promise<string>; title: string; glance: string[];
  card: string; other?: string; input: (card: Locator) => Locator; value: string; save?: string; saved?: (page: Page) => Locator;
};

// The pages with one page-wide Edit in the header.
const pageEdit: (RecordCase & { pageKey: string })[] = [
  {
    name: "client",
    pageKey: "clients.detail",
    seed: async () => { await seedRecords({ clients: [juniper()] }); return `/#/clients/${juniper().id}`; },
    title: juniper().name,
    glance: ["kind", "assignedSalespersonId", "eventCount", "lastContactAt"],
    card: "client-facts",
    input: (card) => card.getByRole("textbox", { name: "Notes", exact: true }),
    value: "Prefers email",
  },
  {
    name: "venue",
    pageKey: "venues.detail",
    seed: async () => {
      await browserDb((db) => db.insert(s.venues).values({ id: venueId, name: "The Glasshouse", address: "100 Garden Way" }));
      return `/#/venues/${venueId}`;
    },
    title: "The Glasshouse",
    glance: ["jurisdiction", "eventsHeld", "nextEvent"],
    card: "venue-facts",
    input: (card) => card.getByRole("combobox", { name: "Address", exact: true }),
    value: "200 Synthetic Way",
  },
  {
    name: "vendor",
    pageKey: "vendors.detail",
    seed: async () => {
      await browserDb((db) => db.insert(s.vendors).values({ id: vendorId, name: "Imperio", type: "food_distributor" }));
      return `/#/vendors/${vendorId}`;
    },
    title: "Imperio",
    glance: ["orderCutoff", "deliveryDays", "minimumOrderCents", "leadTimeDays"],
    card: "vendor-facts",
    input: (card) => card.getByRole("textbox", { name: "Order cutoff", exact: true }),
    value: "Tuesday 2 pm",
    // FLOW-749: the cutoff is in At a glance, so the read card leaves it out
    // (in Edit, Ordering facts has its input).
    saved: (page) => glance(page),
  },
];

for (const record of pageEdit)
  test(`the ${record.name} page has a glance and one page-wide Edit`, async ({ page }) => {
    const path = await record.seed();
    await openRecord(page, path, record.title, { pageEdit: true });
    await expectGlance(page, record.glance);
    await editWholePage(page, { ...record, saved: record.saved?.(page) });
    await expectRoomyWhileEditing(page);
  });

const fact607: RecordCase[] = [
  {
    name: "inventory item",
    seed: async () => { await seedInventory({ items: [chairs()] }); return `/#/inventory/${chairs().id}`; },
    title: chairs().name,
    // A rental seen by an Admin: every tile has a value.
    glance: ["totalQuantity", "freeThisMonth", "outOnEvents", "rentalPrice", "replacementCost", "itemType"],
    card: "item-facts",
    input: (card) => card.getByRole("textbox", { name: "Description", exact: true }),
    value: "Stackable synthetic chair",
  },
  {
    name: "recipe",
    seed: async () => {
      const dish = await browserDb((db) => createRecipe(db, admin, recipeInputSchema.parse({ name: "Synthetic herb chicken", category: "Mains", yield: { servings: 20 } })));
      return `/#/recipes/${dish.id}`;
    },
    title: "Synthetic herb chicken",
    glance: ["category", "yield", "costPerServing"],
    card: "dish", other: "method",
    input: (card) => card.locator('form[aria-label="Edit recipe"]').getByLabel(/^Description/),
    value: "Roasted with a synthetic herb crust",
  },
  {
    name: "SOP",
    seed: async () => {
      const sop = await browserDb((db) => createSop(db, admin, sopInputSchema.parse({ title: "Synthetic closing procedure", category: "Kitchen", content: sopDoc })));
      return `/#/sops/${sop.id}`;
    },
    title: "Synthetic closing procedure",
    glance: ["owner", "version", "updatedAt"],
    card: "procedure",
    input: (card) => card.getByLabel("Title", { exact: true }),
    value: "Synthetic closing procedure v2",
    save: "Save SOP",
    saved: (page) => heading(page).locator("h1"),
  },
];

for (const record of fact607)
  test(`FLOW-607: the ${record.name} page has a glance, no page Edit and card edit`, async ({ page }) => {
    const path = await record.seed();
    await openRecord(page, path, record.title);
    await expectGlance(page, record.glance);
    await editCard(page, { ...record, saved: record.saved?.(page) });
    await expectRoomyWhileEditing(page);
  });

test("FLOW-607: the order list page has a glance, approval and history", async ({ page }) => {
  const listId = await browserDb(async (db) => {
    const [list] = await db.insert(s.orderLists).values({ fromDate: "2026-11-01", toDate: "2026-11-30", status: "draft",
      createdBy: signedInUser.id, updatedBy: signedInUser.id }).returning();
    return list.id;
  });
  // FLOW-832: a draft list has the page-wide Edit.
  await openRecord(page, `/#/inventory/orders/${listId}`, /^Order list/, { pageEdit: true });
  for (const key of ["status", "dates", "lines", "vendors"]) await expect(glance(page).locator(`[data-glance="${key}"]`)).toBeVisible();
  for (const id of ["vendors", "approval", "history"]) await expect(block(page, id)).toBeVisible();
  await expectRoomyWhileEditing(page);
});

test("FLOW-607: the note page has no glance; the note, then links and history", async ({ page }) => {
  const note = await browserDb((db) => createNote(db, admin, { title: "Synthetic prep notes" }));
  await openRecord(page, `/#/notes/${note.id}`, "Synthetic prep notes");
  await expect(page.locator('section[aria-label="At a glance"]')).toHaveCount(0);
  for (const id of ["note", "linked-records", "history"]) await expect(block(page, id)).toBeVisible();
  await expectRoomyWhileEditing(page, { withGlance: false });
});

test("FLOW-608: the staff page has Status and More in the header, a glance and card edit", async ({ page }) => {
  const member = seedUsers.find((user) => user.role === "staff")!;
  await openRecord(page, `/#/staff/${member.id}`, member.name);
  const status = heading(page).getByRole("combobox", { name: "Status", exact: true });
  await expect(status.locator(".status-pill")).toHaveText("Active");
  await expect(heading(page).getByRole("combobox", { name: "More", exact: true })).toBeVisible();
  // FLOW-805: Skills in place of Status, which the header shows.
  await expectGlance(page, ["role", "positions", "skills", "mobile", "email", "drives"]);
  await expect(glance(page).locator('[data-glance="skills"]')).toContainText("0");
  await editCard(page, {
    card: "staff-facts", other: "staff-positions",
    input: (card) => card.getByRole("textbox", { name: "Name", exact: true }),
    value: "Jordan Example",
    // FLOW-749: the name is the page title, so the read card leaves it out.
    saved: heading(page).locator("h1"),
  });
  await expect(heading(page).locator("h1")).toHaveText("Jordan Example");
  await expectRoomyWhileEditing(page);
});

// A task made in the database, managed by the signed-in Admin.
const seedTask = (input: TaskInput) =>
  browserDb((db) => createTask(db, null, taskInputSchema.parse({ managerIds: [signedInUser.id], ...input })));

test("FLOW-609: the task page's glance, removed fields, status bubble and Details in the page's Edit (AC1-AC4)", async ({ page }) => {
  const worker = seedUsers.find((user) => user.role === "staff")!;
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const dueAt = businessTimeToUtc(addLocalDays(utcToBusinessTime(new Date()).date, 3), "17:00").toISOString();
  const taskId = await seedTask({ title: "Synthetic linen count", status: "in_progress", dueAt, assigneeIds: [worker.id], eventId: fallGala().id });
  await openRecord(page, `/#/tasks/${taskId}`, "Synthetic linen count", { pageEdit: true });

  // AC1: Status, Due, Assigned to, Event and Managers; status as its bubble.
  await expectGlance(page, ["status", "dueAt", "assignees", "eventTitle", "overseer"]);
  await expect(glance(page).locator('[data-glance="status"] .status-pill')).toHaveText("In progress");
  await expect(glance(page).locator('[data-glance="assignees"]')).toContainText(worker.name);
  await expect(glance(page).locator('[data-glance="eventTitle"]')).toContainText(fallGala().title);
  await expect(glance(page).locator('[data-glance="overseer"]')).toContainText("Test Admin");

  // AC2: the removed fields are gone from the page.
  const main = page.locator("#main-content");
  for (const removed of ["Priority", "Checklist", "Created by", "Position", "Completed", "Linked SOP"])
    await expect(main).not.toContainText(removed);

  // AC3 (FLOW-749 since): Details shows no fact the header or the glance
  // already shows, so Status and Due are on the page once.
  const details = block(page, "details");
  await expect(heading(page).getByRole("combobox", { name: "Status", exact: true }).locator(".status-pill")).toHaveText("In progress");
  await expect(details.locator(".status-pill")).toHaveCount(0);
  for (const label of ["Status", "Due", "Assigned to", "Managers", "Event"])
    await expect(details.locator("dt", { hasText: new RegExp(`^${label}$`) })).toHaveCount(0);

  // AC4 (FLOW-832 since): the header's Edit turns Details and Notes into
  // inputs at once (no card has its own Edit); Save changes stores them.
  for (const card of ["details", "notes"]) await expect(editButton(block(page, card))).toHaveCount(0);
  await editRecord(page, "tasks.detail");
  await expect(details.getByRole("combobox", { name: "Assigned to", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Task notes" })).toBeVisible();
  await heading(page).getByRole("textbox", { name: "Task title", exact: true }).fill("Synthetic linen recount");
  await saveRecord(page, "tasks.detail");
  await expect(page.getByRole("textbox", { name: "Task notes" })).toHaveCount(0);
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.tasks).where(eq(s.tasks.id, taskId)))[0].title)).toBe("Synthetic linen recount");
  await page.reload();
  await expect(heading(page).locator("h1")).toHaveText("Synthetic linen recount");
  await expectRoomyWhileEditing(page);
});

test("FLOW-609 AC5: Pick up assigns an unassigned task and logs it in Assignment history", async ({ page }) => {
  const taskId = await seedTask({ title: "Synthetic ice delivery" });
  await openRecord(page, `/#/tasks/${taskId}`, "Synthetic ice delivery", { pageEdit: true });
  const history = block(page, "assignments");
  await expect(history).toContainText("Nobody has been assigned yet.");
  await heading(page).getByRole("button", { name: "Pick up Synthetic ice delivery", exact: true }).click();
  await expect(heading(page).getByRole("button", { name: "Drop Synthetic ice delivery", exact: true })).toBeVisible();
  const entries = page.getByRole("list", { name: "Assignment history" });
  await expect(entries.getByRole("listitem")).toHaveCount(1);
  await expect(entries).toContainText("Test Admin · Assigned");
  await expect(glance(page).locator('[data-glance="assignees"]')).toContainText("Test Admin");
  await expect.poll(() => browserDb(async (db) =>
    (await db.select().from(s.taskAssignees).where(eq(s.taskAssignees.taskId, taskId))).map((row) => row.userId))).toContain(signedInUser.id);
});

// A Pending invoice for the Fall gala: one $1,000.00 line, paid by Zelle.
const invoiceId = "e6100000-0000-4000-8000-000000000610";
async function seedInvoice() {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "finished" }] });
  await browserDb((db) => db.insert(s.invoices).values({
    id: invoiceId, eventId: fallGala().id, number: "INV-1114", amountTotal: 100000, balanceDue: 100000, method: "zelle", documentId: invoiceId,
    content: { lines: [{ id: "food", section: "Catering quote", description: "Garden salad", amountCents: 100000 }], adjustments: [], paymentText: "Pay Example Catering" },
    template: baseInvoiceContent(), company: { name: "Example Catering", address: "100 Example Way", logo: null },
    eventTitle: "Fall gala", eventDate: "2026-11-14", clientName: "Juniper Example", recipient: "juniper@example.com",
  }));
}
const figure = (page: Page, name: "subtotal" | "total" | "balance") => page.locator(`[data-invoice-figure="${name}"]`);
const tile = (page: Page, key: string) => glance(page).locator(`[data-glance="${key}"]`);

test("FLOW-610 AC1/AC3: the invoice header, glance and columns; Send is unavailable", async ({ page }) => {
  await seedInvoice();
  await openRecord(page, `/#/sales/invoices/${invoiceId}`, "INV-1114", { pageEdit: true });
  const action = (id: string) => heading(page).locator(`[data-header-action="sales.invoice.${id}"]`);
  // The status beside the number; View PDF and Send under More.
  await expect(heading(page).locator(".record-title-line .status-pill")).toHaveText("Pending");
  await expect(action("mark-paid").getByRole("button", { name: "Mark paid" })).toBeEnabled();
  await heading(page).getByRole("combobox", { name: "More", exact: true }).click();
  const options = page.getByRole("listbox", { name: "More" }).getByRole("option");
  await expect(options).toHaveText(["View PDF", "Send"]);
  // AC3: Send is disabled and says why on hover.
  await expect(options.last()).toHaveAttribute("aria-disabled", "true");
  await expect(options.last()).toHaveAttribute("title", /Sending is unavailable/);
  await page.keyboard.press("Escape");
  await expectGlance(page, ["client", "event", "eventDate", "total", "balanceDue", "sent"]);
  await expect(tile(page, "total")).toContainText("$1,000.00");
  // The wide column (Line items, Fees, Payment instructions) left of the rail
  // (Client, Event, Payments recorded, History), each in order.
  const boxes = async (ids: string[]) => Promise.all(ids.map(async (id) => (await block(page, id).boundingBox())!));
  const wide = await boxes(["document", "adjustments", "payment-instructions"]);
  const rail = await boxes(["client", "event", "payments", "history"]);
  for (const left of wide) for (const right of rail) expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  for (const column of [wide, rail])
    for (let i = 1; i < column.length; i += 1) expect(column[i].y).toBeGreaterThan(column[i - 1].y);
  await expectRoomyWhileEditing(page);
});

test("FLOW-610 AC2: the page-wide Edit adds a line; Save changes updates the figures and stores it", async ({ page }) => {
  await seedInvoice();
  await openRecord(page, `/#/sales/invoices/${invoiceId}`, "INV-1114", { pageEdit: true });
  const lines = block(page, "document");
  for (const card of ["document", "adjustments", "payment-instructions"]) await expect(editButton(block(page, card))).toHaveCount(0);
  await expect(lines.getByRole("button", { name: "Add line" })).toHaveCount(0);
  // FLOW-833: the header's Edit makes all three cards editable together.
  await editRecord(page, "sales.invoice");
  await expect(lines).toContainText("The stored PDF refreshes after saving.");
  await expect(page.getByRole("textbox", { name: "Payment instructions" })).toBeVisible();
  await lines.getByRole("button", { name: "Add line" }).click();
  await lines.getByRole("textbox", { name: "Description", exact: true }).last().fill("Synthetic dessert table");
  await lines.getByRole("spinbutton", { name: "Amount", exact: true }).last().fill("250");
  await expect(figure(page, "subtotal")).toHaveText("$1,250.00");
  await saveRecord(page, "sales.invoice");
  await expect(lines.getByRole("textbox", { name: "Description", exact: true })).toHaveCount(0);
  await expect(lines.getByRole("cell", { name: "Synthetic dessert table" })).toBeVisible();
  await expect(figure(page, "subtotal")).toHaveText("$1,250.00");
  await expect(figure(page, "total")).toHaveText("$1,250.00");
  await expect(figure(page, "balance")).toHaveText("$1,250.00");
  await expect(tile(page, "total")).toContainText("$1,250.00");
  await expect(tile(page, "balanceDue")).toContainText("$1,250.00");
  const stored = await browserDb(async (db) => (await db.select().from(s.invoices).where(eq(s.invoices.id, invoiceId)))[0]);
  expect(stored.content.lines.map((line) => [line.description, line.amountCents])).toEqual([["Garden salad", 100000], ["Synthetic dessert table", 25000]]);
  expect(stored.amountTotal).toBe(125000);
  // The stored PDF is rendered again.
  await expect.poll(() => browserDb(async (db) => (await db.select().from(s.jobs).where(eq(s.jobs.type, "invoice.render"))).length)).toBeGreaterThan(0);
});

test("FLOW-610 AC4: Mark paid records a payment in Payments recorded and History", async ({ page }) => {
  await seedInvoice();
  await openRecord(page, `/#/sales/invoices/${invoiceId}`, "INV-1114", { pageEdit: true });
  await expect(figure(page, "balance")).toHaveText("$1,000.00");
  await heading(page).getByRole("button", { name: "Mark paid" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount", { exact: true }).fill("400");
  await dialog.getByRole("button", { name: "Record payment" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("table", { name: "Payments recorded" })).toContainText("$400.00");
  await expect(page.getByRole("list", { name: "Invoice history" })).toContainText(/Payment of \$400\.00 recorded/);
  await expect(figure(page, "balance")).toHaveText("$600.00");
  await expect(tile(page, "balanceDue")).toContainText("$600.00");
});
