import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { mockAttachmentsApi } from "../mock-api";
import { events, proposalEditLocks, proposals, proposalVersions } from "../../../worker/db/schema";

// As the seeded Admin: New from template opens the structured editor
// with the event's details, a custom section is added, the client preview
// renders, and Save as new version uploads the Word and PDF files with the
// document. E2E has no file storage: the signed links are answered here.

const gala = { proposal: "f0000000-0000-4000-8000-000000000517" };

async function seedProposal() {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: gala.proposal, eventId: fallGala().id, clientId: juniper().id, title: "Gala proposal", stage: "negotiation" });
  });
}

async function storage(page: Page) {
  const uploads: Buffer[] = [];
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    if (route.request().method() === "PUT") {
      uploads.push(route.request().postDataBuffer() ?? Buffer.alloc(0));
      return route.fulfill({ status: 200, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  return uploads;
}

test("New from template fills the event's details and saves a structured version", async ({ page }) => {
  await seedProposal();
  const uploads = await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByRole("navigation", { name: "Proposal and version" })).toContainText("New from template");
  await expect(page.getByRole("spinbutton", { name: "# of Guests" })).toHaveValue("120");
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("2026-11-14");

  // The guest count saves to the event and the locked Contract shows it.
  const guests = page.getByRole("spinbutton", { name: "# of Guests" });
  await guests.fill("50");
  await guests.blur();
  await expect(page.getByRole("region", { name: "Contract" })).toContainText("for 50 guests");
  await expect.poll(async () => (await browserDb((db) => db.select({ n: events.guestCount }).from(events).where(eq(events.id, fallGala().id))))[0].n).toBe(50);

  await page.getByRole("button", { name: "Add custom section" }).click();
  await page.getByRole("textbox", { name: "Title of custom section 1" }).fill("String trio");
  await expect(page.getByRole("status").filter({ hasText: "Draft · unsaved changes" })).toBeVisible();

  await page.getByRole("button", { name: "Client preview" }).click();
  await expect(page.locator("svg.document-preview-page").first()).toBeVisible();
  await page.getByRole("button", { name: "Back to editor" }).click();

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  expect(uploads).toHaveLength(2);
  const kinds = uploads.map((file) => file.subarray(0, 4).toString("latin1")).sort();
  expect(kinds).toEqual(["%PDF", "PK\u0003\u0004"]);
  const rows = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect(rows).toHaveLength(1);
  expect(rows[0].templateVersionId).not.toBeNull();
  expect((rows[0].document as { customSections: { title: string }[] }).customSections.map((one) => one.title)).toEqual(["String trio"]);
});

const rail = (page: Page) => page.getByRole("navigation", { name: "Sections" }).locator(".structured-rail-custom > li");
const railOrder = async (page: Page) => (await rail(page).allTextContents()).map((text) => text.trim());

test("custom sections are dragged and moved with Alt+Up in the Sections rail, and keep that order", async ({ page }) => {
  await seedProposal();
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  for (const [index, title] of ["Welcome", "String trio", "Late snack"].entries()) {
    await page.getByRole("button", { name: "Add custom section" }).click();
    await page.getByRole("textbox", { name: `Title of custom section ${index + 1}` }).fill(title);
  }
  await expect.poll(() => railOrder(page)).toEqual(["Welcome", "String trio", "Late snack"]);

  // Drag the last section onto the first.
  await rail(page).filter({ hasText: "Late snack" }).dragTo(rail(page).filter({ hasText: "Welcome" }));
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "Welcome", "String trio"]);

  // Alt+Up moves the focused section and keeps focus on it.
  const trio = rail(page).filter({ hasText: "String trio" });
  await trio.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "String trio", "Welcome"]);
  await expect(rail(page).filter({ hasText: "String trio" })).toBeFocused();
  // Template blocks keep their order: the rail's top level is unchanged.
  await expect(page.getByRole("region", { name: "Contract" })).toBeVisible();

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect((row.document as { customSections: { title: string }[] }).customSections.map((one) => one.title)).toEqual(["Late snack", "String trio", "Welcome"]);

  // Reopened, the saved order holds.
  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect.poll(() => railOrder(page)).toEqual(["Late snack", "String trio", "Welcome"]);
});

// A small valid PNG, drawn in the page.
const png = async (page: Page) => Buffer.from(await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 240;
  canvas.height = 150;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#2f5d50";
  context.fillRect(0, 0, 240, 150);
  return canvas.toDataURL("image/png").split(",")[1];
}), "base64");

test("three photos are added with captions, reordered, saved and reopened in that order", async ({ page }) => {
  await seedProposal();
  const bucket = await mockAttachmentsApi(page);
  await storage(page);
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByText("0 of 12 photos")).toBeVisible();
  const picture = await png(page);
  await page.locator('input[type="file"][aria-label="Upload photos"]').setInputFiles(
    ["arch", "table", "dessert"].map((name) => ({ name: `${name}.png`, mimeType: "image/png", buffer: picture })));
  await expect(page.getByText("3 of 12 photos")).toBeVisible();
  expect(bucket.starts()).toBe(3);

  const captions = ["Ceremony arch", "Head table", "Dessert bar"];
  for (const [index, caption] of captions.entries()) await page.getByRole("textbox", { name: `Caption for photo ${index + 1}` }).fill(caption);
  await page.getByRole("button", { name: "Move photo 3 up" }).click();
  const shown = () => Promise.all([1, 2, 3].map((n) => page.getByRole("textbox", { name: `Caption for photo ${n}` }).inputValue()));
  await expect.poll(shown).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);

  await page.getByRole("button", { name: "Save as new version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${gala.proposal}$`), { timeout: 30_000 });
  const [row] = await browserDb((db) => db.select().from(proposalVersions).where(eq(proposalVersions.proposalId, gala.proposal)));
  expect((row.document as { photos: { caption: string }[] }).photos.map((one) => one.caption)).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);

  await page.goto(`/#/proposals/${gala.proposal}/edit`);
  await expect(page.getByText("3 of 12 photos")).toBeVisible();
  await expect.poll(shown).toEqual(["Ceremony arch", "Dessert bar", "Head table"]);
});

test("a second person opening the editor sees who is editing and can't save", async ({ page }) => {
  await seedProposal();
  await storage(page);
  // Someone else has had it open for a minute.
  await browserDb(async (db) => {
    await db.insert(proposalEditLocks).values({ proposalId: gala.proposal, userId: "c0000000-0000-4000-8000-000000000401",
      startedAt: new Date(Date.now() - 60_000), heartbeatAt: new Date() });
  });
  await page.goto(`/#/proposals/${gala.proposal}/edit?new=template`);
  await expect(page.getByText(/is editing this proposal \(since .*\)\. You're viewing it read-only\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Add custom section" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeDisabled();

  await page.getByRole("button", { name: "Take over" }).click();
  await page.getByRole("dialog", { name: "Take over editing?" }).getByRole("button", { name: "Take over" }).click();
  await expect(page.getByText(/is editing this proposal/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add custom section" })).toBeEnabled();
});
