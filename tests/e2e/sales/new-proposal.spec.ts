import { eq } from "drizzle-orm";
import { choose } from "../dropdown";
import { expectNoCrowding } from "../no-crowding";
import { cancelEditing, startEditing } from "../live-edit";
import { test, expect } from "../auth-fixture";
import { fallGala, juniper } from "../fixtures";
import { glanceTile } from "../event-page";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { proposals } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";

// New proposal on the Proposals library creates the proposal for
// the chosen event; it shows on the event. (With a first-version file it is also
// listed in the library, as any uploaded version is.)
test("New proposal for a chosen event creates it and it shows on the event", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New Proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New Proposal" });
  // One Event list, searched from its own search box.
  await drawer.getByRole("combobox", { name: "Event" }).click();
  await page.getByRole("searchbox", { name: "Search Options" }).fill("Fall");
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await expect(drawer.getByRole("searchbox")).toHaveCount(0);
  // The chosen event shows as its bubble, and Title starts with its name.
  await expect(drawer.locator(".picked-bubble .record-bubble")).toHaveText("Fall gala");
  await expect(drawer.getByRole("combobox", { name: "Event" })).toHaveCount(0);
  await expect(drawer.getByLabel("Title")).toHaveValue("Fall gala");
  await drawer.getByLabel("Title").fill("Gala menu proposal");
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  await expect(drawer).toHaveCount(0);

  const [row] = await browserDb((db) => db.select().from(proposals).where(eq(proposals.title, "Gala menu proposal")));
  expect(row.leadId).toBe(leadIdOf(fallGala().id));
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(glanceTile(page, "proposal").getByRole("link", { name: "Gala menu proposal" })).toBeVisible();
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
  await page.getByRole("button", { name: "New Proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New Proposal" });
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByLabel("Title").fill("Upload retry proposal");
  await drawer.getByLabel("Proposal Files").setInputFiles([
    { name: "Synthetic proposal.docx", mimeType: DOCX_TYPE, buffer: Buffer.from("PK synthetic") },
    { name: "Synthetic proposal.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") },
  ]);
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  // The editable storage message, not the browser's "Failed to fetch".
  await expect(drawer.getByRole("alert")).toHaveText("The file couldn't reach storage. Try again, or ask an Admin to check file storage settings.");
  // The pending version was cancelled.
  expect(calls).toEqual(["start", "cancel"]);

  // Retrying (storage still down, then up) never creates a second proposal.
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  await expect(drawer.getByRole("alert")).toBeVisible();
  storageUp = true;
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  await expect(drawer).toHaveCount(0);
  expect(calls).toEqual(["start", "cancel", "start", "cancel", "start", "complete"]);
  const rows = await browserDb((db) => db.select().from(proposals).where(eq(proposals.title, "Upload retry proposal")));
  expect(rows).toHaveLength(1);
  expect(rows[0].leadId).toBe(leadIdOf(fallGala().id));
});

// No line under the title: Event and Title in the Required box, First
// version optional, with the file note behind First version's ⓘ.
test("New proposal has Event and Title in the Required box, Create proposal, and no line under the title", async ({ page }) => {
  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New Proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New Proposal" });
  await expect(drawer).not.toHaveAttribute("aria-describedby");
  await expect(drawer.getByText("Build the proposal in the proposal editor", { exact: false })).toHaveCount(0);
  await expect(drawer.locator(".drawer-foot").getByRole("button")).toHaveText(["Cancel", "Create Proposal"]);
  await expect(drawer.getByRole("region", { name: "Required" }).locator(".add-field__label")).toHaveText([/^Event\s*Required$/, /^Title\s*Required$/]);
  await expect(drawer.getByRole("region", { name: "Optional" }).locator(".add-field__label > :first-child")).toHaveText(["First Version"]);
  const note = "A Word (.docx) file, a PDF, or one of each.";
  await expect(drawer.getByText(note)).toBeHidden();
  const tip = drawer.getByRole("button", { name: "About First Version" });
  await expect(tip).toHaveAccessibleDescription(note);
  await tip.hover();
  await expect(drawer.getByText(note)).toBeVisible();
});

test("Create proposal with Event and Title empty shows a message under each and creates nothing", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/proposals");
  await page.getByRole("button", { name: "New Proposal" }).click();
  const drawer = page.getByRole("dialog", { name: "New Proposal" });
  await expect(drawer.locator(".add-field__error")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  await expect(drawer.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Choose an event.", "Give the proposal a title."]);
  await expect(drawer.getByRole("alert").filter({ hasText: "2 required fields are empty." })).toBeVisible();
  await expect(drawer.getByRole("combobox", { name: "Event" })).toBeFocused();
  // Picking the event fills Title; clearing Title still blocks Create proposal.
  await choose(drawer.getByRole("combobox", { name: "Event" }), fallGala().id);
  await drawer.getByLabel("Title").fill("");
  await drawer.getByRole("button", { name: "Create Proposal" }).click();
  await expect(drawer.locator(".add-field.is-invalid .add-field__error")).toHaveText(["Give the proposal a title."]);
  await expect(drawer.getByLabel("Title")).toBeFocused();
  expect(await browserDb((db) => db.select().from(proposals))).toHaveLength(0);
});

// The form is a modal card, so the page editor can't be open behind it: the
// New proposal button is checked with the editor open, the form at the same
// size without it.
test("New proposal at 1280×800: the button with the editor open, and the form's Required box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/proposals");
  const opener = page.getByRole("button", { name: "New Proposal" });
  await expect(opener).toBeVisible();
  await startEditing(page);
  await expectNoCrowding(opener.locator(".."));
  await cancelEditing(page);
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "New Proposal" });
  const required = drawer.getByRole("region", { name: "Required" });
  await expect(required).toBeVisible();
  await expectNoCrowding(required);
  for (const label of await drawer.locator(".add-field__label").all()) await expectNoCrowding(label);
  await expect(drawer.getByRole("button", { name: "Create Proposal" })).toBeInViewport();
});

// A Title the form filled from the event follows the event when it is
// changed with ×; a Title that was typed or edited is kept.
test("New proposal's Title follows the event until it is typed or edited", async ({ page }) => {
  const spring = { ...fallGala(), id: "e0000000-0000-4000-8000-0000000033a2", title: "Spring social" };
  await seedRecords({ clients: [juniper()], events: [fallGala(), spring] });
  await page.goto("/#/proposals");
  const open = async () => {
    await page.getByRole("button", { name: "New Proposal" }).click();
    return page.getByRole("dialog", { name: "New Proposal" });
  };
  const pick = async (drawer: Awaited<ReturnType<typeof open>>, id: string) => {
    await choose(drawer.getByRole("combobox", { name: "Event" }), id);
    await expect(drawer.locator(".picked-bubble .record-bubble")).toBeVisible();
  };
  const unpick = (drawer: Awaited<ReturnType<typeof open>>) =>
    drawer.locator(".picked-bubble").getByRole("button", { name: /^Remove / }).click();

  // Filled from A, then B picked: Title reads B's name.
  let drawer = await open();
  const title = drawer.getByLabel("Title");
  await pick(drawer, fallGala().id);
  await expect(title).toHaveValue("Fall gala");
  await unpick(drawer);
  await pick(drawer, spring.id);
  await expect(title).toHaveValue("Spring social");

  // Edited after the fill: picking another event keeps it.
  await title.fill("Spring gala v2");
  await unpick(drawer);
  await pick(drawer, fallGala().id);
  await expect(title).toHaveValue("Spring gala v2");
  await page.reload();

  // Typed before any event: picking one keeps it.
  drawer = await open();
  await drawer.getByLabel("Title").fill("Tasting menu");
  await pick(drawer, spring.id);
  await expect(drawer.getByLabel("Title")).toHaveValue("Tasting menu");
});
