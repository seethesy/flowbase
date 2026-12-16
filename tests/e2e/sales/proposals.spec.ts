import { choose, optionTexts } from "../dropdown";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { leadIdOf, seedRecords } from "../database";
import { DOCX_TYPE, docxExportHint } from "../../../shared/proposals";

// Proposals on the lead page's Proposal card, as the seeded Admin on the real
// Worker and database: create one, move its manual stages, refuse a file that
// isn't a .docx or PDF before anything is sent, and lose it without losing the event.

test("tracks proposal stages independently of the event", async ({
  page,
}) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(`/#/leads/${leadIdOf(fallGala().id)}`);
  await expect(
    page.getByRole("heading", { name: "Proposal", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("No proposal yet.")).toBeVisible();

  await page.getByRole("button", { name: "New proposal" }).click();
  const form = page.getByRole("dialog", { name: "New proposal" });
  await expect(form.getByLabel("Title *")).toHaveValue("Fall gala");
  await form.getByLabel("Title *").fill("Gala dinner");
  await form.getByRole("button", { name: "Save proposal" }).click();

  // A new proposal opens on its own page.
  await expect(page).toHaveURL(/#\/proposals\/[0-9a-f-]{36}$/);
  const drawer = page.locator("#main-content");
  await expect(drawer.getByRole("heading", { name: "Gala dinner", level: 1 })).toBeVisible();
  // Stage history is part of the Change log; Status is the header's bubble.
  const history = drawer.getByRole("list", { name: "Change log" });
  await expect(history).toContainText("Created in P Creation");

  // Inquiry and Pitching are never offered; P Sent and Closed open their forms.
  const stage = page.getByRole("combobox", { name: "Proposal status" });
  const stages = await optionTexts(stage);
  for (const name of ["Inquiry", "Pitching"]) expect(stages).not.toContain(name);
  await choose(stage, { label: "Negotiation" });
  await expect(history).toContainText("P Creation → Negotiation");
  // Closing asks only for an optional payment method.
  await choose(stage, { label: "Closing" });
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Move to Closing?");
  await choose(confirm.getByLabel("Payment method"), { label: "Zelle" });
  await confirm.getByRole("button", { name: "Confirm" }).click();
  await expect(history).toContainText("Negotiation → Closing");

  // A file that is neither a .docx nor a PDF is refused with the
  // export hint; nothing uploads (a PDF alone is a version now).
  let versionRequests = 0;
  page.on("request", (request) => {
    if (/\/api\/proposals\/[^/]+\/versions/.test(request.url()))
      versionRequests += 1;
  });
  await drawer.getByLabel("Upload version (.docx or PDF)").setInputFiles({
    name: "Gala dinner.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Gala dinner"),
  });
  await expect(drawer.getByRole("alert")).toHaveText(docxExportHint);
  expect(versionRequests).toBe(0);
  await expect(drawer.getByText("No versions uploaded yet.")).toBeVisible();

  // Lost needs a reason and leaves the event in its existing stage.
  await choose(stage, { label: "Lost" });
  const lost = page.getByRole("dialog", { name: "Mark this proposal Lost?" });
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(lost.getByRole("alert")).toHaveText(
    "Enter why the proposal was lost.",
  );
  await lost.getByLabel("Why was it lost? *").fill("Booked another caterer");
  await lost.getByRole("button", { name: "Mark lost" }).click();
  await expect(drawer.getByText("Lost: Booked another caterer")).toBeVisible();
  await expect(history).toContainText("Closing → Lost");
  await expect(stage).toHaveCount(0);
  await page.goto(`/#/events/${fallGala().id}`);

  const row = page.getByRole("listitem", { name: "Gala dinner" });
  await expect(row).toContainText("Lost");
  await expect(row).toContainText("No version yet");
  // A lost proposal never moves the event: one in Preparation stays there.
  await expect(
    page.locator(".record-heading").getByRole("combobox", { name: "Event status" }),
  ).toHaveAttribute("data-value", "preparation");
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
