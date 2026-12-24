import { eq } from "drizzle-orm";
import { test, databaseTest, expect, mockBrowserAuth, type Page } from "../auth-fixture";
import { browserDb } from "../database";
import { startEditing, cancelEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";

// Help's How do I… opens a guide page with
// Go to and Try it out; Try it out rings the step's button on the real page;
// Admins pick a step's button with Pick on page.
const leadGuide = "Add a lead and send a proposal";
const guideId = (title: string) => browserDb(async (db) =>
  (await db.select({ id: s.helpGuides.id }).from(s.helpGuides).where(eq(s.helpGuides.title, title)))[0].id);
const card = (page: Page) => page.getByTestId("guide-card");
const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

test("a guide page has Go to Leads with Try it out to its right, which rings New lead", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/help");
  await page.getByRole("link", { name: new RegExp(leadGuide) }).click();
  await expect(page).toHaveURL(/#\/help\/guides\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: leadGuide, level: 1 })).toBeVisible();
  const goTo = page.getByRole("link", { name: "Go to Leads →" });
  const tryIt = page.getByRole("button", { name: "Try It Out" });
  await expect(goTo).toBeVisible();
  await expect(tryIt).toBeVisible();
  const [goBox, tryBox] = [await goTo.boundingBox(), await tryIt.boundingBox()];
  expect(tryBox!.x).toBeGreaterThan(goBox!.x + goBox!.width - 1);
  expect(Math.abs(tryBox!.y - goBox!.y)).toBeLessThan(4);
  await startEditing(page);
  await expectNoCrowding(page.locator(".guide-actions"));
  await expectNoCrowding(page.locator(".guide-steps"));
  await cancelEditing(page);

  await tryIt.click();
  await expect(page).toHaveURL(/#\/leads$/);
  await expect(card(page)).toContainText("Step 1 of 1");
  await expect(card(page)).toContainText("Open Leads");
  const ring = page.locator(".guide-ring");
  await expect(ring).toBeVisible();
  const button = page.locator('[data-guide="leads.new-lead"]');
  await expect(button).toHaveText(/New Lead/);
  const [ringBox, buttonBox] = [await ring.boundingBox(), await button.boundingBox()];
  expect(ringBox!.x).toBeLessThanOrEqual(buttonBox!.x);
  expect(ringBox!.x + ringBox!.width).toBeGreaterThanOrEqual(buttonBox!.x + buttonBox!.width);
  await expect(card(page)).not.toContainText("isn't on your screen");
  await page.keyboard.press("Escape");
  await expect(card(page)).toHaveCount(0);
});

test("a step whose button is missing shows the centered card and Next continues across pages", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await browserDb(async (db) => (await db.insert(s.helpGuides).values({
    title: "Plan a tasting", area: "Events", path: "/events/overview", published: true, sortOrder: 9,
    steps: [
      { title: "Find the tasting button", content: doc("It moved."), screenshotId: null, target: { key: "events.no-such-button", path: "/events/overview" } },
      { title: "Start a lead", content: doc("Then add the lead."), screenshotId: null, target: { key: "leads.new-lead", path: "/leads" } },
    ],
  }).returning({ id: s.helpGuides.id }))[0].id);
  await page.goto(`/#/help/guides/${id}`);
  await page.getByRole("button", { name: "Try It Out" }).click();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  await expect(card(page)).toContainText("Step 1 of 2");
  await expect(card(page)).toContainText("This button isn't on your screen.");
  await expect(card(page)).toHaveClass(/guide-card--center/);
  await expect(page.locator(".guide-ring")).toHaveCount(0);
  await card(page).getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/#\/leads$/);
  await expect(card(page)).toContainText("Step 2 of 2");
  await expect(page.locator(".guide-ring")).toBeVisible();
  await card(page).getByRole("button", { name: "Done" }).click();
  await expect(card(page)).toHaveCount(0);
  // Show me starts at its own step.
  await page.goto(`/#/help/guides/${id}`);
  await page.getByRole("button", { name: "Show Me Step 2" }).click();
  await expect(page).toHaveURL(/#\/leads$/);
  await expect(card(page)).toContainText("Step 2 of 2");
});

databaseTest("a non-Admin sees the guides they may read and no Manage guides", async ({ page }) => {
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "kitchen_staff")!.id });
  await page.goto("/#/help");
  await expect(page.getByRole("link", { name: /Set my availability/ })).toBeVisible();
  // Kitchen Staff can't open Leads, so that guide isn't listed.
  await expect(page.getByRole("link", { name: new RegExp(leadGuide) })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Manage Guides" })).toHaveCount(0);
  await page.goto("/#/help/guides");
  await expect(page.getByText("Only Admins manage guides.")).toBeVisible();
});

test("Pick on page saves the clicked button as the step's target", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/help");
  await page.getByRole("link", { name: "Manage Guides" }).click();
  await expect(page).toHaveURL(/#\/help\/guides$/);
  await expect(page.getByRole("list", { name: "Guides" }).getByRole("listitem")).toHaveCount(5);
  await page.getByRole("link", { name: leadGuide }).click();
  await expect(page.getByRole("heading", { name: "Edit Guide", level: 1 })).toBeVisible();
  const step = page.getByRole("listitem", { name: "Step 1" });
  await expect(step).toContainText("Points at: New Lead");
  await step.getByRole("button", { name: "Clear Step 1 Target" }).click();
  await expect(step).toContainText("Points at nothing yet");
  await page.getByLabel("Title (the Question)").fill("Add a lead, then a proposal");
  await step.getByRole("button", { name: "Pick on Page" }).click();

  await expect(page).toHaveURL(/#\/leads$/);
  await expect(page.getByText("Click a highlighted button to point this step at it.")).toBeVisible();
  const newLead = page.locator('[data-guide="leads.new-lead"]');
  await newLead.hover();
  await expect(page.locator(".guide-ring-label")).toHaveText("New Lead");
  await newLead.click();
  // The click picks; it doesn't open the New lead form.
  await expect(page).toHaveURL(/#\/help\/guides\/[0-9a-f-]+\/edit$/);
  await expect(page.getByRole("dialog", { name: "New Lead" })).toHaveCount(0);
  await expect(page.getByLabel("Title (the Question)")).toHaveValue("Add a lead, then a proposal");
  await expect(page.getByRole("listitem", { name: "Step 1" })).toContainText("Points at: New Lead");
  await expectNoCrowding(page.locator(".guide-points-at").first());
  await page.getByRole("button", { name: "Save Guide" }).click();
  await expect(page.getByRole("heading", { name: "Add a lead, then a proposal", level: 1 })).toBeVisible();
  const id = await guideId("Add a lead, then a proposal");
  const [row] = await browserDb((db) => db.select().from(s.helpGuides).where(eq(s.helpGuides.id, id)));
  expect(row.steps[0].target).toEqual({ key: "leads.new-lead", path: "/leads" });
  expect(row.version).toBe(2);
});

test("the walkthrough card sits at the bottom of a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/#/help/guides/${await guideId(leadGuide)}`);
  await page.getByRole("button", { name: "Try It Out" }).click();
  await expect(card(page)).toHaveClass(/guide-card--phone/);
  const box = await card(page).boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(760);
});
