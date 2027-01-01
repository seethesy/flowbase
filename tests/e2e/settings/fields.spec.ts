import { eq } from "drizzle-orm";
import { test, expect, type Page } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { putLayout } from "./page-grid-helpers";
import { fieldAvailability, uiLayout } from "../../../worker/db/schema";
import { emptyLayout } from "../../../shared/layout";

// Company settings › Setup › Events › Fields: Lead, Event and Client are separate record types, each
// with its own fields and its own Available toggles.
const fieldsOf = (page: Page, type: "Lead" | "Event" | "Client") => page.getByRole("group", { name: `${type} Fields` });
const pick = (page: Page, type: "Lead" | "Event" | "Client") =>
  page.getByRole("radiogroup", { name: "Record Type" }).getByRole("radio", { name: type, exact: true }).click();
const fieldNames = async (page: Page, type: "Lead" | "Event" | "Client") =>
  fieldsOf(page, type).getByRole("checkbox").evaluateAll((boxes) => boxes.map((box) => box.getAttribute("aria-label")!.replace(/ Available$/, "")));

test("Lead and Event are two record types: Source and Budget are a lead's, and Event lists neither", async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/company-settings/setup?tab=events");
  const types = page.getByRole("radiogroup", { name: "Record Type" });
  await expect(types.getByRole("radio")).toHaveText(["Lead", "Event", "Client"]);

  await pick(page, "Lead");
  await expect(fieldsOf(page, "Lead")).toBeVisible();
  const lead = await fieldNames(page, "Lead");
  expect(lead).toEqual(expect.arrayContaining(["Source", "Budget", "Email", "Phone", "Client Notes"]));
  expect(lead).not.toContain("Dress Code");
  // A required field's toggle is disabled.
  await expect(fieldsOf(page, "Lead").getByRole("checkbox", { name: "Client Available", exact: true })).toBeDisabled();

  await pick(page, "Event");
  await expect(fieldsOf(page, "Event")).toBeVisible();
  const event = await fieldNames(page, "Event");
  expect(event).toEqual(expect.arrayContaining(["Event", "Venue", "Dress Code", "Guests"]));
  for (const name of ["Source", "Budget", "Email", "Phone", "Client Notes", "Channel"]) expect(event, name).not.toContain(name);
  await expect(fieldsOf(page, "Event").getByRole("checkbox", { name: "Event Available", exact: true })).toBeDisabled();

  test.skip(isMobile, "The editor is a desktop tool.");
  await startEditing(page);
  await expectNoCrowding(types);
});

test("a field made unavailable on Lead stays available on Event, and the save is kept", async ({ page }) => {
  await page.goto("/#/company-settings/setup?tab=events");
  await pick(page, "Lead");
  await fieldsOf(page, "Lead").getByRole("checkbox", { name: "Guests Available", exact: true }).uncheck();
  await fieldsOf(page, "Lead").getByRole("checkbox", { name: "Budget Available", exact: true }).uncheck();
  // Switching type keeps the draft.
  await pick(page, "Event");
  await expect(fieldsOf(page, "Event").getByRole("checkbox", { name: "Guests Available", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Save Fields", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Fields saved." })).toBeVisible();
  const rows = await browserDb((db) => db.select({ type: fieldAvailability.recordType, unavailable: fieldAvailability.unavailable }).from(fieldAvailability));
  expect(Object.fromEntries(rows.map((row) => [row.type, row.unavailable]))).toEqual({ lead: ["budget", "guestCount"] });

  await page.reload();
  await pick(page, "Lead");
  await expect(fieldsOf(page, "Lead").getByRole("checkbox", { name: "Budget Available", exact: true })).not.toBeChecked();
  await pick(page, "Event");
  await expect(fieldsOf(page, "Event").getByRole("checkbox", { name: "Guests Available", exact: true })).toBeChecked();
  // The Events table keeps its Guests column.
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), date: "2026-09-17" }] });
  await page.goto("/#/events/overview?date=2026-09-17");
  await expect(page.locator(".calendar-events-table thead th").filter({ hasText: "Guests" })).toBeVisible();
});

test("an Event page layout saved with a lead's field opens without it and saves again", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // A layout saved while the event's fields listed the lead's Source.
  await browserDb((db) => db.insert(uiLayout).values({ pageKey: "events.detail", layout: { ...emptyLayout(), glance: ["status", "source", "date"] } }));
  await page.goto(`/#/events/${fallGala().id}`);
  const tiles = page.locator(".at-a-glance .glance-tile");
  await expect(tiles).toHaveCount(2);
  await expect(page.locator('.at-a-glance .glance-tile[data-glance="source"]')).toHaveCount(0);
  // The page's layout as it was read saves.
  const read = await page.evaluate(async () => {
    const token = JSON.parse(localStorage.getItem("sb-test-auth-token") ?? "{}").access_token as string;
    const response = await fetch("/api/layout/events.detail", { headers: { Authorization: `Bearer ${token}` } });
    return (await response.json()) as { layout: { glance?: string[] } };
  });
  expect(read.layout.glance).toEqual(["status", "date"]);
  expect((await putLayout(page, "events.detail", read.layout)).status).toBe(200);
  const [row] = await browserDb((db) => db.select().from(uiLayout).where(eq(uiLayout.pageKey, "events.detail")));
  expect((row.layout as { glance?: string[] }).glance).toEqual(["status", "date"]);
});
