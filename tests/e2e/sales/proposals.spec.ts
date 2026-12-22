import { databaseTest, expect, mockBrowserAuth, test } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { proposals } from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { DOCX_TYPE, docxExportHint } from "../../../shared/proposals";

// Proposals on the lead page's Proposal card, on the real Worker and database:
// create one (it has no status of its own, for anyone), refuse a file that isn't
// a .docx or PDF before anything is sent, and see its lead's status on the lead only.

test("makes a proposal with no status of its own, and refuses a file it can't read", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await expect(page.getByRole("heading", { name: "Proposal", exact: true })).toBeVisible();
  await expect(page.getByText("No proposal yet.")).toBeVisible();

  await page.getByRole("button", { name: "New proposal" }).click();
  const form = page.getByRole("dialog", { name: "New proposal" });
  await expect(form.getByLabel("Title *")).toHaveValue("Fall gala");
  await form.getByLabel("Title *").fill("Gala dinner");
  await form.getByRole("button", { name: "Save proposal" }).click();

  // A new proposal opens on its own page.
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const main = page.locator("#main-content");
  await expect(main.getByRole("heading", { name: "Gala dinner", level: 1 })).toBeVisible();
  await expect(main.locator('[data-block-id="change-log"]')).toContainText("No changes yet.");

  // A file that is neither a .docx nor a PDF is refused with the
  // export hint; nothing uploads (a PDF alone is a version now).
  let versionRequests = 0;
  page.on("request", (request) => {
    if (/\/api\/proposals\/[^/]+\/versions/.test(request.url()))
      versionRequests += 1;
  });
  await main.getByLabel("Upload version (.docx or PDF)").setInputFiles({
    name: "Gala dinner.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Gala dinner"),
  });
  await expect(main.getByRole("alert")).toHaveText(docxExportHint);
  expect(versionRequests).toBe(0);
  await expect(main.getByText("No versions uploaded yet.")).toBeVisible();
});

for (const role of ["admin", "sales_manager", "salesperson"] as const)
  databaseTest(`shows a ${role.replace("_", " ")} no proposal status, on any screen`, async ({ page }) => {
    const user = seedUsers.find((each) => each.role === role)!;
    const proposalId = "f0000000-0000-4000-8000-000000001025";
    await mockBrowserAuth(page, { userId: user.id });
    await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), assignedSalespersonId: user.id }] });
    const leadId = leadIdOf(fallGala().id);
    await browserDb((db) => db.insert(proposals).values({ id: proposalId, leadId, clientId: juniper().id, title: "Gala proposal", active: true, assignedSalespersonId: user.id }));
    // The proposal's own page: neither its header, glance nor details.
    await page.goto(`/#/proposals/${proposalId}`);
    await expect(page.locator("#main-content").getByRole("heading", { name: "Gala proposal", level: 1 })).toBeVisible();
    await expect(page.getByRole("combobox", { name: /status/i })).toHaveCount(0);
    for (const part of ['[data-page-header="proposals.detail"]', ".glance-tiles", '[data-block-id="proposal-facts"]'])
      await expect(page.locator(`${part} .status-pill`)).toHaveCount(0);
    // The lead's and the event's proposal cards.
    await page.goto(`/#/leads/${leadId}`);
    const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Proposal", exact: true }) });
    await expect(card).toContainText("Gala proposal");
    await expect(card.locator(".status-pill")).toHaveCount(0);
    await page.goto(`/#/events/${fallGala().id}`);
    const row = page.getByRole("listitem", { name: "Gala proposal" });
    await expect(row).toBeVisible();
    await expect(row.locator(".status-pill")).toHaveCount(0);
    // Leads › Proposals: no status on a row; the filter is the lead's.
    await page.goto("/#/proposals");
    const files = page.getByRole("table", { name: "Proposal files" });
    await expect(files.getByRole("row", { name: /Gala proposal/ })).toBeVisible();
    await expect(files.locator(".status-pill")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Lead status" })).toBeVisible();
  });

// A new version that can't reach storage shows the storage message
// on the proposal's page, and its pending version is cancelled. E2E has no file
// storage, so the version routes and the storage PUT are mocked.
test("a version upload that can't reach storage shows the storage message", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const versionId = "00000000-0000-4000-8000-0000000003a2";
  const calls: string[] = [];
  await page.route("**/storage-mock/**", (route) => route.abort("failed"));
  await page.route(/\/api\/proposals\/[^/]+\/versions/, (route) => {
    const url = new URL(route.request().url());
    const action = url.pathname.split("/")[6];
    calls.push(action ?? "start");
    if (!action)
      return route.fulfill({ status: 201, json: { versionId, expiresAt: new Date(Date.now() + 300_000).toISOString(),
        uploads: [{ name: "docx", url: `${url.origin}/storage-mock/proposal.docx`, headers: { "Content-Type": DOCX_TYPE } }] } });
    return route.fulfill({ json: { id: versionId, cancelled: true } });
  });
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await page.getByRole("button", { name: "New proposal" }).click();
  const form = page.getByRole("dialog", { name: "New proposal" });
  await form.getByLabel("Title *").fill("Storage check");
  await form.getByRole("button", { name: "Save proposal" }).click();
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const drawer = page.locator("#main-content");
  await drawer.getByLabel("Upload version (.docx or PDF)").setInputFiles({
    name: "Storage check.docx", mimeType: DOCX_TYPE, buffer: Buffer.from("PK synthetic"),
  });
  await expect(drawer.getByRole("alert")).toHaveText("The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.");
  expect(calls).toEqual(["start", "cancel"]);
  await expect(drawer.getByText("No versions uploaded yet.")).toBeVisible();
});
