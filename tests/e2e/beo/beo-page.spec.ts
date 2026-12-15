import { eq } from "drizzle-orm";
import { DOCX_TYPE } from "../../../shared/proposals";
import { setTime } from "../time-input";
import { choose } from "../dropdown";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";

// The BEO's own page (FLOW-221), where time is credited to the BEO; FLOW-612
// laid it out like the Proposal page, with the parts editor at /edit.
test("the hub links to the BEO page, which refuses another BEO's id", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const [beo] = await browserDb((db) =>
    db.insert(s.beos).values({ eventId: fallGala().id }).returning(),
  );
  // FLOW-601: the event's BEO card is on its Operations page.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await page.getByRole("link", { name: "Open BEO", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}$`));
  await expect(
    page.getByRole("heading", { name: "Fall gala · BEO", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Open BEO", exact: true })).toHaveCount(0);

  await page.goto(
    `/#/events/${fallGala().id}/beo/b0000000-0000-4000-8000-0000000000ff`,
  );
  await expect(page.getByRole("alert")).toHaveText("BEO not found.");
});

// FLOW-361: the BEO page shows the team's sample layout in order, saves the
// Event summary's Components and Set Up / Breakdown times, and lists the
// event's trucks under Transportation.
test("the BEO page follows the team's layout and saves components and times (FLOW-361)", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(s.beos).values({ eventId: fallGala().id });
    const [truck] = await db.insert(s.trucks).values({ name: "Synthetic Truck 7" }).returning();
    await db.insert(s.truckAssignments).values({ truckId: truck.id, eventId: fallGala().id,
      departsAt: new Date("2026-11-14T18:00:00Z"), returnsAt: new Date("2026-11-15T05:00:00Z") });
  });
  // FLOW-601: the event's BEO card is on its Operations page.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await page.getByRole("link", { name: "Open BEO", exact: true }).click();
  await page.locator('[data-page-header="beo.detail"]').getByRole("link", { name: "Edit", exact: true }).click();
  const parts = page.locator(".beo-section > h3");
  await expect(parts).toHaveText(["BEO", "Event summary", "Menu", "Drinks", "Staff", "Schedule", "Layout",
    "Setup/Decor list", "Inventory pull lists", "Photos of space", "Additional notes"]);
  const summary = page.locator('.beo-section[data-section="summary"]');
  await expect(summary).toContainText("Synthetic Truck 7");

  await page.getByRole("button", { name: "Edit summary times, setup details and notes" }).click();
  await page.getByLabel("Components").fill("food, drinks, staffing");
  await setTime(page, "Set up from", "15:00");
  await setTime(page, "Set up to", "17:00");
  await setTime(page, "Breakdown from", "23:00");
  await setTime(page, "Breakdown to", "23:59");
  await page.locator(".beo-edit").getByRole("button", { name: "Save", exact: true }).click();
  await expect(summary).toContainText("food, drinks, staffing");
  await expect(summary).toContainText("3:00 PM–5:00 PM");
  await expect(summary).toContainText("11:00 PM–11:59 PM");
  await page.reload();
  await expect(page.locator('.beo-section[data-section="summary"]')).toContainText("food, drinks, staffing");
});

const pdfVersion = (eventId: string) => ({
  documentId: eventId, recordType: "event", recordId: eventId, group: "generated", fileName: "BEO-2026-11-14.pdf",
  displayName: "BEO - Fall gala", docType: "beo", versionNumber: 1, protected: true, status: "ready" as const,
  variants: [{ name: "original" as const, key: `beo/${eventId}/v1/beo.pdf`, contentType: "application/pdf", size: 10 }],
});

// FLOW-612: the BEO page in the Proposal page's layout.
test("FLOW-612: the BEO page's header, glance, document, details and rail; approval flips Status and marks the version", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const [beo] = await browserDb(async (db) => {
    const rows = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
    await db.insert(s.attachments).values(pdfVersion(fallGala().id));
    return rows;
  });
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Fall gala · BEO", level: 1 })).toBeVisible();
  // AC1: Status beside the title; the header's Edit, Documents and More
  // (FLOW-826: Print, the downloads and Import BEO are under More).
  const status = page.getByRole("combobox", { name: "BEO status" });
  await expect(status).toHaveAttribute("data-value", "working_on");
  const header = page.locator('[data-page-header="beo.detail"]');
  const actions = await header.locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual(["beo-page.open-editor", "events.docs.menu", "record-header.more"]);
  await expect(header.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute("href", `#/events/${fallGala().id}/beo/${beo.id}/edit`);
  await expect(main.getByRole("button", { name: "Print", exact: true })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Open proposal" })).toHaveCount(0);
  const more = header.getByRole("combobox", { name: "More", exact: true });
  await more.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveText(["Print", "Download PDF", "Download Word", "Import BEO"]);
  await page.keyboard.press("Escape");
  // AC2: the glance tiles.
  await expect(main.locator(".glance-tile small")).toHaveText(["Event", "Client", "Status", "Guests", "Version", "Proposal"]);
  // AC3: the printout in the Document card and BEO details beside the rail.
  await expect(main.locator('[data-block-id="document"] .document-beo-preview')).toBeVisible();
  await expect(main.locator('[data-block-id="beo-facts"]')).toContainText("Production lead");
  const box = async (id: string) => (await main.locator(`[data-block-id="${id}"]`).first().boundingBox())!;
  const [documentBox, event, client, versions, log] = await Promise.all(["document", "event", "client", "versions", "change-log"].map(box));
  expect(event.x).toBeGreaterThan(documentBox.x + documentBox.width - 1);
  expect(event.y).toBeLessThan(client.y);
  expect(client.y).toBeLessThan(versions.y);
  expect(versions.y).toBeLessThan(log.y);
  const versionList = main.getByRole("list", { name: "Versions" });
  await expect(versionList).toContainText("Version 1");
  await expect(versionList.getByText("Approved")).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-page-header="beo.detail"] .page-header-right'));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await cancelEditing(page);

  // AC4: approving from the Status dropdown flips it and marks the version.
  await choose(status, { label: "Approved" });
  await expect(page.getByTestId("beo-status")).toHaveText("Approved");
  await expect(main.locator('[data-glance="status"] .status-pill--beo-approved')).toBeVisible();
  await expect(versionList.getByText("Approved")).toBeVisible();

  // AC5: the header's Edit opens the BEO editor.
  await header.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}/edit$`));
  // The back link names the page it came from (the navigation trail).
  await page.locator(".back-link").click();
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${beo.id}$`));
});

test("FLOW-612: a guest count changed after approval shows on the Guests tile and in the Change log", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 150 }] });
  const [beo] = await browserDb(async (db) => {
    const rows = await db.insert(s.beos).values({ eventId: fallGala().id, status: "approved", approvedAt: new Date() }).returning();
    await db.insert(s.beoChanges).values({ beoId: rows[0].id, eventId: fallGala().id, fieldKey: "guest_count", fieldLabel: "Guest count",
      section: "summary", oldValue: "120", newValue: "150" });
    return rows;
  });
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const guests = page.locator('[data-glance="guests"]');
  await expect(guests).toContainText("150");
  await expect(guests).toContainText("was 120 at approval");
  await expect(page.locator('[data-glance="status"]')).toContainText("1 changes since approval");
  const log = page.getByRole("list", { name: "Change log" });
  await expect(log).toContainText("Guest count");
  await expect(log).toContainText("after approval");
});

// FLOW-634: the BEO page links to the proposal it was built from.
const source = "f0000000-0000-4000-8000-000000000634";
const other = "f0000000-0000-4000-8000-000000000635";
const sourceVersion = "a0000000-0000-4000-8000-000000000744";
async function seedLinked({ sourceActive = true, withSource = true } = {}) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  return browserDb(async (db) => {
    await db.insert(s.proposals).values([
      { id: source, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "closing", active: sourceActive },
      { id: other, eventId: fallGala().id, clientId: juniper().id, title: "Buffet proposal", stage: "negotiation", active: !sourceActive },
    ]);
    // FLOW-744: the version the BEO was built from, for "(v1, active)".
    await db.insert(s.proposalVersions).values({ id: sourceVersion, proposalId: source, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: 1 } });
    await db.update(s.proposals).set({ currentVersionId: sourceVersion }).where(eq(s.proposals.id, source));
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id, ...(withSource && { sourceProposalId: source, sourceVersionId: sourceVersion }) }).returning();
    return beo;
  });
}

test("FLOW-634, FLOW-744, FLOW-826: Documents opens the proposal; the Proposal tile names the source plainly", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const beo = await seedLinked();
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const tile = page.locator('[data-glance="proposal"]');
  // FLOW-744 AC2: "From proposal: <name> (v<n>, active)".
  await expect(tile).toContainText("From proposal: Gala proposal (v1, active)");
  await expect(tile).not.toContainText("★");
  await expect(tile.getByRole("link", { name: "Gala proposal" })).toHaveAttribute("href", `#/proposals/${source}`);
  // The Event and Client cards don't repeat the glance's event, date, guests
  // and client: the venue, and the contact.
  const main = page.locator("#main-content");
  const eventCard = main.locator('[data-block-id="event"]');
  await expect(eventCard).toContainText("Venue");
  await expect(eventCard.getByText("Guests", { exact: true })).toHaveCount(0);
  await expect(eventCard.getByRole("link", { name: "Fall gala" })).toHaveCount(0);
  await expect(main.locator('[data-block-id="client"]').getByRole("link", { name: juniper().name })).toHaveCount(0);
  await startEditing(page);
  await expectNoCrowding(page.locator(".glance-tiles"));
  await cancelEditing(page);
  // FLOW-826: no Open proposal; the Documents menu marks this BEO and opens
  // the event's active proposal.
  await expect(page.getByRole("link", { name: "Open proposal" })).toHaveCount(0);
  const docs = page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "Documents", exact: true });
  await docs.click();
  await expect(page.getByRole("listbox", { name: "Documents" }).locator('[role="option"][data-value="beo"]')).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await choose(docs, { label: "Active proposal" });
  await expect(page).toHaveURL(new RegExp(`#/proposals/${source}$`));
});

test("FLOW-634: a source that is no longer active says so and links to the active proposal", async ({ page }) => {
  const beo = await seedLinked({ sourceActive: false });
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const tile = page.locator('[data-glance="proposal"]');
  await expect(tile).toContainText("From proposal: Gala proposal (v1)");
  await expect(tile).not.toContainText("active)");
  await expect(tile).toContainText("No longer the active proposal.");
  await tile.getByRole("link", { name: "Open the active proposal" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${other}$`));
});

test("FLOW-634: with no source the tile shows the active proposal, and that the BEO wasn't built from it", async ({ page }) => {
  const beo = await seedLinked({ withSource: false });
  await page.goto(`/#/events/${fallGala().id}/beo/${beo.id}`);
  const tile = page.locator('[data-glance="proposal"]');
  await expect(tile).toContainText("Active proposal: Gala proposal (v1, active)");
  await expect(tile).toContainText("This BEO wasn't built from it.");
  await expect(tile.getByRole("link", { name: "Gala proposal" })).toHaveAttribute("href", `#/proposals/${source}`);
});
