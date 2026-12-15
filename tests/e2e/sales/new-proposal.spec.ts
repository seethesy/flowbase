import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords } from "../database";
import { proposals } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";

// New proposal on the Proposals library creates the proposal for
// the chosen event; it shows on the event. (With a first-version file it is also
// listed in the library, as any uploaded version is.)
test("New proposal for a chosen event creates it and it shows on the event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New proposal" });
  // One Event list, searched from its own search box.
  await drawer.getByRole("combobox", { name: "Event" }).click();
  await page.getByRole("searchbox", { name: "Search options" }).fill("Fall");
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await expect(drawer.getByRole("searchbox")).toHaveCount(0);
  await expect(drawer.getByLabel("Title")).toHaveValue("Fall gala");
  await drawer.getByLabel("Title").fill("Gala menu proposal");
  await drawer.getByRole("button", { name: "Save proposal" }).click();
  await expect(drawer).toHaveCount(0);

  const [row] = await browserDb((db) => db.select().from(proposals).where(eq(proposals.title, "Gala menu proposal")));
  expect(row.eventId).toBe(fallGala().id);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.getByText("Gala menu proposal")).toBeVisible();
});

// A first version whose file can't reach storage shows the storage
// message, leaves no version, and a retry uploads to the proposal already made
// instead of creating a second one. E2E has no file storage (its upload routes
// answer 503), so the version routes and the storage PUT are mocked here.
test("a failed first-version upload shows the storage message and a retry makes no duplicate proposal", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const versionId = "00000000-0000-4000-8000-0000000003a1";
  const calls: string[] = [];
  let storageUp = false;
  await page.route("**/storage-mock/**", (route) => (storageUp ? route.fulfill({ status: 200 }) : route.abort("failed")));
  await page.route(/\/api\/proposals\/[^/]+\/versions/, async (route) => {
    const url = new URL(route.request().url());
    const [, , , id, , , action] = url.pathname.split("/");
    calls.push(action ?? "start");
    if (!action)
      return route.fulfill({ status: 201, json: { versionId, expiresAt: new Date(Date.now() + 300_000).toISOString(), uploads: [
        { name: "docx", url: `${url.origin}/storage-mock/proposal.docx`, headers: { "Content-Type": DOCX_TYPE } },
        { name: "pdf", url: `${url.origin}/storage-mock/proposal.pdf`, headers: { "Content-Type": "application/pdf" } },
      ] } });
    if (action === "cancel") return route.fulfill({ json: { id: versionId, cancelled: true } });
    // complete: the real proposal, as the Worker returns it.
    return route.fulfill({ response: await route.fetch({ url: `${url.origin}/api/proposals/${id}`, method: "GET" }) });
  });

  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New proposal" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByLabel("Title").fill("Upload retry proposal");
  await drawer.getByLabel("Proposal files").setInputFiles([
    { name: "Synthetic proposal.docx", mimeType: DOCX_TYPE, buffer: Buffer.from("PK synthetic") },
    { name: "Synthetic proposal.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
  ]);
  await drawer.getByRole("button", { name: "Save proposal" }).click();
  // The editable storage message, not the browser's "Failed to fetch".
  await expect(drawer.getByRole("alert")).toHaveText("The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.");
  // The pending version was cancelled.
  expect(calls).toEqual(["start", "cancel"]);

  // Retrying (storage still down, then up) never creates a second proposal.
  await drawer.getByRole("button", { name: "Save proposal" }).click();
  await expect(drawer.getByRole("alert")).toBeVisible();
  storageUp = true;
  await drawer.getByRole("button", { name: "Save proposal" }).click();
  await expect(drawer).toHaveCount(0);
  expect(calls).toEqual(["start", "cancel", "start", "cancel", "start", "complete"]);
  const rows = await browserDb((db) => db.select().from(proposals).where(eq(proposals.title, "Upload retry proposal")));
  expect(rows).toHaveLength(1);
  expect(rows[0].eventId).toBe(fallGala().id);
});
