import { eq } from "drizzle-orm";
import { proposals, proposalVersions } from "../../../worker/db/schema";
import { DOCX_TYPE } from "../../../shared/proposals";
import { LONG_PROPOSAL_PAGES, syntheticLongProposal } from "../../fixtures/proposals/synthetic-proposal-template";
import { expect, test, type Page } from "../auth-fixture";
import { glanceTile } from "../event-page";
import { browserDb, insertNote, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { notesCard, noteText, typeNote } from "../notes-card";

// The app stays usable while a Word proposal of three full pages is laid out and
// drawn as a PDF in the browser. E2E has no file storage: the signed links are
// answered here.

const ids = { proposal: "f0000000-0000-4000-8000-000000000998", version: "a0000000-0000-4000-8000-000000009981" };
const word = Buffer.from(syntheticLongProposal());
const cors = { "Access-Control-Allow-Origin": "*" };
const card = (page: Page) => page.locator('#main-content [data-block-id="document"]');
// The document loads once its card is in view.
const showDocument = (page: Page) => card(page).getByLabel("Proposal PDF").scrollIntoViewIfNeeded();
const pages = (page: Page) => card(page).locator("canvas.proposal-pdf-page");
const allDrawn = async (page: Page) => {
  await expect(pages(page)).toHaveCount(LONG_PROPOSAL_PAGES, { timeout: 90_000 });
  await expect(card(page).getByLabel("Proposal PDF")).toHaveAttribute("aria-busy", "false");
};

// The files asked of the storage, each answered by `body`, once `sent` lets it.
async function seed(page: Page, body: () => Buffer = () => word, sent: Promise<void> = Promise.resolve()) {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb(async (db) => {
    await db.insert(proposals).values({ id: ids.proposal, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", active: true });
    await db.insert(proposalVersions).values({ id: ids.version, proposalId: ids.proposal, number: 1, status: "ready", completedAt: new Date(),
      docx: { key: "proposal/gala/v1/proposal.docx", fileName: "Gala.docx", contentType: DOCX_TYPE, size: word.length } });
    await db.update(proposals).set({ currentVersionId: ids.version }).where(eq(proposals.id, ids.proposal));
    await insertNote(db, { title: "Proposal notes", text: "Swap the soup", proposalId: ids.proposal, source: `proposal:${ids.proposal}` });
  });
  const asked: string[] = [];
  await page.route(/\.storage\.supabase\.co\//, async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    await sent;
    return route.fulfill({ body: body(), contentType: DOCX_TYPE, headers: cors });
  });
  return asked;
}
// The file on its way until `send` is called.
function held() {
  let send = () => {};
  const sent = new Promise<void>((resolve) => { send = resolve; });
  return { sent, send };
}
// The worker that writes the PDF: there from the first page drawn to the last.
const isPdfWriter = (worker: { url: () => string }) => worker.url().includes("image-pdf.worker");
const drawingStarted = (page: Page) => page.waitForEvent("worker", { predicate: isPdfWriter, timeout: 60_000 });

// The proposal in At a glance on its event's page.
const onEvent = (page: Page) => glanceTile(page, "proposal").getByRole("link", { name: "Gala proposal" });
async function openFromEvent(page: Page) {
  await onEvent(page).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${ids.proposal}$`));
}

test("nothing blocks the page for long while its Word file is drawn, and every page of it is there", async ({ page }) => {
  test.setTimeout(150_000);
  await page.addInitScript(() => {
    const tasks: { start: number; length: number }[] = [];
    (window as unknown as { longTasks: typeof tasks }).longTasks = tasks;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push({ start: Math.round(entry.startTime), length: Math.round(entry.duration) });
    }).observe({ type: "longtask" });
  });
  const file = held();
  const asked = await seed(page, undefined, file.sent);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(onEvent(page)).toBeVisible();
  await openFromEvent(page);
  await expect(noteText(notesCard(page), "Proposal notes")).toHaveText("Swap the soup");
  await showDocument(page);
  await expect.poll(() => asked.length).toBe(1);
  // The page is there; from here on it is the document's work.
  const shown = await page.evaluate(() => performance.now());
  file.send();
  await allDrawn(page);
  const blocks = await page.evaluate((since) => (window as unknown as { longTasks: { start: number; length: number }[] }).longTasks.filter(({ start }) => start >= since), shown);
  expect(blocks.filter(({ length }) => length > 200), JSON.stringify(blocks)).toEqual([]);

  await expect(card(page).getByTestId("document-pages")).toHaveText(`Page 1 of ${LONG_PROPOSAL_PAGES}`);
  // Each page is drawn from its header to its footer, its prices at their tab stop
  // and nothing past the margin.
  const ink = await pages(page).evaluateAll((canvases) => (canvases as HTMLCanvasElement[]).map((canvas) => {
    const dark = (left: number, top: number, right: number, bottom: number) => {
      const [x, y] = [Math.round(left * canvas.width), Math.round(top * canvas.height)];
      const { data } = canvas.getContext("2d")!.getImageData(x, y, Math.round(right * canvas.width) - x, Math.round(bottom * canvas.height) - y);
      let count = 0;
      for (let at = 0; at < data.length; at += 4) if (data[at] + data[at + 1] + data[at + 2] < 384) count += 1;
      return count > 0;
    };
    return { quarters: [0, 0.25, 0.5, 0.75].map((from) => dark(0, from, 1, from + 0.25)), prices: dark(0.8, 0.25, 0.855, 0.4), margin: dark(0.9, 0, 1, 1) };
  }));
  expect(ink).toEqual(Array.from({ length: LONG_PROPOSAL_PAGES }, () => ({ quarters: [true, true, true, true], prices: true, margin: false })));
  // Nothing is asked for but the stored file, once.
  expect(asked).toHaveLength(1);
});

test("leaving while the document is drawn opens the other page at once and stops the work", async ({ page }) => {
  test.setTimeout(120_000);
  await seed(page);
  const started = drawingStarted(page);
  await page.goto(`/#/proposals/${ids.proposal}`);
  await showDocument(page);
  await started;
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Dashboard" }).click();
  await expect(page.getByRole("heading", { name: "Gala proposal", level: 1 })).toHaveCount(0, { timeout: 2_000 });
  await expect(page).not.toHaveURL(/#\/proposals\//);
  await expect.poll(() => page.workers().filter(isPdfWriter).length).toBe(0);
});

test("a note typed and a menu opened while the document is drawn work and stay", async ({ page }) => {
  test.setTimeout(150_000);
  const file = held();
  await seed(page, undefined, file.sent);
  // Slowly enough to do both before the document is there.
  const session = await page.context().newCDPSession(page);
  const started = drawingStarted(page);
  await page.goto(`/#/proposals/${ids.proposal}`);
  await expect(noteText(notesCard(page), "Proposal notes")).toHaveText("Swap the soup");
  await showDocument(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  file.send();
  await started;
  await typeNote(page, notesCard(page), "Proposal notes", " for a salad");
  const more = page.locator('[data-page-header="proposals.detail"]').getByRole("combobox", { name: "More", exact: true });
  await more.click();
  const menu = page.getByRole("option", { name: "Upload New Version" });
  await expect(menu).toBeVisible();
  await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await allDrawn(page);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(noteText(notesCard(page), "Proposal notes")).toHaveText("Swap the soup for a salad");
});

test("a Word file that can't be read says why, with Try again, and the other cards work", async ({ page }) => {
  test.setTimeout(120_000);
  let damaged = true;
  await seed(page, () => (damaged ? Buffer.from("not a Word file") : word));
  await page.goto(`/#/proposals/${ids.proposal}`);
  await showDocument(page);
  await expect(card(page).getByText("This Word file can't be read. It may be damaged, or not be a Word file.")).toBeVisible({ timeout: 30_000 });
  await typeNote(page, notesCard(page), "Proposal notes", " for a salad");
  damaged = false;
  await card(page).getByRole("button", { name: "Try again", exact: true }).click();
  await allDrawn(page);
  await expect(card(page).getByRole("button", { name: "Try again", exact: true })).toHaveCount(0);
});
