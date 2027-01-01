import { openCard } from "../cards";
import { choose } from "../dropdown";
import { eq } from "drizzle-orm";
import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { seedUsers } from "../../../worker/db/seed";
import { fallGala, juniper, consumable, defaultSections } from "../fixtures";
import { eventCard } from "../event-page";
import { browserDb, seedInventory, seedRecords } from "../database";
import { createJobRegistry } from "../../../worker/jobs/cron";
import { runDueJobs } from "../../../worker/jobs/queue";
import * as s from "../../../worker/db/schema";

// There is no Planning. Moving a Pending event to Confirmed queues the steps
// that Start planning ran: the BEO draft, the pull list, the kitchen menu and the calendar.
test("moving the event to Confirmed runs the preparation steps and creates a BEO", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), status: "pending" }] });
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByText(/planning/i)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start planning" })).toHaveCount(0);
  const status = page.locator(".record-heading").getByRole("combobox", { name: "Event Status" });
  await status.click();
  await page.getByRole("listbox").last().getByRole("option", { name: "Confirmed", exact: true }).click();
  // Its lead moves to Closed, which asks about the missing payment first.
  await page.getByRole("alertdialog").getByRole("button", { name: "Already Sent" }).click();
  await expect(status).toHaveAttribute("data-value", "preparation");
  await browserDb(async (db) => {
    const registry = createJobRegistry();
    await runDueJobs(db, registry, { maxAttempts: 1 });
    await runDueJobs(db, registry, { maxAttempts: 1 });
  });
  expect(await browserDb(async (db) => db.select().from(s.beos).where(eq(s.beos.eventId, fallGala().id)))).toHaveLength(1);
  const steps = await browserDb(async (db) => db.select().from(s.eventPlanningSteps).where(eq(s.eventPlanningSteps.eventId, fallGala().id)));
  expect(steps.length).toBeGreaterThan(0);
});

test("pull lines can be checked off and given a storage location on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    const [list] = await db.insert(s.pullLists).values({ eventId: fallGala().id }).returning();
    await db.insert(s.pullListLines).values([
      { pullListId: list.id, list: "rental", name: "Lantern", quantity: 2 },
      { pullListId: list.id, list: "rental", name: "Vase", quantity: null },
    ]);
  });
  await page.goto(`/#/events/${fallGala().id}`);
  await openCard(page, "pull-list");
  await expect(eventCard(page, "pull-list").getByText("Readiness check: Missing schedule — set the pull date, time and pullers.")).toBeVisible();
  // The line's storage location and status are in its ⋯ menu.
  await page.getByRole("button", { name: "More for Lantern" }).click();
  await choose(page.getByRole("combobox", { name: "Storage Location of Lantern" }), defaultSections[0].id);
  await expect(page.getByRole("combobox", { name: "Storage Location of Lantern" })).toHaveAttribute("data-value", defaultSections[0].id);
  await choose(page.getByRole("combobox", { name: "Status of Lantern" }), "pulled");
  await expect(page.getByRole("combobox", { name: "Status of Lantern" })).toHaveAttribute("data-value", "pulled");
  await expect(page.getByRole("button", { name: "Cross Off Lantern" })).toHaveAttribute("aria-pressed", "true");
  // The event's Tasks card, which warns about TBD pull quantities, is on Operations.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await expect(page.getByText("Production list: pull quantity TBD for Vase.")).toBeVisible();
});

// The full kitchen view (method, prep tasks, kitchen sheet) is the
// kitchen's; everyone else sees the Menu card.
databaseTest("kitchen dishes open their method and scaled ingredients and prep can be assigned", async ({ page }) => {
  const lead = seedUsers.find((user) => user.role === "kitchen_lead")!;
  await mockBrowserAuth(page, { userId: lead.id });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const chicken = consumable("Chicken breast");
  await seedInventory({ items: [chicken] });
  await browserDb(async (db) => {
    const [recipe] = await db.insert(s.recipes).values({ name: "Tuscan Chicken", category: "Mains", yieldServings: 10,
      steps: ["Roast the chicken."] }).returning();
    await db.insert(s.recipeLines).values({ recipeId: recipe.id, itemId: chicken.id, quantity: 1, unit: "each" });
    const [menu] = await db.insert(s.kitchenMenus).values({ eventId: fallGala().id }).returning();
    await db.insert(s.kitchenMenuLines).values({ menuId: menu.id, recipeId: recipe.id, course: "Mains", plannedQuantity: 120 });
    // Kitchen roles see the events they are staffed on.
    const [shift] = await db.insert(s.eventShifts).values({ eventId: fallGala().id, kind: "event_day",
      startsAt: new Date("2026-11-14T20:00:00Z"), endsAt: new Date("2026-11-15T04:00:00Z") }).returning();
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Chef", department: "kitchen", assigneeId: lead.id });
  });
  await page.goto(`/#/events/${fallGala().id}`);
  const block = eventCard(page, "kitchen-menu");
  // The kitchen's own view: Service style, the courses and the prep tasks.
  await expect(block).toContainText("Kitchen Tasks");
  await page.getByRole("textbox", { name: "Kitchen Task Title" }).fill("Prep chicken");
  await page.getByRole("button", { name: "Assign Prep" }).click();
  await expect(page.locator(".kitchen-tasks li").filter({ hasText: "Prep chicken" })).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => document.body.classList.add("printing-kitchen-sheet"));
  await expect(page.getByRole("article", { name: "Kitchen Sheet" })).toHaveCSS("display", "block");
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => document.body.classList.remove("printing-kitchen-sheet"));
  await page.getByRole("link", { name: "Method and ingredients for 120 servings" }).click();
  await expect(page.getByText("Roast the chicken.")).toBeVisible();
  // The page opens at Ingredients, worked out for the event's servings.
  const ingredients = page.locator('[data-block-id="ingredients"]');
  await expect(ingredients.getByRole("spinbutton", { name: "Servings", exact: true })).toHaveValue("120");
  await expect(ingredients.getByRole("row").filter({ hasText: "Chicken breast" })).toContainText("12 each");
  await expect(ingredients.getByRole("button", { name: "Back to 10", exact: true })).toBeInViewport();
});
