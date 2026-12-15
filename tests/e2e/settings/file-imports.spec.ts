import { Buffer } from "node:buffer";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import type { EventStatus, FlowEvent } from "../../../shared/core-records";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";
import { syntheticBeoDocx, syntheticBeoPdf, syntheticBeoPdfLines } from "../../fixtures/beo/synthetic-beo";

// Settings › Imports bulk file imports as the seeded Admin, with
// synthetic files only. Proposals: ten files (some .docx + PDF pairs) named the
// team's way are matched to their events, one match is changed, the unmatched
// file must be skipped first, and Confirm creates the proposals on the
// chosen events at their events' stages, with every file in the summary.
// BEOs: five Word and PDF BEOs land on their events after review, a PDF's
// sections filled from its text, and an event that has a BEO asks Replace or
// Skip. E2E has no file storage, so the storage steps are answered here.

const event = (id: string, title: string, date: string, status: EventStatus): FlowEvent => ({
  ...fallGala(), id: `e0000000-0000-4000-8000-00000000${id}`, title, date, startsAt: `${date}T22:00:00.000Z`, status,
});
const luana = event("4031", "Luana: Holiday Party", "2026-12-05", "p_sent");
const acmeThisYear = event("4032", "Acme Gala", "2026-11-14", "closed");
const acmeNextYear = event("4033", "Acme Gala", "2027-11-13", "negotiation");
const garden = event("4034", "Sample Garden Lunch", "2027-06-12", "finished");
const testwood = event("4035", "Testwood Reunion", "2027-05-08", "inquiry");
const brightside = event("4036", "Brightside Retreat", "2027-03-03", "p_creation");

const word = (name: string) => ({ name, mimeType: DOCX_TYPE, buffer: Buffer.from("PK synthetic proposal") });
const pdf = (name: string) => ({ name, mimeType: PDF_TYPE, buffer: Buffer.from("%PDF-1.4 synthetic") });

// The proposal version upload: the ticket points at /storage-mock/, the PUT succeeds
// and completing answers with the proposal as the API has it.
async function mockProposalStorage(page: Page) {
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200 }));
  await page.route(/\/api\/proposals\/[^/]+\/versions/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const [, , , proposalId, , versionId, action] = url.pathname.split("/");
    if (!versionId)
      return route.fulfill({ status: 201, json: { versionId: "00000000-0000-4000-8000-000000004030", expiresAt: new Date(Date.now() + 300_000).toISOString(),
        uploads: [{ name: "docx", url: `${url.origin}/storage-mock/${proposalId}.docx`, headers: { "Content-Type": DOCX_TYPE } }] } });
    if (action === "complete") {
      const response = await page.request.get(`${url.origin}/api/proposals/${proposalId}`, { headers: { authorization: request.headers().authorization ?? "" } });
      return route.fulfill({ response });
    }
    return route.fulfill({ json: { id: versionId, cancelled: true } });
  });
}

test("ten proposal files land on their events, after one match is changed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [luana, acmeThisYear, acmeNextYear, garden, testwood, brightside] });
  await mockProposalStorage(page);
  await page.goto("/#/settings?view=imports");
  await page.getByRole("link", { name: "Proposal files" }).click();
  await page.getByLabel("Proposal files").setInputFiles([
    word("Luana_ Holiday Party 12.5.docx"), pdf("Luana_ Holiday Party 12.5.pdf"),
    word("Acme Gala 11.14.docx"),
    word("Acme Gala 11.13.docx"), pdf("Acme Gala 11.13.pdf"),
    word("Sample Garden Lunch 6.12.docx"),
    word("Testwood Reunion 5.8.docx"), pdf("Testwood Reunion 5.8.pdf"),
    word("Brightside Retreat 3.3.docx"),
    pdf("Mystery.pdf"),
  ]);
  const review = page.getByRole("table", { name: "Proposal files" });
  const row = (label: string) => review.getByRole("row", { name: label, exact: true });
  // Seven file rows, the header, and Mystery.pdf's new-lead fields.
  await expect(review.getByRole("row")).toHaveCount(9);
  // The name points at the event; the day tells the two Acme galas apart.
  await expect(row("Luana_ Holiday Party 12.5.docx + Luana_ Holiday Party 12.5.pdf").getByRole("combobox", { name: /^Event for/ })).toContainText("Luana: Holiday Party");
  await expect(row("Acme Gala 11.13.docx + Acme Gala 11.13.pdf").getByRole("combobox", { name: /^Event for/ })).toContainText("Nov 13, 2027");
  await expect(row("Acme Gala 11.14.docx").getByRole("combobox", { name: /^Event for/ })).toContainText("Nov 14, 2026");
  await expect(row("Sample Garden Lunch 6.12.docx").getByRole("combobox", { name: /^Stage for/ })).toContainText("From the event: Closed");
  const mystery = row("Mystery.pdf");
  // An unmatched file defaults to Create new lead, and can't be read for a date.
  await expect(mystery.getByRole("combobox", { name: "Event for Mystery.pdf" })).toContainText("Create new lead");
  await expect(review.getByRole("group", { name: "New lead for Mystery.pdf" }).getByRole("alert")).toHaveText("The new lead needs a date.");

  // The unmatched file stops Confirm until it is given a lead or skipped.
  await page.getByRole("button", { name: "Import proposals" }).click();
  await expect(page.getByText("Give every new lead a title and a date before importing.")).toBeVisible();
  await choose(mystery.getByRole("combobox", { name: "Event for Mystery.pdf" }), "skip");
  // Change one match: this year's Acme file belongs to the Testwood reunion.
  await choose(row("Acme Gala 11.14.docx").getByRole("combobox", { name: "Event for Acme Gala 11.14.docx" }), testwood.id);
  await page.getByRole("button", { name: "Import proposals" }).click();

  const summary = page.getByRole("table", { name: "Import summary" });
  await expect(page.getByRole("status").filter({ hasText: "created" })).toHaveText("5 created, 1 versions added, 0 replaced, 1 skipped, 0 failed.");
  await expect(summary.getByRole("row")).toHaveCount(8);
  await expect(summary.getByRole("row", { name: /Mystery\.pdf/ })).toContainText("Skipped");
  await expect(summary.getByRole("row", { name: /Testwood Reunion 5\.8\.docx/ })).toContainText("Version added");

  // One proposal per event, at the event's status; this year's Acme gala got none.
  const stages = async (eventId: string) =>
    (await browserDb((db) => db.select({ stage: s.proposals.stage, title: s.proposals.title }).from(s.proposals).where(eq(s.proposals.eventId, eventId))));
  expect(await stages(luana.id)).toEqual([{ stage: "p_sent", title: "Luana: Holiday Party" }]);
  expect(await stages(acmeNextYear.id)).toEqual([{ stage: "negotiation", title: "Acme Gala" }]);
  expect(await stages(garden.id)).toEqual([{ stage: "closed", title: "Sample Garden Lunch" }]);
  expect(await stages(testwood.id)).toEqual([{ stage: "inquiry", title: "Acme Gala" }]);
  expect(await stages(brightside.id)).toEqual([{ stage: "p_creation", title: "Brightside Retreat" }]);
  expect(await stages(acmeThisYear.id)).toEqual([]);
  // The events themselves are left as they were.
  const [luanaNow] = await browserDb((db) => db.select({ status: s.events.status }).from(s.events).where(eq(s.events.id, luana.id)));
  expect(luanaNow.status).toBe("p_sent");
});

test("five BEOs, Word and PDF, land on their events after review", async ({ page }) => {
  const harbor = event("4037", "Sample Harbor Reunion", "2027-05-08", "closed");
  const brunch = event("4038", "Sample Brunch", "2027-05-08", "closed");
  const lunch = event("4034", "Sample Garden Lunch", "2027-06-12", "closed");
  const picnic = event("4039", "Sample Picnic", "2027-07-04", "closed");
  await seedRecords({ clients: [juniper()], events: [fallGala(), harbor, brunch, lunch, picnic] });
  await browserDb((db) => db.insert(s.beos).values({ eventId: fallGala().id }));
  const stored: string[] = [];
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200 }));
  await page.route("**/api/documents**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/api/documents") {
      stored.push(request.postDataJSON().recordId);
      return route.fulfill({ json: { id: "d0000000-0000-4000-8000-000000004030", url: `${url.origin}/storage-mock/beo.docx`, headers: {} } });
    }
    if (request.method() === "POST" && url.pathname.endsWith("/complete"))
      return route.fulfill({ json: { id: "d0000000-0000-4000-8000-000000004030", name: "BEO", docType: "beo", recordType: "event",
        recordId: stored.at(-1), group: "", protected: false, updatedAt: new Date().toISOString(), versions: [] } });
    return route.continue();
  });

  await page.goto("/#/settings/imports/files/beos");
  await page.getByLabel("BEO files").setInputFiles([
    // Matched by the BEO's own title and date.
    { name: "harbor.docx", mimeType: DOCX_TYPE, buffer: Buffer.from(syntheticBeoDocx()) },
    // By name.
    { name: "Sample Brunch 5.8.docx", mimeType: DOCX_TYPE, buffer: Buffer.from(syntheticBeoDocx("BEO Sample Brunch")) },
    { name: "Sample Garden Lunch 6.12.pdf", mimeType: PDF_TYPE, buffer: Buffer.from(await syntheticBeoPdf()) },
    { name: "picnic.pdf", mimeType: PDF_TYPE, buffer: Buffer.from(await syntheticBeoPdf(syntheticBeoPdfLines("BEO Sample Picnic", "07/04/2027"))) },
    // Fall gala already has a BEO.
    { name: "Fall gala 11.14.docx", mimeType: DOCX_TYPE, buffer: Buffer.from(syntheticBeoDocx("BEO Fall gala")) },
  ]);
  const review = page.getByRole("table", { name: "BEO files" });
  const row = (name: string) => review.getByRole("row", { name, exact: true });
  await expect(review.getByRole("row")).toHaveCount(6);
  await expect(row("harbor.docx").getByRole("combobox", { name: "Event for harbor.docx" })).toContainText("Sample Harbor Reunion");
  await expect(row("harbor.docx")).toContainText("Matched by the text");
  await expect(row("picnic.pdf").getByRole("combobox", { name: "Event for picnic.pdf" })).toContainText("Sample Picnic");
  await expect(row("Sample Garden Lunch 6.12.pdf")).toContainText("Matched by file name");

  // The PDF's sections come from its text, and can be fixed in the review.
  await row("picnic.pdf").getByRole("button", { name: "Review picnic.pdf" }).click();
  const drawer = page.getByRole("dialog", { name: "Review picnic.pdf" });
  await expect(drawer.getByLabel("menu")).toHaveValue("Invented salad - bowls");
  await expect(drawer.getByLabel("Cue 1")).toHaveValue("Guests Arrive");
  await drawer.getByLabel("Cue 2").fill("Picnic lunch served");
  await drawer.getByRole("button", { name: "Done" }).click();

  // An event that has a BEO: replace it.
  await choose(row("Fall gala 11.14.docx").getByRole("combobox", { name: "Existing BEO for Fall gala 11.14.docx" }), "replace");
  await page.getByRole("button", { name: "Import BEOs" }).click();
  await expect(page.getByRole("status").filter({ hasText: "created" })).toHaveText("4 created, 0 versions added, 1 replaced, 0 skipped, 0 failed.");
  await expect(page.getByRole("table", { name: "Import summary" }).getByRole("row")).toHaveCount(6);
  expect(stored.sort()).toEqual([fallGala().id, harbor.id, brunch.id, lunch.id, picnic.id].sort());

  const cues = async (eventId: string) =>
    (await browserDb((db) => db.select({ cue: s.beoRunOfShow.cue }).from(s.beoRunOfShow).where(eq(s.beoRunOfShow.eventId, eventId)).orderBy(s.beoRunOfShow.sortOrder))).map((r) => r.cue);
  expect(await cues(picnic.id)).toEqual(["Guests Arrive", "Picnic lunch served"]);
  expect(await cues(lunch.id)).toEqual(["Guests Arrive", "Lunch Served"]);
  expect(await cues(harbor.id)).toContain("Guests Arrive");
  const [gardenBeo] = await browserDb((db) => db.select({ notes: s.beos.additionalNotes }).from(s.beos).where(eq(s.beos.eventId, lunch.id)));
  expect(gardenBeo.notes).toContain("Sample lemonade - dispensers");
});
