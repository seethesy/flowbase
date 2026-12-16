import { choose } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { leadIdOf, seedRecords } from "../database";

// As the seeded Admin on the real Worker and database: a PDF proposal
// uploaded from Documents is a real proposal, listed in Leads › Proposals and in
// Documents, opening its proposal page from both; an event with two
// proposals shows no warning and one Active proposal, and Make active
// moves the mark.

const pdf = { name: "Gala menu.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") };

test("uploads a PDF proposal from Documents and marks one Active proposal per event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  // The browser's PUT straight to storage (Supabase Storage isn't reachable in tests).
  await page.route(/\.storage\.supabase\.co\//, (route) => route.fulfill({ status: 200, body: "" }));

  // Documents › Upload, typed Proposal, asks for the event.
  await page.goto("/#/documents");
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const drawer = page.getByRole("dialog");
  await drawer.locator('input[type="file"]').setInputFiles(pdf);
  await choose(drawer.getByRole("combobox", { name: "Type" }), "proposal");
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(drawer.getByRole("alert")).toHaveText("Choose the proposal's event.");
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByRole("button", { name: "Upload", exact: true }).click();
  await expect(drawer).toHaveCount(0);

  // Listed once in Documents; the row opens the proposal page.
  const row = page.getByRole("row", { name: /Gala menu/ });
  await expect(row).toHaveCount(1);
  await expect(row.getByText("Proposals", { exact: true })).toBeVisible();
  await row.getByRole("cell").nth(2).click();
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const firstUrl = page.url();
  await expect(page.getByRole("heading", { name: "Gala menu", level: 1 })).toBeVisible();

  // Listed in Leads › Proposals, Active, with its PDF; the row opens the page.
  await page.goto("/#/proposals");
  const table = page.getByRole("table", { name: "Proposal files" });
  const listed = table.getByRole("row", { name: "Open Gala menu", exact: true });
  await expect(listed.getByText("Active", { exact: true })).toBeVisible();
  await expect(listed.locator(".proposal-file-type")).toHaveText(["PDF"]);
  await listed.getByText("Fall gala").click();
  await expect(page).toHaveURL(firstUrl);

  // A second proposal on the lead; no warning, and the new one is Active.
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await page.getByRole("button", { name: "New proposal" }).click();
  const form = page.getByRole("dialog", { name: "New proposal" });
  await form.getByLabel("Title *").fill("Buffet option");
  await form.getByRole("button", { name: "Save proposal" }).click();
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: "Buffet option", level: 1 })).toBeVisible();
  await expect(page.locator(".page-heading").getByText("Active proposal", { exact: true })).toBeVisible();
  await page.goto("/#/proposals");
  await expect(page.getByText(/more than one proposal|it should only have one/)).toHaveCount(0);
  await expect(table.getByRole("row", { name: "Open Buffet option", exact: true }).getByText("Active", { exact: true })).toBeVisible();
  await expect(listed.getByText("Active", { exact: true })).toHaveCount(0);

  // Make active on the proposal page moves the mark back.
  await page.goto(firstUrl);
  await page.getByRole("button", { name: "Make Gala menu the active proposal" }).click();
  await expect(page.getByRole("button", { name: "Make Gala menu the active proposal" })).toHaveCount(0);
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  const cards = page.locator(".proposal-row");
  await expect(cards.filter({ hasText: "Gala menu" }).getByText("Active", { exact: true })).toBeVisible();
  await expect(cards.filter({ hasText: "Buffet option" }).getByRole("button", { name: "Make Buffet option the active proposal" })).toBeVisible();
});
