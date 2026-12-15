import { setTime } from "../time-input";
import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { choose } from "../dropdown";
import { expectPdfPrinted, stubPdfFramePrint, watchNewPages } from "../print";
import { PDFDocument } from "pdf-lib";
import * as s from "../../../worker/db/schema";
import { defaultPublishedTemplate, ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { buildBeoDocument } from "../../../shared/structured-beo";
import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";

// FLOW-521 and FLOW-615 as the seeded Admin on a BEO built from a structured
// proposal: the editor in the proposal editor's style (toolbar, colour key,
// Sections rail, canvas); a newer proposal version shows "Proposal changed"
// and Review changes lists and applies it while keeping the timeline and
// custom sections; Override and "Use the proposal's"; the Timeline section
// edits the event's timeline; a second person reads it read-only until Take
// over. The proposal versions and BEO are seeded; invented names only.

const ids = {
  proposal: "f0000000-0000-4000-8000-000000000521",
  v1: "f0000000-0000-4000-8000-0000000005a1",
  v2: "f0000000-0000-4000-8000-0000000005a2",
  beo: "f0000000-0000-4000-8000-0000000005b1",
};
const file = { key: "proposal/synthetic/proposal.pdf", fileName: "Fall gala - Proposal.pdf", contentType: "application/pdf", size: 1000 };
const menu = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `m${index}`, recipeId: null, name: `Synthetic dish ${index + 1}`, group: index < 4 ? "Appetizers" : "Entrées" }));

async function seed({ approved = false } = {}) {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 55, endTime: "22:00" }] });
  await browserDb(async (db) => {
    await ensureBaseTemplates(db);
    const proposalTemplate = await defaultPublishedTemplate(db, "proposal");
    const beoTemplate = await defaultPublishedTemplate(db, "beo");
    const version = (guests: string, dishes: number): StructuredDocument => structuredDocumentSchema.parse({
      templateId: proposalTemplate.templateId, templateVersionId: proposalTemplate.id, templateVersion: proposalTemplate.number,
      values: { guestCount: guests }, catering: { perGuestCents: 4_500, menuItems: menu(dishes), customItems: [] },
      schedule: [{ id: "row1", time: "6pm", description: "Doors open" }],
    });
    await db.insert(s.proposals).values({ id: ids.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "closing" });
    const completedAt = new Date("2026-11-01T12:00:00Z");
    await db.insert(s.proposalVersions).values([
      { id: ids.v1, proposalId: ids.proposal, number: 1, status: "ready", pdf: file, completedAt, document: version("45", 8), templateVersionId: proposalTemplate.id },
      { id: ids.v2, proposalId: ids.proposal, number: 2, status: "ready", pdf: file, completedAt, document: version("55", 9), templateVersionId: proposalTemplate.id },
    ]);
    await db.update(s.proposals).set({ currentVersionId: approved ? ids.v1 : ids.v2 }).where(eq(s.proposals.id, ids.proposal));
    const built = buildBeoDocument({
      template: beoTemplate,
      version: { proposalId: ids.proposal, versionId: ids.v1, versionNumber: 1, document: version("45", 8) },
      values: { guestCount: "45" }, drinks: [], rentals: [], transportation: "", components: "",
    });
    const document: StructuredDocument = {
      ...built,
      customSections: [{ id: "c1", title: "Synthetic parking note", content: { type: "doc", content: [] }, lines: [] }],
      beo: { ...built.beo!, timeline: [...built.beo!.timeline, { id: "row2", time: "7pm", what: "Dinner service", who: "Synthetic captain" }] },
    };
    await db.insert(s.beos).values({
      id: ids.beo, eventId: fallGala().id, snapshot: {}, document, sourceProposalId: ids.proposal, sourceVersionId: ids.v1,
      ...(approved && { status: "approved" as const, approvedAt: new Date("2026-11-02T12:00:00Z") }),
    });
  });
}

async function storage(page: Page) {
  await page.route(/\.storage\.supabase\.co\//, (route) =>
    route.fulfill({ status: route.request().method() === "PUT" ? 200 : 404, headers: { "Access-Control-Allow-Origin": "*" } }));
}

// The BEO page's Edit (the BEO editor) lands on /edit.
const beoPage = () => `/#/events/${fallGala().id}/beo/${ids.beo}/edit`;
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a newer proposal version shows Proposal changed; Review changes lists it and keeps the timeline and custom sections (FLOW-521 AC3, FLOW-615 AC2)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  await expect(page.getByText("Built from Proposal v1").first()).toBeVisible();
  const changed = page.getByRole("status").filter({ hasText: "Proposal changed" });
  await expect(changed).toContainText("Guests 45 → 55");
  await expect(changed).toContainText("Menu");
  await expect(changed).toContainText("saved Proposal v2 on");
  await changed.getByRole("button", { name: "Review changes" }).click();
  const review = page.getByRole("dialog", { name: "Changes in Proposal v2" });
  await expect(review.getByRole("list", { name: "Proposal changes" })).toContainText("Guests 45 → 55");
  await review.getByRole("button", { name: "Apply changes" }).click();
  await expect(changed).toBeHidden();

  await expect(section(page, "Menu")).toContainText("For 55 guests");
  await expect(section(page, "Menu")).toContainText("Synthetic dish 9");
  await expect(page.getByLabel("Title of custom section 1")).toHaveValue("Synthetic parking note");

  await expect(page.getByText("Draft · unsaved changes", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save as new version" }).click();
  // Saved: the PDF is in Documents and the BEO is built from v2.
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Built from Proposal v2").first()).toBeVisible();
  await expect(page.getByRole("navigation", { name: "BEO and version" })).toContainText("Version 1");
  const [row] = await browserDb((db) => db.select({ sourceVersionId: s.beos.sourceVersionId }).from(s.beos).where(eq(s.beos.id, ids.beo)));
  expect(row.sourceVersionId).toBe(ids.v2);
});

test("the editor has the toolbar, colour key, Sections rail and canvas; Download offers Word and PDF (FLOW-615 AC1)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const toolbar = page.locator(".structured-editor-head");
  await expect(toolbar.getByRole("button", { name: "Preview" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Request approval" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Save as new version" })).toBeVisible();
  const key = page.getByRole("list", { name: "Colour key" });
  for (const label of ["Field (saves to the event)", "From the proposal", "Overridden", "Custom section (this event only)", "Photos", "Locked text"])
    await expect(key).toContainText(label);
  const rail = page.getByRole("navigation", { name: "Sections" });
  await expect(rail.getByRole("link")).toHaveText(["Event summary", "Menu", "Drinks", "Staff", "Setup & decor", "Timeline", "Kitchen notes", "Photos", "Custom sections", "Synthetic parking note"]);
  await expect(page.getByRole("region", { name: "BEO document" }).getByRole("region", { name: "Event summary" })).toContainText("Field");
  const download = toolbar.getByLabel("Download Fall gala BEO");
  await download.click();
  const formats = toolbar.getByRole("group", { name: "Formats for Fall gala BEO" });
  await expect(formats.getByRole("button", { name: "Word (.docx)" })).toBeVisible();
  await expect(formats.getByRole("button", { name: "PDF" })).toBeVisible();
  await download.click();

  // The Workspace Builder's editor open, the inspector docked (FLOW-546).
  await startEditing(page);
  await expectNoCrowding(toolbar);
  await expectNoCrowding(rail);
});

test("overriding Staff tags it Overridden; Use the proposal's takes the proposal's numbers at the next re-sync (FLOW-615 AC3)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const staff = section(page, "Staff");
  await expect(staff).toContainText("From the proposal");
  await staff.getByRole("button", { name: "Override Staff" }).click();
  await expect(staff).toContainText("Overridden");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("listitem").filter({ hasText: "Staff" })).toContainText("Overridden");
  await staff.getByRole("button", { name: "Add staff line" }).click();
  await expect(staff.getByLabel("Position 1")).toHaveValue("Staff");
  await staff.getByRole("button", { name: "Use the proposal's Staff" }).click();
  await expect(staff).toContainText("From the proposal");
  // The next re-sync brings in the proposal's Staff (none) again.
  await page.getByRole("status").filter({ hasText: "Proposal changed" }).getByRole("button", { name: "Review changes" }).click();
  await page.getByRole("dialog", { name: "Changes in Proposal v2" }).getByRole("button", { name: "Apply changes" }).click();
  await expect(staff.getByRole("cell", { name: "Staff", exact: true })).toHaveCount(0);
});

test("a timeline row added in the BEO is on the event's timeline, the BEO's Schedule and the printed BEO (FLOW-615 AC4)", async ({ page }) => {
  await seed();
  await storage(page);
  await page.goto(beoPage());
  const timeline = section(page, "Timeline");
  // The event has no timeline yet: the rows the BEO was built with are offered.
  await expect(timeline).toContainText("Dinner service");
  await timeline.getByRole("button", { name: "Add these to the timeline" }).click();
  await expect(timeline.getByLabel("What happens in timeline row 2")).toHaveValue("Dinner service");
  await expect(timeline.getByLabel("Who or notes for timeline row 2")).toHaveValue("Synthetic captain");

  await timeline.getByRole("button", { name: "Add timeline row" }).click();
  await setTime(timeline, "Time for timeline row 3", "21:15");
  await timeline.getByLabel("What happens in timeline row 3").fill("Synthetic sparkler send-off");
  await timeline.getByLabel("Who or notes for timeline row 3").fill("Synthetic floor lead");
  await timeline.getByLabel("Who or notes for timeline row 3").blur();
  await expect.poll(async () => (await browserDb((db) => db.select({ activity: s.eventTimelineEntries.activity, notes: s.eventTimelineEntries.notes })
    .from(s.eventTimelineEntries).where(eq(s.eventTimelineEntries.eventId, fallGala().id)))).map((one) => `${one.activity}/${one.notes}`).sort())
    .toEqual(["Dinner service/Synthetic captain", "Doors open/", "Synthetic sparkler send-off/Synthetic floor lead"]);

  // Saved: the printed BEO (the saved document's Schedule) has the row.
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const [row] = await browserDb((db) => db.select({ document: s.beos.document }).from(s.beos).where(eq(s.beos.id, ids.beo)));
  expect(row.document?.beo?.timeline.map((one) => `${one.time} ${one.what} ${one.who}`)).toEqual([
    "6:00 PM Doors open ", "7:00 PM Dinner service Synthetic captain", "9:15 PM Synthetic sparkler send-off Synthetic floor lead",
  ]);
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("Synthetic sparkler send-off").first()).toBeVisible();
});

test("a second person opening the editor sees it read-only with Take over (FLOW-615 AC5)", async ({ page }) => {
  await seed();
  await storage(page);
  // Someone else has had it open for a minute.
  await browserDb(async (db) => {
    await db.insert(s.beoEditLocks).values({ beoId: ids.beo, userId: "c0000000-0000-4000-8000-000000000401",
      startedAt: new Date(Date.now() - 60_000), heartbeatAt: new Date() });
  });
  await page.goto(beoPage());
  await expect(page.getByText(/is editing this BEO \(since .*\)\. You're viewing it read-only\./)).toBeVisible();
  await expect(page.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Components")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeDisabled();

  await page.getByRole("button", { name: "Take over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take over" }).click();
  await expect(page.getByText(/is editing this BEO/)).toHaveCount(0);
  await expect(page.getByLabel("Components")).toBeEnabled();
});

test("a Components edit after approval is listed under Changed since approval (FLOW-521 AC4)", async ({ page }) => {
  await seed({ approved: true });
  await storage(page);
  await page.goto(beoPage());
  await page.getByLabel("Components").fill("Synthetic food and drinks");
  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page.getByText("No unsaved changes", { exact: true })).toBeVisible({ timeout: 30_000 });
  const panel = page.getByRole("region", { name: "Changed since approval" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
});

// FLOW-682 AC2: a structured BEO's Print fetches its saved PDF (a signed
// storage link, another origin) and prints it from a blob: URL in a hidden
// frame over the BEO page; no new tab or window.
test("Print on a structured BEO's page prints its saved PDF in place (FLOW-682 AC2)", async ({ page, isMobile }) => {
  test.skip(isMobile, "Printing is the same on every viewport.");
  await seed();
  await browserDb((db) => db.insert(s.attachments).values({
    documentId: fallGala().id, recordType: "event", recordId: fallGala().id, group: "generated", fileName: "BEO-synthetic.pdf",
    displayName: "BEO - Fall gala", docType: "beo", versionNumber: 1, protected: true, status: "ready" as const,
    variants: [{ name: "original" as const, key: `beo/${fallGala().id}/v1/beo.pdf`, contentType: "application/pdf", size: 10 }],
  }));
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const pdf = Buffer.from(await doc.save());
  await page.route(/\.storage\.supabase\.co\/.*beo\.pdf/, (route) =>
    route.fulfill({ body: pdf, contentType: "application/pdf", headers: { "Access-Control-Allow-Origin": "*" } }));
  await stubPdfFramePrint(page);
  const opened = watchNewPages(page);
  await page.goto(`/#/events/${fallGala().id}/beo/${ids.beo}`);
  // The header's More › Print.
  await choose(page.locator('[data-page-header="beo.detail"]').getByRole("combobox", { name: "More", exact: true }), { label: "Print" });
  await expectPdfPrinted(page);
  await expect(page).toHaveURL(new RegExp(`/events/${fallGala().id}/beo/${ids.beo}$`));
  expect(opened).toEqual([]);
});
