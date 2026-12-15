import { eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { databaseTest, test, expect, mockBrowserAuth, signedInUser } from "../auth-fixture";
import { browserDb } from "../database";
import { answerDialog } from "../dialog";
import { crowdingIn, expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";
import { actorFor } from "../../../shared/access";
import { sopInputSchema } from "../../../shared/sops";
import { createSop } from "../../../worker/records/tasks/sops";
import { block, cancelRecord, editRecord, expectEditing, expectNoCardEdit, recordHeader, saveRecord } from "../record-page";

// The SOP page's one Edit (page-wide, as on the client page): the header's Edit
// turns the title, Procedure's category and the procedure with its toolbar into
// inputs; Cancel and Save changes take its place, and each save adds a version
// to Edit history. Attachments and Edit history stay as they are. Invented data.
const pageKey = "sops.detail";
const admin = actorFor(signedInUser.id, seedUsers[0].role);
const partTime = seedUsers.find((user) => user.role === "part_time_staff")!;
const cards = ["at-a-glance", "procedure", "attachments", "edit-history"];
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
const header = (page: Page) => recordHeader(page, pageKey);
const sidebarLink = (page: Page) => page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" });
const seedSop = () => browserDb((db) => createSop(db, admin, sopInputSchema.parse({ title: "Synthetic opening procedure", category: "Kitchen", content: doc("Light the ovens at six.") })));
const sopRow = async (id: string) => (await browserDb((db) => db.select().from(s.sops).where(eq(s.sops.id, id))))[0];
const versionRows = (id: string) => browserDb((db) => db.select().from(s.sopVersions).where(eq(s.sopVersions.sopId, id)));

test("Edit turns title, category and procedure into inputs; Save changes adds an Edit history row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sop = await seedSop();
  await page.goto(`/#/sops/${sop.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic opening procedure", level: 1 })).toBeVisible();
  const actions = await header(page).locator("[data-header-action]").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-header-action")));
  expect(actions).toEqual([`${pageKey}.edit`]);
  await expectNoCardEdit(page, cards);
  const history = block(page, "edit-history").getByRole("listitem");
  await expect(history).toHaveCount((await versionRows(sop.id)).length);
  const versionsBefore = (await versionRows(sop.id)).length;

  await editRecord(page, pageKey);
  await expectEditing(page, pageKey);
  await expect(page.locator(".eyebrow").first()).toHaveText("SOP · Editing");
  await expect(page.getByRole("button", { name: "Save SOP" })).toHaveCount(0);
  const title = header(page).getByRole("textbox", { name: "SOP title" });
  await expect(title).toHaveValue("Synthetic opening procedure");
  const procedure = block(page, "procedure");
  await expect(procedure.getByRole("textbox", { name: "Category", exact: true })).toHaveValue("Kitchen");
  await expect(procedure.getByRole("toolbar", { name: "SOP content formatting" })).toBeVisible();
  await expect(procedure.getByRole("textbox", { name: "SOP content" })).toContainText("Light the ovens at six.");
  await expectNoCardEdit(page, cards);
  // Files and history stay as they are while editing.
  await expect(block(page, "edit-history").getByRole("textbox")).toHaveCount(0);

  await title.fill("Synthetic opening procedure v2");
  await procedure.getByRole("textbox", { name: "Category", exact: true }).fill("Kitchen open");
  await procedure.getByRole("textbox", { name: "SOP content" }).fill("Light the ovens at half past five.");
  await saveRecord(page, pageKey);
  await expect(page.getByRole("heading", { name: "Synthetic opening procedure v2", level: 1 })).toBeVisible();
  await expect(procedure).toContainText("Light the ovens at half past five.");
  await expect(history).toHaveCount(versionsBefore + 1);
  const row = await sopRow(sop.id);
  expect(row).toMatchObject({ title: "Synthetic opening procedure v2", category: "Kitchen open", version: sop.version + 1 });
  expect(await versionRows(sop.id)).toHaveLength(versionsBefore + 1);
});

test("Save changes names the first field that stops it and keeps every typed value", async ({ page }) => {
  const sop = await seedSop();
  await page.goto(`/#/sops/${sop.id}`);
  await editRecord(page, pageKey);
  const procedure = block(page, "procedure");
  await procedure.getByRole("textbox", { name: "SOP content" }).fill("Kept as typed");
  const category = procedure.getByRole("textbox", { name: "Category", exact: true });
  await category.fill("");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Procedure › Category: enter a category." })).toBeVisible();
  await expect(category).toHaveAttribute("aria-invalid", "true");
  await expectEditing(page, pageKey);
  await expect(procedure.getByRole("textbox", { name: "SOP content" })).toContainText("Kept as typed");
  expect((await sopRow(sop.id)).version).toBe(sop.version);
});

databaseTest("a role without SOP write sees no Edit", async ({ page }) => {
  const sop = await seedSop();
  await mockBrowserAuth(page, { userId: partTime.id });
  await page.goto(`/#/sops/${sop.id}`);
  await expect(page.getByRole("heading", { name: "Synthetic opening procedure", level: 1 })).toBeVisible();
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expectNoCardEdit(page, cards);
});

test("with unsaved changes, leaving the page or Cancel asks first", async ({ page }) => {
  const sop = await seedSop();
  await page.goto(`/#/sops/${sop.id}`);
  await editRecord(page, pageKey);
  const category = block(page, "procedure").getByRole("textbox", { name: "Category", exact: true });
  await category.fill("Not saved");
  await sidebarLink(page).click();
  await answerDialog(page, "Keep editing");
  await expect(page).toHaveURL(new RegExp(`#/sops/${sop.id}$`));
  await expect(category).toHaveValue("Not saved");
  await cancelRecord(page, pageKey);
  await answerDialog(page, "Discard");
  await expect(header(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await editRecord(page, pageKey);
  await header(page).getByRole("textbox", { name: "SOP title" }).fill("Not saved either");
  await sidebarLink(page).click();
  await answerDialog(page, "Discard");
  await expect(page).not.toHaveURL(/#\/sops\//);
  expect(await sopRow(sop.id)).toMatchObject({ title: "Synthetic opening procedure", category: "Kitchen", version: sop.version });
});

test("New SOP opens in Edit: Cancel goes back to the library and Save changes creates it", async ({ page }) => {
  await page.goto("/#/sops/new");
  await expectEditing(page, pageKey);
  await header(page).getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/#\/sops$/);
  await page.goto("/#/sops/new");
  await header(page).getByRole("textbox", { name: "SOP title" }).fill("Synthetic closing procedure");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Procedure › Category: enter a category." })).toBeVisible();
  await block(page, "procedure").getByRole("textbox", { name: "Category", exact: true }).fill("Kitchen");
  await block(page, "procedure").getByRole("textbox", { name: "SOP content" }).fill("Turn off the ovens.");
  await header(page).getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Synthetic closing procedure", level: 1 })).toBeVisible();
  await expect(page).toHaveURL(/#\/sops\/[0-9a-f-]{36}$/);
  await expect(block(page, "edit-history").getByRole("listitem")).toHaveCount(1);
});

test("the SOP page doesn't crowd at 1280×800, in Edit and with the page editor open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const sop = await seedSop();
  await page.goto(`/#/sops/${sop.id}`);
  await editRecord(page, pageKey);
  await expectNoCrowding(header(page));
  // The procedure's formatting toolbar keeps its own 2px between buttons, as
  // on the event's Notes card; everything else in the card keeps the usual gap.
  const procedure = block(page, "procedure");
  const toolbar = procedure.getByRole("toolbar", { name: "SOP content formatting" });
  await expectNoCrowding(toolbar, 2);
  const toolbarGaps = new Set((await crowdingIn(toolbar)).filter((c) => c.kind === "gap").map((c) => JSON.stringify(c)));
  expect((await crowdingIn(procedure)).filter((c) => !toolbarGaps.has(JSON.stringify(c)))).toEqual([]);
  await cancelRecord(page, pageKey);
  await startEditing(page);
  await expectNoCrowding(header(page));
  for (const id of cards) await expectNoCrowding(block(page, id));
  await cancelEditing(page);
});
