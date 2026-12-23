import { Buffer } from "node:buffer";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import * as s from "../../../worker/db/schema";
import { syntheticBeoDocx } from "../../fixtures/beo/synthetic-beo";

// Import BEO on the BEOs tab: pick the event and a Word BEO in the
// template layout (synthetic), review what was read, then confirm. The BEO page
// shows the values and the file is in Documents as the event's BEO. Cancelling
// the review saves nothing.
const file = { name: "synthetic-beo.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from(syntheticBeoDocx()) };

async function openReview(page: import("@playwright/test").Page) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "Import BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "Import BEO" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByLabel("BEO file").setInputFiles(file);
  await drawer.getByRole("button", { name: "Read file" }).click();
  return page.getByRole("dialog", { name: "Review the import" });
}

test("import → review → confirm: the BEO page shows the values and the file is in Documents", async ({ page }) => {
  // The e2e Worker has no reachable file storage: Documents' upload start and
  // complete are answered here, and the request says where the file goes.
  const started: Record<string, unknown>[] = [];
  await page.route("**/storage-mock/**", (route) => route.fulfill({ status: 200 }));
  await page.route("**/api/documents**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/api/documents") {
      started.push(request.postDataJSON());
      return route.fulfill({ json: { id: "d0000000-0000-4000-8000-000000003380", url: `${url.origin}/storage-mock/beo.docx`, headers: {} } });
    }
    if (request.method() === "POST" && url.pathname.endsWith("/complete")) {
      const upload = started[0];
      return route.fulfill({ json: { id: "d0000000-0000-4000-8000-000000003380", name: upload.name, docType: upload.docType,
        recordType: upload.recordType, recordId: upload.recordId, group: "", protected: false, updatedAt: new Date().toISOString(), versions: [] } });
    }
    return route.continue();
  });
  const review = await openReview(page);
  // Each section recognized, with where it goes.
  await expect(review.getByRole("textbox", { name: "Client", exact: true })).toHaveValue("Testwood Family");
  await expect(review.getByLabel("menu")).toHaveValue(/Invented roast/);
  await expect(review.getByLabel("drinks")).toHaveValue(/Sample spritz/);
  await expect(review.getByLabel("staff")).toHaveValue(/Captain- Pat Example/);
  await expect(review.getByLabel("Cue 3")).toHaveValue("Guests Arrive");
  // A line with no time is kept, now as a schedule note.
  await expect(review.getByLabel("scheduleNotes")).toHaveValue("Post event: team unloads the truck");
  // Fix one value and skip one schedule line.
  await review.getByLabel("Cue 4").fill("Toasts and speeches");
  await review.getByRole("checkbox", { name: "Include Leave Warehouse" }).uncheck();
  await review.getByRole("button", { name: "Import BEO" }).click();

  await expect(page).toHaveURL(new RegExp(`#/events/${fallGala().id}/beo/`));
  await expect(page.getByText("Toasts and speeches").first()).toBeVisible();
  await expect(page.getByText("Leave Warehouse")).toHaveCount(0);
  expect(started).toEqual([expect.objectContaining({ docType: "beo", recordType: "event", recordId: fallGala().id, fileName: "synthetic-beo.docx" })]);
});

test("cancelling the review saves nothing", async ({ page }) => {
  const review = await openReview(page);
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(review).toHaveCount(0);
  expect(await browserDb((db) => db.select().from(s.beos))).toHaveLength(0);
});

test("a file that isn't Word or PDF gets a clear error", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "Import BEO" }).click();
  const drawer = page.getByRole("dialog", { name: "Import BEO" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByLabel("BEO file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await drawer.getByRole("button", { name: "Read file" }).click();
  await expect(drawer.getByText("Choose a Word (.docx) or PDF file.")).toBeVisible();
});

test("the dialog's check, event and file are evenly spaced, with or without the event", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/beos");
  await page.getByRole("button", { name: "Import BEO" }).click();
  const dialog = page.getByRole("dialog", { name: "Import BEO" });
  const check = dialog.locator(".add-form__check");
  const label = (name: string) => dialog.locator(".add-field__label").filter({ hasText: name });
  await expect(label("Event")).toBeVisible();
  const box = async (locator: ReturnType<typeof label>) => (await locator.boundingBox())!;
  const gap = async (above: ReturnType<typeof label>, below: ReturnType<typeof label>) => {
    const top = await box(above);
    return (await box(below)).y - (top.y + top.height);
  };
  const event = dialog.getByRole("combobox", { name: "Event" });
  // The dialog may still be settling in; every gap is read once it holds still.
  await expect.poll(async () => Math.abs((await gap(check, label("Event"))) - (await gap(event, label("BEO file"))))).toBeLessThanOrEqual(2);
  const between = await gap(check, label("Event"));
  expect(between).toBeGreaterThan(8);
  const px = (locator: ReturnType<typeof label>) => locator.evaluate((element) => getComputedStyle(element).fontSize);
  expect(await px(check)).toBe(await px(label("Event")));
  expect(await px(check)).toBe(await px(label("BEO file")));
  // The check starts where the labels do.
  expect(Math.abs((await box(check)).x - (await box(label("Event"))).x)).toBeLessThanOrEqual(1);
  await expectNoCrowding(dialog);

  await dialog.getByRole("checkbox", { name: /create it from the file/ }).check();
  await expect(event).toHaveCount(0);
  await expect.poll(async () => Math.abs((await gap(check, label("BEO file"))) - between)).toBeLessThanOrEqual(2);
  const [outer, cancel] = [await box(dialog), await box(dialog.getByRole("button", { name: "Cancel", exact: true }))];
  expect(cancel.y + cancel.height).toBeLessThanOrEqual(outer.y + outer.height);
  expect(outer.y + outer.height).toBeLessThanOrEqual(800);
  await expectNoCrowding(dialog);
});
