import { test, expect, type Page } from "../auth-fixture";
import { caughtUp } from "../settled";
import { randomUUID } from "node:crypto";
import { collectUsage, seedLeads } from "../database";
import { lead } from "../fixtures";
import { screenFor, usageBatchSchema, usageEventInputSchema, type UsageEventInput } from "../../../shared/app-usage";

// The usage recorder in a real page: what it sends while the company
// collects, checked against known strings on the page and typed into it.

const seeded = {
  name: "Quillon Marsh",
  email: "quillon.marsh@example.com",
  message: "Seeded message about the orchid arch",
  location: "17 Juniper Row, Hartsville",
};
const typed = {
  search: "typed search words",
  name: "Typed Lead Person",
  location: "41 Typed Address Lane",
  notes: "typed note words for the usage check",
};

// The bodies of the usage reports the page sends.
function usageReports(page: Page) {
  const bodies: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/app-usage/events") bodies.push(request.postData() ?? "");
  });
  return bodies;
}

// Sends what the page holds, as when the tab is closed, and waits for it.
async function sendNow(page: Page) {
  const sent = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/app-usage/events" && response.status() === 202);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await sent;
}

// Each event must be one the schema allows, with no field besides its own.
const eventsOf = (bodies: string[]): UsageEventInput[] =>
  bodies.flatMap((body) => usageBatchSchema.parse(JSON.parse(body)).events.map((event) => usageEventInputSchema.parse(event)));
const screenOf = (page: Page) => screenFor(new URL(page.url()).hash.replace(/^#/, "").split("?")[0] || "/").screen;

test.beforeEach(async () => {
  await collectUsage();
});

test("a press on a named control sends its name and the screen, and typing, unnamed controls and page text send nothing", async ({ page }) => {
  await seedLeads([lead({ name: seeded.name, email: seeded.email, message: seeded.message, location: seeded.location })]);
  const bodies = usageReports(page);
  const status = page.waitForResponse((response) => response.url().endsWith("/api/app-usage/status") && response.ok());
  await page.goto("/#/leads");
  expect(await (await status).json()).toMatchObject({ collecting: true });
  await expect(page.getByText(seeded.name).first()).toBeVisible();
  const screen = screenOf(page);

  // A search box, then New lead (named), its fields and notes, then Cancel (not named).
  await page.getByPlaceholder("Search leads").fill(typed.search);
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New Lead" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill(typed.name);
  await form.getByRole("textbox", { name: "Location", exact: true }).fill(typed.location);
  await form.getByRole("textbox", { name: "Notes", exact: true }).fill(typed.notes);
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(form).toHaveCount(0);
  await sendNow(page);

  const text = bodies.join("\n");
  for (const value of [...Object.values(seeded), ...Object.values(typed)]) expect(text).not.toContain(value);
  const events = eventsOf(bodies);
  expect(events.filter((event) => event.kind === "click")).toEqual([{ kind: "click", at: expect.any(String), screen, name: "lead.new" }]);
  // Nothing else but active time on the screen.
  expect(events.filter((event) => event.kind !== "click" && event.kind !== "active")).toEqual([]);
  for (const event of events.filter((item) => item.kind === "active")) expect(event).toEqual({ kind: "active", at: expect.any(String), screen, durationMs: expect.any(Number) });
});

test("a refused save sends one error with its code and the control, never the message", async ({ page }) => {
  const message = "Seeded refusal text for the usage check";
  await page.route("**/api/leads", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 400, json: { error: { code: "INVALID_REQUEST", message, requestId: randomUUID() } } })
      : route.fallback());
  const bodies = usageReports(page);
  await page.goto("/#/leads");
  const screen = screenOf(page);
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: "New Lead" });
  await form.getByRole("textbox", { name: "Name", exact: true }).fill(typed.name);
  await form.getByRole("button", { name: "Create Lead" }).click();
  await expect(form.getByText(message)).toBeVisible();
  await sendNow(page);

  expect(bodies.join("\n")).not.toContain(message);
  expect(eventsOf(bodies).filter((event) => event.kind === "error"))
    .toEqual([{ kind: "error", at: expect.any(String), screen, errorCode: "INVALID_REQUEST", name: "lead.save" }]);
});

test("with collection off the page sends no usage report", async ({ page }) => {
  await collectUsage(false);
  const bodies = usageReports(page);
  const status = page.waitForResponse((response) => response.url().endsWith("/api/app-usage/status") && response.ok());
  await page.goto("/#/leads");
  expect(await (await status).json()).toMatchObject({ enabled: false, collecting: false });
  await page.getByRole("button", { name: "New Lead", exact: true }).first().click();
  await page.getByRole("dialog", { name: "New Lead" }).getByRole("button", { name: "Cancel", exact: true }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  // A report leaves as the page is hidden, if one is going to.
  await caughtUp(page);
  expect(bodies).toEqual([]);
});
