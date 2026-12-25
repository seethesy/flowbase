import { databaseTest, test, expect, mockBrowserAuth } from "../auth-fixture";
import { eq } from "drizzle-orm";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { choose } from "../dropdown";
import { businessTimeToUtc } from "../../../shared/time";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";

// Events › Overview: the calendar, the events
// table below it, layers, filters and role default views,
// the 4:3 month grid, legend and week cards, and events
// opening their page. The browser runs in Los Angeles to show the
// calendar draws New York times.
test.use({ timezoneId: "America/Los_Angeles" });

// An event on 9/17 from 5 to 10 PM.
const gala = () => ({
  ...fallGala(),
  date: "2026-09-17",
  startTime: "17:00",
  endTime: "22:00",
});

// The Events screen's Overview tab.
test("draws events as chips at their New York times, month by month, and never a lead or a Canceled event", async ({ page }) => {
  const pitching = { ...gala(), id: "e0000000-0000-4000-8000-0000000000f1", title: "Early pitch", status: "pitching" as const };
  const canceled = { ...gala(), id: "e0000000-0000-4000-8000-0000000000f2", title: "Canceled dinner", status: "canceled" as const };
  await seedRecords({ clients: [juniper()], events: [gala(), pitching, canceled] });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.getByRole("heading", { name: "Events Calendar", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "September 2026" })).toBeVisible();
  const day = page.locator('.calendar-day[data-date="2026-09-17"]');
  await expect(day.locator(".calendar-event.calendar-status-preparation")).toContainText("Fall gala");
  await expect(day).toContainText(/5:00/);
  // A lead with no event never shows. A Canceled event never shows on the
  // calendar, and the table below lists it only when the filter asks.
  await expect(page.getByText("Early pitch")).toHaveCount(0);
  await expect(page.getByText("Canceled dinner")).toHaveCount(0);
  // The Status filter offers the event statuses, Canceled last, none ticked.
  const status = page.getByRole("combobox", { name: "Status", exact: true });
  await status.click();
  const options = page.getByRole("listbox").last().getByRole("option");
  await expect(options).toHaveText(["Pending", "Confirmed", "Finished", "Canceled"]);
  await expect(options.and(page.locator('[aria-selected="true"]'))).toHaveCount(0);
  await page.keyboard.press("Escape");
  await choose(status, ["Canceled"]);
  await expect(page.locator(".calendar-events-table").getByRole("row", { name: /Canceled dinner/ })).toContainText("Canceled");
  await expect(page.locator(".calendar-panel").getByText("Canceled dinner")).toHaveCount(0);
  await choose(status, []);

  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "October 2026" })).toBeVisible();
  await expect(page.getByText("Fall gala")).toHaveCount(0);
  await page.getByRole("button", { name: "Previous month" }).click();
  await expect(page.getByRole("heading", { name: "September 2026" })).toBeVisible();
  await expect(day).toContainText("Fall gala");
});

test("the sidebar opens the calendar", async ({ page, isMobile }) => {
  await page.goto("/");
  if (isMobile) await page.getByRole("button", { name: "Open Navigation" }).click();
  // Events opens its first tab, Overview.
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Events", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Events Calendar", level: 1 })).toBeVisible();
  await expect(page.locator(".calendar-view-dayGridMonth")).toBeVisible();
  await expect(page).toHaveURL(/#\/events\/overview$/);
  const tabs = page.getByRole("navigation", { name: "Events Pages" });
  await expect(tabs.getByRole("link")).toHaveText(["Overview", "Production", "BEOs"]);
});

// Month, Week, Day and Schedule; no List, no
// Day-of tab. The old Calendar and Day-of addresses are gone.
test("offers Month, Week, Day and Schedule, and no Day-of tab", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const views = page.getByRole("group", { name: "View" });
  await expect(views.getByRole("button")).toHaveText(["Month", "Week", "Day", "Schedule"]);

  await views.getByRole("button", { name: "Week" }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(page.locator(".calendar-view-timeGridWeek")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sep 13, 2026 – Sep 19, 2026" })).toBeVisible();
  await expect(page.locator(".calendar-view-timeGridWeek .calendar-event")).toContainText("Fall gala");
  await page.getByRole("button", { name: "Next Week", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sep 20, 2026 – Sep 26, 2026" })).toBeVisible();
  await expect(page.locator(".calendar-view-timeGridWeek .calendar-event")).toHaveCount(0);

  await views.getByRole("button", { name: "Day" }).click();
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.getByRole("heading", { name: "Wed, Sep 23, 2026" })).toBeVisible();

  await expect(page.getByRole("navigation", { name: "Events Pages" })).not.toContainText("Day-of");
});

// Confirmed events are filled chips; pending ones are a dot and text.
test("draws confirmed events filled and pending events as a dot with no fill", async ({ page }) => {
  const pending = { ...gala(), id: "e0000000-0000-4000-8000-0000000002f4", title: "Pending lunch", status: "pending" as const };
  await seedRecords({ clients: [juniper()], events: [gala(), pending] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const confirmed = page.locator(".calendar-event", { hasText: "Fall gala" });
  const waiting = page.locator(".calendar-event", { hasText: "Pending lunch" });
  await expect(confirmed).toHaveClass(/calendar-confirmed/);
  await expect(confirmed.locator(".calendar-dot")).toHaveCount(0);
  await expect(waiting).toHaveClass(/calendar-pending/);
  await expect(waiting.locator(".calendar-dot")).toBeVisible();
  await expect(waiting).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(confirmed).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

const salesperson = seedUsers.find((u) => u.role === "salesperson")!;
const staffer = seedUsers.find((u) => u.role === "staff")!;

// The gala with Sam's counterpart as salesperson, a setup shift the day before
// with one of two slots filled, a production task and a kitchen menu whose food
// leaves the kitchen at 4:30 PM.
async function seedSchedules() {
  await seedRecords({
    clients: [juniper()],
    events: [{ ...gala(), assignedSalespersonId: salesperson.id }],
  });
  await browserDb(async (db) => {
    const [shift] = await db
      .insert(s.eventShifts)
      .values({
        eventId: fallGala().id,
        kind: "setup",
        startsAt: businessTimeToUtc("2026-09-16", "14:00"),
        endsAt: businessTimeToUtc("2026-09-16", "18:00"),
      })
      .returning();
    await db.insert(s.eventStaffSlots).values([
      { shiftId: shift.id, position: "Server", department: "service", assigneeId: staffer.id },
      { shiftId: shift.id, position: "Server", department: "service", sortOrder: 1 },
    ]);
    await db.insert(s.tasks).values({
      title: "Prep crudités",
      type: "production",
      dueAt: businessTimeToUtc("2026-09-17", "09:00"),
      eventId: fallGala().id,
    });
    await db.insert(s.kitchenMenus).values({
      eventId: fallGala().id,
      leavesKitchenAt: businessTimeToUtc("2026-09-17", "16:30"),
    });
  });
}

// An event opens its page; no panel slides in.
test("clicking a calendar event opens its page, and Ctrl-click a new tab", async ({ page, isMobile }) => {
  test.skip(isMobile, "On a phone a tap selects the day instead (calendar-phone.spec.ts).");
  await seedSchedules();
  await page.goto("/#/events/overview?date=2026-09-17");
  const chip = page.locator('.calendar-day[data-date="2026-09-17"] .calendar-event');
  // A real link, so a middle-click opens it in a new tab.
  await expect(chip).toHaveAttribute("href", `#/events/${fallGala().id}`);
  const opened = page.context().waitForEvent("page");
  await chip.click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  await expect(tab).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await tab.close();
  await expect(page).toHaveURL(/#\/events\/overview/);
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

// The table lists exactly the events in the range the calendar
// shows and follows navigation, the view and the filters.
test("the events table lists the events in view and follows navigation and filters", async ({ page }) => {
  await seedSchedules();
  const nextWeek = { ...gala(), id: "e0000000-0000-4000-8000-0000000002f5", title: "Harvest brunch", date: "2026-09-24" };
  const october = { ...gala(), id: "e0000000-0000-4000-8000-0000000002f6", title: "October social", date: "2026-10-02" };
  const later = { ...gala(), id: "e0000000-0000-4000-8000-0000000002f7", title: "Late October social", date: "2026-10-12" };
  await seedRecords({ events: [nextWeek, october, later] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const table = page.locator(".calendar-events-table");
  const row = table.getByRole("row", { name: /Fall gala/ });
  // The date with the time beneath it.
  await expect(row.locator(".date-time-cell__date")).toHaveText("Sep 17, 2026");
  await expect(row.locator(".date-time-cell__time")).toHaveText("5:00 PM");
  await expect(row).toContainText(salesperson.name);
  // Month: the weeks the grid shows, Aug 30 to Oct 3, so Oct 2
  // is listed and Oct 12 is not.
  await expect(table.getByRole("row", { name: /Harvest brunch/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /^(?!.*Late).*October social/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Late October social/ })).toHaveCount(0);

  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Week" }).click();
  await expect(row).toBeVisible();
  await expect(table.getByRole("row", { name: /Harvest brunch/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Next Week", exact: true }).click();
  await expect(table.getByRole("row", { name: /Harvest brunch/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Previous Week", exact: true }).click();

  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(table.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending", "Confirmed"]);
  await expect(row).toBeVisible();
  await choose(page.getByRole("combobox", { name: "Owner", exact: true }), [salesperson.id]);
  await expect(row).toBeVisible();
  // Kept on reload.
  await page.reload();
  await expect(row).toBeVisible();
  // A row opens the event's page; its name is a real link.
  await expect(row.getByRole("link", { name: /Fall gala/ })).toHaveAttribute("href", `#/events/${fallGala().id}`);
  await row.getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a Canceled event in the table opens its page too", async ({ page }) => {
  const canceledOne = { ...gala(), id: "e0000000-0000-4000-8000-0000000005f2", title: "Canceled supper", status: "canceled" as const };
  await seedRecords({ clients: [juniper()], events: [canceledOne] });
  await page.goto("/#/events/overview?date=2026-09-17&status=lost");
  await page.locator(".calendar-events-table").getByRole("row", { name: /Canceled supper/ }).getByRole("cell").nth(3).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${canceledOne.id}$`));
});

test("toggles calendar layers through the layers dropdown without reloading the page", async ({ page }) => {
  await seedSchedules();
  // Layers named in the address: none on.
  await page.goto("/#/events/overview?date=2026-09-17&layers=none");
  const setupDay = page.locator('.calendar-day[data-date="2026-09-16"]');
  const eventDay = page.locator('.calendar-day[data-date="2026-09-17"]');
  await expect(eventDay).toContainText("Fall gala");
  // The layers are one dropdown, not a row of check toggles.
  const layers = page.getByRole("combobox", { name: "Layers" });
  await expect(layers).toHaveText("Show: 0 Layers");
  await expect(page.locator(".calendar-layer-toggle")).toHaveCount(0);
  // Production tasks, Staff shifts, Kitchen, Tasks, Truck assignments and
  // Expected deliveries; no Tentative holds.
  await layers.click();
  const list = page.getByRole("listbox");
  await expect(list).toHaveAttribute("aria-multiselectable", "true");
  const all = ["Production Tasks", "Staff Shifts", "Kitchen", "Tasks", "Truck Assignments", "Expected Deliveries"];
  await expect(list.getByRole("option")).toHaveText(all);
  for (const layer of all) {
    const option = list.getByRole("option", { name: layer, exact: true });
    await expect(option).toHaveAttribute("aria-selected", "false");
    await expect(option.locator(".fb-select-option__box")).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".calendar-layer")).toHaveCount(0);
  // Marks this page load: a reload would clear it.
  await page.evaluate(() => {
    (window as unknown as { calendarLoad: string }).calendarLoad = "first";
  });

  // The setup shift is on the day before, at its New York times.
  await choose(layers, ["Staff Shifts"]);
  const shift = setupDay.locator(".calendar-shift");
  await expect(shift).toContainText("Setup Day: Fall gala · 1/2 staffed");
  await expect(shift).toContainText(/2:00/);
  await expect(eventDay.locator(".calendar-shift")).toHaveCount(0);

  // Several layers can be on at once, and they show at once.
  // The kitchen menu on its event's day at the food-ready time.
  await choose(layers, ["Staff Shifts", "Production Tasks", "Kitchen"]);
  await expect(eventDay.locator(".calendar-production")).toContainText("Production: Prep crudités");
  const kitchen = eventDay.locator(".calendar-kitchen");
  await expect(kitchen).toContainText("Kitchen: Fall gala · 0 items");
  await expect(kitchen).toContainText(/4:30/);
  await expect(layers).toHaveText("Show: 3 Layers");
  await expect(page).toHaveURL(/layers=production%2Cshifts%2Ckitchen/);
  await kitchen.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}\\?tab=kitchen-menu$`));
  await page.goBack();

  // Turning a layer off hides only its entries.
  await choose(layers, ["Production Tasks", "Kitchen"]);
  await expect(page.locator(".calendar-shift")).toHaveCount(0);
  await expect(page.locator(".calendar-production")).toHaveCount(1);
  await expect(page.locator(".calendar-kitchen")).toHaveCount(1);
  await expect(layers).toHaveText("Show: 2 Layers");
  await choose(layers, []);
  await expect(page.locator(".calendar-layer")).toHaveCount(0);
  await expect(eventDay).toContainText("Fall gala");
  expect(
    await page.evaluate(() => (window as unknown as { calendarLoad?: string }).calendarLoad),
  ).toBe("first");

  // The address keeps the layers that are on.
  await choose(layers, ["Staff Shifts"]);
  await expect(page).toHaveURL(/layers=shifts/);
  await page.reload();
  await expect(layers).toHaveText("Show: 1 Layer");
  await expect(setupDay.locator(".calendar-shift")).toBeVisible();
});

// Trucks' busy windows and orders on their way are layers too.
test("shows truck busy windows and expected deliveries on their own layers, without reloading the page", async ({ page, isMobile }) => {
  await seedSchedules();
  await browserDb(async (db) => {
    const [truck] = await db.select().from(s.trucks).where(eq(s.trucks.name, "Truck A"));
    await db.insert(s.truckAssignments).values({
      truckId: truck.id,
      eventId: fallGala().id,
      departsAt: businessTimeToUtc("2026-09-17", "13:00"),
      returnsAt: businessTimeToUtc("2026-09-17", "23:30"),
    });
    const [list] = await db.insert(s.orderLists).values({ fromDate: "2026-09-01", toDate: "2026-09-30", status: "ordered" }).returning();
    await db.insert(s.vendorOrders).values({
      orderListId: list.id,
      vendorName: "Harbor Produce",
      portalOrderNumber: "HP-1042",
      orderedOn: "2026-09-01",
      expectedDelivery: "2026-09-15",
    });
  });
  await page.goto("/#/events/overview?date=2026-09-17&layers=none");
  const layers = page.getByRole("combobox", { name: "Layers" });
  await expect(page.locator('.calendar-day[data-date="2026-09-17"]')).toContainText("Fall gala");
  await page.evaluate(() => {
    (window as unknown as { calendarLoad: string }).calendarLoad = "first";
  });
  // The truck from departure (1 PM, New York) on its event's day.
  await choose(layers, ["Truck Assignments"]);
  const truck = page.locator('.calendar-day[data-date="2026-09-17"] .calendar-truck');
  await expect(truck).toContainText("Truck A: Fall gala");
  await expect(truck).toContainText(/1:00/);
  await expect(page.locator(".calendar-delivery")).toHaveCount(0);
  // The order all day on its expected delivery date.
  await choose(layers, ["Truck Assignments", "Expected Deliveries"]);
  const delivery = page.locator('.calendar-day[data-date="2026-09-15"] .calendar-delivery');
  await expect(delivery).toContainText("Delivery: Harbor Produce · HP-1042");
  await expect(layers).toHaveText("Show: 2 Layers");
  await expect(page).toHaveURL(/layers=trucks%2Cdeliveries/);
  await choose(layers, ["Expected Deliveries"]);
  await expect(page.locator(".calendar-truck")).toHaveCount(0);
  await expect(delivery).toBeVisible();
  await choose(layers, []);
  await expect(page.locator(".calendar-layer")).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { calendarLoad?: string }).calendarLoad),
  ).toBe("first");
  // On a phone a tap selects the day instead.
  if (isMobile) return;
  await choose(layers, ["Truck Assignments"]);
  await truck.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/operations$`));
});

// A salesperson can't see the order lists, so the deliveries layer isn't offered.
databaseTest("offers Expected deliveries only to those who may see the order lists", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  const seller = seedUsers.find((user) => user.role === "salesperson")!;
  await mockBrowserAuth(page, { userId: seller.id });
  await page.goto("/#/events/overview?date=2026-09-17&layers=none");
  await page.getByRole("combobox", { name: "Layers" }).click();
  const options = page.getByRole("listbox").getByRole("option");
  await expect(options.filter({ hasText: "Truck Assignments" })).toHaveCount(1);
  await expect(options.filter({ hasText: "Expected Deliveries" })).toHaveCount(0);
});

// The viewer's tasks are a layer; turning it off hides them all.
test("shows the viewer's tasks on the Tasks layer, on by default, and hides them all when it's off", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await browserDb(async (db) => {
    const [task] = await db.insert(s.tasks).values({
      title: "Polish the chafing dishes",
      dueAt: businessTimeToUtc("2026-09-16", "10:00"),
      createdBy: seedUsers[0].id,
    }).returning();
    await db.insert(s.taskAssignees).values({ taskId: task.id, userId: seedUsers[0].id });
  });
  await page.goto("/#/events/overview?date=2026-09-17");
  const layers = page.getByRole("combobox", { name: "Layers" });
  // The built-in default view: Tasks on, nothing written into the address.
  await expect(layers).toHaveText("Show: 1 Layer");
  await expect(page.locator(".calendar-task")).toContainText("Task: Polish the chafing dishes");
  await expect(page).toHaveURL(/date=2026-09-17$/);
  await choose(layers, []);
  await expect(page.locator(".calendar-task")).toHaveCount(0);
  await expect(page).toHaveURL(/layers=none/);
});

// A link with ?layers= opens with those layers checked.
test("opens with the layers in the address checked in the layers dropdown", async ({ page }) => {
  await seedSchedules();
  await page.goto("/#/events/overview?date=2026-09-17&layers=kitchen");
  const layers = page.getByRole("combobox", { name: "Layers" });
  await expect(layers).toHaveText("Show: 1 Layer");
  await expect(page.locator(".calendar-kitchen")).toContainText("Kitchen: Fall gala");
  await layers.click();
  const list = page.getByRole("listbox");
  await expect(list.getByRole("option", { name: "Kitchen" })).toHaveAttribute("aria-selected", "true");
  await expect(list.getByRole("option", { name: "Production Tasks" })).toHaveAttribute("aria-selected", "false");
  await expect(list.getByRole("option", { name: "Staff Shifts" })).toHaveAttribute("aria-selected", "false");
});

// Every filter is a multi-select; OR within, AND across; the address
// reproduces the view; role defaults and saved personal views.
test("filters by several statuses and narrows to mine, and a link reproduces the view", async ({ page }) => {
  const at = (n: number, title: string, status: "pending" | "preparation", owner: string | null) =>
    ({ ...gala(), id: `e0000000-0000-4000-8000-0000000006f${n}`, title, status, assignedSalespersonId: owner });
  await seedRecords({
    clients: [juniper()],
    events: [
      at(1, "Negotiating dinner", "pending", seedUsers[0].id),
      at(2, "Closing lunch", "pending", salesperson.id),
      at(3, "Confirmed gala", "preparation", seedUsers[0].id),
    ],
  });
  await page.goto("/#/events/overview?date=2026-09-17");
  const chip = (title: string) => page.locator(".calendar-event", { hasText: title });
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(chip("Negotiating dinner")).toBeVisible();
  await expect(chip("Closing lunch")).toBeVisible();
  await expect(chip("Confirmed gala")).toHaveCount(0);
  // Owner = me narrows to the viewer's events.
  await choose(page.getByRole("combobox", { name: "Owner", exact: true }), ["me"]);
  await expect(chip("Negotiating dinner")).toBeVisible();
  await expect(chip("Closing lunch")).toHaveCount(0);
  const table = page.locator(".calendar-events-table");
  await expect(table.getByRole("row", { name: /Negotiating dinner/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Closing lunch/ })).toHaveCount(0);
  await expect(page).toHaveURL(/status=pending/);
  await expect(page).toHaveURL(/owner=me/);
  // The same address in a new page shows the same view.
  const link = page.url();
  const other = await page.context().newPage();
  await other.goto(link);
  await expect(other.locator(".calendar-event", { hasText: "Negotiating dinner" })).toBeVisible();
  await expect(other.locator(".calendar-event", { hasText: "Closing lunch" })).toHaveCount(0);
  await expect(other.locator(".calendar-event", { hasText: "Confirmed gala" })).toHaveCount(0);
  await other.close();
});

databaseTest("opens a Kitchen Staff user with the kitchen default, with no personal saved view", async ({ page }) => {
  await seedSchedules();
  const cook = seedUsers.find((u) => u.role === "kitchen_staff")!;
  // The cook works the gala, so they may open it.
  await browserDb(async (db) => {
    const [shift] = await db.insert(s.eventShifts).values({
      eventId: fallGala().id,
      kind: "event_day",
      startsAt: businessTimeToUtc("2026-09-17", "15:00"),
      endsAt: businessTimeToUtc("2026-09-17", "23:00"),
    }).returning();
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Cook", department: "kitchen", assigneeId: cook.id });
  });
  await mockBrowserAuth(page, { userId: cook.id });
  await page.goto("/#/events/overview?date=2026-09-17");
  const layers = page.getByRole("combobox", { name: "Layers" });
  // The kitchen default: Kitchen and Tasks.
  await expect(layers).toHaveText("Show: 2 Layers");
  await expect(page.locator(".calendar-kitchen")).toContainText("Kitchen: Fall gala");

  // No saved-view controls; changing the layers lasts only in the
  // address, so a fresh visit opens with the role's default again.
  await expect(page.getByRole("button", { name: /default view|Clear my view/ })).toHaveCount(0);
  await expect(page.getByTestId("calendar-views")).toHaveCount(0);
  await choose(layers, ["Staff Shifts"]);
  await expect(page.locator(".calendar-shift")).toHaveCount(2);
  await page.goto("about:blank");
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(layers).toHaveText("Show: 2 Layers");
});

test("the Admin saves a role's default view", async ({ page }) => {
  await seedSchedules();
  await page.goto("/#/events/overview?date=2026-09-17&layers=shifts");
  // Role defaults sit in the Saved views menu.
  await choose(page.getByRole("combobox", { name: "Saved Views" }), "salesperson");
  await expect(page.getByRole("status").filter({ hasText: "Saved as the default view for Salesperson." })).toBeVisible();
  const saved = await browserDb((db) => db.select().from(s.calendarViews).where(eq(s.calendarViews.role, "salesperson")));
  expect(saved.map((row) => row.filter.layers)).toEqual([["shifts"]]);
});

// Signing in as someone else needs databaseTest, which signs in no one by itself.
databaseTest("a salesperson opens with their role's default view", async ({ page }) => {
  await seedSchedules();
  await browserDb((db) =>
    db.insert(s.calendarViews).values({
      role: "salesperson",
      filter: { status: [], type: [], owner: [], layers: ["shifts"] },
    }),
  );
  await mockBrowserAuth(page, { userId: salesperson.id });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.getByRole("combobox", { name: "Layers" })).toHaveText("Show: 1 Layer");
  await expect(page.locator(".calendar-shift")).toBeVisible();
});

// 4:3 month cells (square before), what fits and "+N
// more", seven columns on a phone; Week keeps its taller cells.
const ratio = (box: { width: number; height: number }) => Math.abs(box.width * 3 / 4 - box.height);
test("draws the month grid with 4:3 day cells and \"+N more\" on a busy day; Week keeps its tall cells", async ({ page }) => {
  const busy = Array.from({ length: 12 }, (_, n) => ({
    ...gala(),
    id: `e0000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`,
    title: `Busy event ${n + 1}`,
  }));
  await seedRecords({ clients: [juniper()], events: busy });
  for (const [width, height] of [[1280, 800], [1920, 1000]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/#/events/overview?date=2026-09-17");
    const cells = page.locator(".calendar-day");
    // September 2026 spans five weeks.
    await expect(cells).toHaveCount(35);
    for (const index of [0, 18, 34]) {
      const box = (await cells.nth(index).boundingBox())!;
      expect(ratio(box), `${width}px, cell ${index}`).toBeLessThanOrEqual(1);
    }
    // What fits, then "+N more".
    const day = page.locator('.calendar-day[data-date="2026-09-17"]');
    await expect(day.locator(".calendar-more-link")).toHaveText(/^\+\d+ more$/);
  }
  // Week view keeps its time grid's tall day columns, every event shown.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Week" }).click();
  const column = (await page.locator('.calendar-day-lane[data-date="2026-09-17"]').boundingBox())!;
  expect(column.height).toBeGreaterThan(column.width * 2);
  await expect(page.locator(".calendar-more-link")).toHaveCount(0);
  // A narrow phone keeps seven 4:3 columns of dots; a 390px one shows two
  // names, then "+N" (calendar-phone.spec.ts).
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/#/events/overview?date=2026-09-17");
  const firstWeek = page.getByRole("row").filter({ has: page.locator(".calendar-day") }).first().locator(".calendar-day");
  await expect(firstWeek).toHaveCount(7);
  expect(ratio((await firstWeek.nth(3).boundingBox())!)).toBeLessThanOrEqual(1);
  await expect(page.locator('.calendar-day[data-date="2026-09-17"] .calendar-more-link')).toHaveText(/^\+\d+$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(firstWeek).toHaveCount(7);
  await expect(page.locator('.calendar-day[data-date="2026-09-17"] .calendar-more-link')).toHaveText("+10");
});

// An event in the month grid's trailing days is in the table too.
// The grid ends with the week holding the month's last day.
test("lists an event in the month grid's trailing days in the events table", async ({ page }) => {
  const december = { ...gala(), id: "e0000000-0000-4000-8000-0000000003f1", title: "Birthday pickup", date: "2026-12-05" };
  await seedRecords({ clients: [juniper()], events: [december] });
  await page.goto("/#/events/overview?date=2026-11-15");
  await expect(page.getByRole("heading", { name: "November 2026" })).toBeVisible();
  await expect(page.locator('.calendar-day[data-date="2026-12-05"]')).toContainText("Birthday pickup");
  await expect(page.locator(".calendar-events-table").getByRole("row", { name: /Birthday pickup/ })).toBeVisible();
});

// No extra week of the next month.
test("ends December 2026 with the week of Jan 2, its event in the grid and the table", async ({ page }) => {
  const newYear = { ...gala(), id: "e0000000-0000-4000-8000-0000000004f1", title: "New Year brunch", date: "2027-01-02" };
  const later = { ...gala(), id: "e0000000-0000-4000-8000-0000000004f2", title: "Winter social", date: "2027-01-05" };
  await seedRecords({ clients: [juniper()], events: [newYear, later] });
  await page.goto("/#/events/overview?date=2026-12-02");
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  // Five rows, Nov 29 to Jan 2.
  const days = page.locator(".calendar-day");
  await expect(days).toHaveCount(35);
  await expect(days.first()).toHaveAttribute("data-date", "2026-11-29");
  await expect(days.last()).toHaveAttribute("data-date", "2027-01-02");
  // Jan 2 is in the grid and the table; Jan 5 in neither.
  const table = page.locator(".calendar-events-table");
  await expect(page.locator('.calendar-day[data-date="2027-01-02"]')).toContainText("New Year brunch");
  await expect(table.getByRole("row", { name: /New Year brunch/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Winter social/ })).toHaveCount(0);
  // February 2026 (starts on a Sunday, 28 days) shows four rows.
  await page.goto("/#/events/overview?date=2026-02-10");
  await expect(page.getByRole("heading", { name: "February 2026" })).toBeVisible();
  await expect(days).toHaveCount(28);
});

// Hovering or tabbing to an entry shows its full name.
test("hovering or tabbing to a calendar entry shows its full name and time", async ({ page, isMobile }) => {
  test.skip(isMobile, "On a phone a tap selects the day instead (calendar-phone.spec.ts).");
  const title = "Anniversary dinner for the whole extended family and friends";
  const long = { ...gala(), id: "e0000000-0000-4000-8000-0000000005f1", title };
  await seedRecords({ clients: [juniper()], events: [long] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const chip = page.locator('.calendar-day[data-date="2026-09-17"] .calendar-event');
  const tooltip = page.getByRole("tooltip");
  // Hover shows the full name within about 300 ms.
  await chip.hover();
  await expect(tooltip).toBeVisible({ timeout: 1000 });
  await expect(tooltip).toContainText(title);
  await expect(tooltip).toContainText("5:00 PM – 10:00 PM");
  await expect(chip).toHaveAttribute("aria-describedby", "calendar-entry-tooltip");
  await page.mouse.move(0, 0);
  await expect(tooltip).toHaveCount(0);
  // Focus by keyboard shows the same.
  await chip.focus();
  await expect(tooltip).toContainText(title);
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  // Clicking opens the event's page, and hides the tooltip.
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`#/events/${long.id}$`));
  await expect(tooltip).toHaveCount(0);
});

// This week and Next week are two cards side by side (with their
// ranges), each with its range, count and table; filters apply.
test("This week and Next week are cards side by side with their own counts", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.setFixedTime(new Date("2026-12-02T17:00:00Z"));
  const on = (id: string, title: string, date: string, status: "preparation" | "pending" = "preparation") => ({
    ...gala(),
    id: `e0000000-0000-4000-8000-0000000006${id}`,
    title,
    date,
    status,
  });
  await seedRecords({
    clients: [juniper()],
    events: [
      on("f1", "Today lunch", "2026-12-02"),
      on("f2", "Day seven dinner", "2026-12-09"),
      on("f3", "Day eight dinner", "2026-12-10"),
      on("f4", "Day fourteen party", "2026-12-16"),
      on("f5", "Day fifteen party", "2026-12-17"),
      on("f6", "Pending day three", "2026-12-05", "pending"),
    ],
  });
  await page.goto("/#/events/overview?date=2026-12-02");
  const thisWeek = page.getByTestId("calendar-this-week");
  const nextWeek = page.getByTestId("calendar-next-week");
  await expect(thisWeek.getByRole("heading", { name: "This Week" })).toBeVisible();
  await expect(nextWeek.getByRole("heading", { name: "Next Week" })).toBeVisible();
  // One row, side by side, above the events table.
  const [a, b, table] = await Promise.all([thisWeek.boundingBox(), nextWeek.boundingBox(), page.locator(".calendar-events-table").boundingBox()]);
  expect(Math.abs(a!.y - b!.y)).toBeLessThanOrEqual(1);
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(table!.y).toBeGreaterThan(a!.y + a!.height - 1);
  // Each its range and count: Dec 2-9 and Dec 10-16.
  await expect(thisWeek).toContainText("Dec 2, 2026 – Dec 9, 2026 · 3 events");
  await expect(nextWeek).toContainText("Dec 10, 2026 – Dec 16, 2026 · 2 events");
  await expect(thisWeek.getByRole("columnheader")).toHaveText(["Day", "Time", "Event", "Status", "Guests"]);
  await expect(thisWeek.getByRole("row", { name: /Pending day three/ }).locator(".status-pill")).toHaveText("Pending");
  await expect(nextWeek.getByRole("row", { name: /Day eight dinner/ })).toContainText("120");
  await expect(nextWeek.getByRole("row", { name: /Day fifteen party/ })).toHaveCount(0);
  // The calendar's filters apply.
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(thisWeek).toContainText("1 event");
  await expect(nextWeek).toContainText("0 events");
  // The events table keeps the calendar's range.
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), []);
  await expect(page.locator(".calendar-events-table").getByRole("row", { name: /Day fifteen party/ })).toBeVisible();
  // A row opens the event's page.
  await thisWeek.getByRole("row", { name: /Today lunch/ }).getByRole("cell").first().click();
  await expect(page).toHaveURL(/#\/events\/e0000000-0000-4000-8000-0000000006f1$/);
});

// The 1280×800 editor check: the filters sit inside the Calendar
// organizer above the month toolbar, the toolbar and month grid stay on screen,
// and neither they nor the week cards crowd.
test("the filters sit inside the calendar organizer above the toolbar, uncrowded with the editor open", async ({ page, isMobile }) => {
  test.skip(isMobile, "The editor is a desktop tool.");
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [gala()] });
  await page.goto("/#/events/overview?date=2026-09-17");
  const organizer = page.locator('[data-block-id="calendar"]');
  await expect(organizer.getByTestId("calendar-status")).toBeVisible();
  await expect(organizer.locator(".calendar-toolbar")).toBeVisible();
  const filters = (await page.getByTestId("calendar-status").boundingBox())!;
  const toolbar = (await page.locator(".calendar-toolbar").boundingBox())!;
  expect(filters.y + filters.height).toBeLessThanOrEqual(toolbar.y + 1);
  // Filtering updates the grid.
  const day = page.locator('.calendar-day[data-date="2026-09-17"]');
  await expect(day).toContainText("Fall gala");
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(day).not.toContainText("Fall gala");
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), []);
  // Every layer fits its row of the open Layers list. The editor makes page
  // controls inert, so the list is checked before it opens.
  await page.getByRole("combobox", { name: "Layers" }).click();
  await expect(page.getByRole("listbox").last().getByRole("option", { name: "Expected Deliveries" })).toBeVisible();
  await expectNoCrowding(page.getByRole("listbox").last());
  await page.keyboard.press("Escape");
  await startEditing(page);
  await expectNoCrowding(page.locator(".filter-row").filter({ has: page.getByTestId("calendar-status") }).first());
  await expect(organizer.locator(".calendar-toolbar")).toBeInViewport();
  await expect(organizer.locator(".calendar-view-dayGridMonth")).toBeInViewport();
  await expect(day).toContainText("Fall gala");
  await expectNoCrowding(organizer.locator(".calendar-toolbar"));
  await expectNoCrowding(organizer.locator(".calendar-panel"));
  await expectNoCrowding(page.getByTestId("calendar-this-week"));
  await expectNoCrowding(page.getByTestId("calendar-next-week"));
});

// The calendar names each event by its status, in the status pills'
// colours; a lead with no event never shows, and a Canceled event only in the
// table, when the filter asks.
test("shows events as Pending, Confirmed and Finished, in the status pills' colours", async ({ page }) => {
  const at = (n: number, title: string, status: "inquiry" | "p_sent" | "negotiation" | "pending" | "closing" | "finished" | "canceled") =>
    // A day each: a full day draws only the chips that fit.
    ({ ...gala(), id: `e0000000-0000-4000-8000-0000000004f${n}`, title, status, date: `2026-09-${18 + n}` });
  await seedRecords({
    clients: [juniper()],
    events: [
      gala(), at(1, "Pending dinner", "pending"), at(2, "Closing lunch", "closing"), at(3, "Finished brunch", "finished"), at(4, "Canceled tasting", "canceled"),
      // A lead before Closing has no event.
      at(5, "Inquiry picnic", "inquiry"), at(6, "Proposal sent social", "p_sent"), at(7, "Negotiating supper", "negotiation"),
    ],
  });
  await page.goto("/#/events/overview?date=2026-09-17");
  // The status legend under the month grid.
  const legend = page.getByTestId("calendar-legend");
  await expect(legend.locator(".status-pill")).toHaveText(["Pending", "Confirmed", "Finished"]);
  const grid = (await page.locator(".calendar-panel.calendar-month").boundingBox())!;
  expect((await legend.boundingBox())!.y).toBeGreaterThanOrEqual(grid.y + grid.height - 1);
  const statuses = page.locator(".calendar-events-table");
  await expect(statuses.getByRole("row", { name: /Closing lunch/ }).locator(".status-pill")).toHaveText("Pending");
  await expect(statuses.getByRole("row", { name: /Fall gala/ }).locator(".status-pill")).toHaveText("Confirmed");
  await expect(statuses.getByRole("row", { name: /Finished brunch/ }).locator(".status-pill")).toHaveText("Finished");
  await expect(statuses.getByRole("row", { name: /Canceled tasting/ })).toHaveCount(0);
  // No lead before Closing anywhere in the Events tab.
  for (const title of ["Inquiry picnic", "Proposal sent social", "Negotiating supper"]) {
    await expect(statuses.getByRole("row", { name: new RegExp(title) })).toHaveCount(0);
    await expect(page.locator(".calendar-event", { hasText: title })).toHaveCount(0);
  }
  await expect(statuses.getByRole("row", { name: /Closing lunch/ }).locator(".status-pill")).toHaveCSS("background-color", "rgb(251, 228, 167)");
  await expect(statuses.getByRole("row", { name: /Fall gala/ }).locator(".status-pill")).toHaveCSS("background-color", "rgb(243, 217, 213)");
  await expect(statuses.getByRole("row", { name: /Fall gala/ }).locator(".status-pill")).toHaveCSS("color", "rgb(140, 58, 49)");
  await expect(statuses.getByRole("row", { name: /Finished brunch/ }).locator(".status-pill")).toHaveCSS("background-color", "rgb(226, 232, 227)");
  // A Pending event draws as a dot with no fill.
  for (const title of ["Pending dinner", "Closing lunch"]) {
    const chip = page.locator(".calendar-event", { hasText: title });
    await expect(chip).toHaveClass(/calendar-group-pending/);
    await expect(chip.locator(".calendar-dot")).toHaveCSS("background-color", "rgb(217, 165, 20)");
  }
  // Confirmed and Finished chips are filled in their pill's colour.
  await expect(page.locator(".calendar-event", { hasText: "Fall gala" })).toHaveCSS("background-color", "rgb(243, 217, 213)");
  const done = page.locator(".calendar-event", { hasText: "Finished brunch" });
  await expect(done).toHaveClass(/calendar-group-done/);
  await expect(done).toHaveCSS("background-color", "rgb(226, 232, 227)");
  // Pending filters the calendar and the table to Pending events.
  await choose(page.getByRole("combobox", { name: "Status", exact: true }), ["Pending"]);
  await expect(page).toHaveURL(/status=pending/);
  const table = page.locator(".calendar-events-table");
  await expect(table.getByRole("row", { name: /Pending dinner/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Closing lunch/ })).toBeVisible();
  await expect(table.getByRole("row", { name: /Fall gala/ })).toHaveCount(0);
  await expect(table.getByRole("row", { name: /Finished brunch/ })).toHaveCount(0);
  // Pending never brings in a lead with no event.
  await expect(table.getByRole("row", { name: /Inquiry picnic/ })).toHaveCount(0);
  await expect(table.getByRole("row", { name: /Proposal sent social/ })).toHaveCount(0);
  await expect(page.locator(".calendar-event", { hasText: "Fall gala" })).toHaveCount(0);
  await expect(page.locator(".calendar-event", { hasText: "Closing lunch" })).toBeVisible();
  // Only the status is changed in the table.
  await expect(table.locator("tbody").getByRole("combobox")).toHaveCount(2);
  await expect(table.locator("tbody").getByRole("combobox", { name: /^Status for / })).toHaveCount(2);
  await expect(table.locator(".table-edit-trigger")).toHaveCount(0);
});

// Date & Time, then Event Type. Venue only,
// the address on hover.
test("the upcoming events table shows Event Type and Venue, and its cells aren't edited in place", async ({ page }) => {
  await seedSchedules();
  await page.goto("/#/events/overview?date=2026-09-17");
  const table = page.locator(".calendar-events-table");
  await expect(table.getByRole("row", { name: /Fall gala/ })).toBeVisible();
  const headers = (await table.locator("thead th").allTextContents()).map((text) => text.replace(/[↑↓]/g, "").trim()).filter(Boolean);
  expect(headers.slice(0, 3)).toEqual(["Status", "Date & Time", "Event Type"]);
  expect(headers).toContain("Venue");
  expect(headers).not.toContain("Address");
  // No venue: the address shows, and is the hover text.
  await expect(table.locator(".calendar-venue").first()).toHaveAttribute("title", "100 Garden Way, Arlington, VA");
  // Guests isn't cut.
  const guests = table.locator("thead th").filter({ hasText: "Guests" });
  expect(await guests.evaluate((th) => th.scrollWidth <= th.clientWidth)).toBe(true);
  await expect(table.locator(".table-edit-trigger")).toHaveCount(0);
  await expect(table.getByRole("checkbox")).toHaveCount(0);
});

// Week and Day open at the earliest event in range (8 AM when
// empty); a cut chip shows its full title on hover.
test("Week opens at the 6 PM event and Day at 8 AM when empty", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const title = "Holiday party for the whole downtown office team and their guests";
  await seedRecords({ clients: [juniper()], events: [{ ...gala(), title, startTime: "18:00", endTime: "22:00" }] });
  await page.goto("/#/events/overview?date=2026-09-17&view=week");
  const chip = page.locator(".calendar-view-timeGridWeek .calendar-event").first();
  await expect(chip).toBeVisible();
  // Shown without scrolling the page or the grid.
  await expect(chip).toBeInViewport();
  // Hovering the cut chip shows its full title.
  await chip.hover();
  await expect(page.getByRole("tooltip")).toContainText(title);
  // An empty day opens at 8 AM.
  await page.goto("/#/events/overview?date=2026-09-20&view=day");
  await expect(page.locator('.calendar-slot-label[data-time="08:00:00"]')).toBeInViewport();
  await expect(page.locator('.calendar-slot-label[data-time="02:00:00"]')).not.toBeInViewport();
  await startEditing(page);
  await expectNoCrowding(page.locator(".filter-row").filter({ has: page.getByTestId("calendar-status") }).first());
});
