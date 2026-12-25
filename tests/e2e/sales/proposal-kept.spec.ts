import { eq } from "drizzle-orm";
import { watchOnceLoaded } from "../loading";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { proposals, proposalVersions } from "../../../worker/db/schema";
import { ensureBaseTemplates } from "../../../worker/records/settings/document-templates";
import { DOCX_TYPE, PDF_TYPE } from "../../../shared/proposals";
import { pdfProposal } from "../../fixtures/proposals/synthetic-pdf-proposal";
import { syntheticProposalTemplate } from "../../fixtures/proposals/synthetic-proposal-template";
import { expect, signInHere, test, type Page } from "../auth-fixture";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { personOf } from "../notes-card";
import { fakeRealtime } from "../realtime";

// The last two proposals opened stay loaded, page and document. Counted from
// outside: the files a page asks the storage for, and the workers started to write
// a PDF (a Word file) and to read one (every drawing of its pages). E2E has no file
// storage: the signed links are answered here.

type Letter = "A" | "B" | "C";
const id = (letter: Letter) => ({ A: "f0000000-0000-4000-8000-0000000010a7", B: "f0000000-0000-4000-8000-0000000010b7", C: "f0000000-0000-4000-8000-0000000010c7" })[letter];
const version = (letter: Letter) => id(letter).replace("f0000000", "a0000000");
const title = (letter: Letter) => `Sample proposal ${letter}`;
const cors = { "Access-Control-Allow-Origin": "*" };
const card = (page: Page) => page.locator('#main-content [data-block-id="document"]');
const pages = (page: Page) => card(page).locator("canvas.proposal-pdf-page");

async function pdfOf(count: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let index = 0; index < count; index += 1) doc.addPage([612, 792]).drawText(`Sample page ${index + 1}`, { x: 72, y: 700, size: 24, font });
  return Buffer.from(await doc.save());
}

// Three proposals of one lead, each with as many pages as its place: A has 1, B 2
// and C 3. `first` is A's file when it is another one.
async function seed(page: Page, first?: { bytes: Buffer; type: string }) {
  const files = new Map<string, { bytes: Buffer; type: string }>();
  await seedRecords({ clients: [juniper()], events: [{ ...fallGala(), guestCount: 45 }] });
  for (const [index, letter] of (["A", "B", "C"] as const).entries()) {
    const file = (letter === "A" && first) || { bytes: await pdfOf(index + 1), type: PDF_TYPE };
    const word = file.type === DOCX_TYPE;
    const key = `proposal/${id(letter)}/${version(letter)}/proposal.${word ? "docx" : "pdf"}`;
    files.set(key, file);
    await browserDb(async (db) => {
      await db.insert(proposals).values({ id: id(letter), leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: title(letter) });
      const stored = { key, fileName: `${letter}.${word ? "docx" : "pdf"}`, contentType: file.type, size: file.bytes.length };
      await db.insert(proposalVersions).values({ id: version(letter), proposalId: id(letter), number: 1, status: "ready", completedAt: new Date(), ...(word ? { docx: stored } : { pdf: stored }) });
      await db.update(proposals).set({ currentVersionId: version(letter) }).where(eq(proposals.id, id(letter)));
    });
  }
  const keyOf = (address: string) => new URL(address).pathname.replace(/^.*\/(?=proposal\/)/, "");
  const asked: string[] = [];
  await page.route(/\.storage\.supabase\.co\//, (route) => {
    const key = keyOf(route.request().url());
    if (route.request().method() === "PUT") {
      files.set(key, { bytes: route.request().postDataBuffer() ?? Buffer.alloc(0), type: PDF_TYPE });
      return route.fulfill({ status: 200, headers: cors });
    }
    asked.push(key);
    const file = files.get(key)!;
    return route.fulfill({ body: file.bytes, contentType: file.type, headers: cors });
  });
  let workers = 0;
  page.on("worker", (worker) => { if (/pdf\.worker/.test(worker.url())) workers += 1; });
  return {
    files,
    asked,
    // How often each proposal's file was loaded, and how many times anything was drawn.
    loads: () => (["A", "B", "C"] as const).map((letter) => asked.filter((key) => key.startsWith(`proposal/${id(letter)}/`)).length).join(" "),
    workers: () => workers,
  };
}

// Goes there inside the app, which stays loaded.
async function open(page: Page, letter: Letter, count = { A: 1, B: 2, C: 3 }[letter]) {
  await page.goto(`/#/proposals/${id(letter)}`);
  await expect(page.getByRole("heading", { name: title(letter), level: 1 })).toBeVisible();
  await card(page).getByLabel("Proposal PDF").scrollIntoViewIfNeeded();
  await expect(pages(page)).toHaveCount(count, { timeout: 60_000 });
  await expect(card(page).getByLabel("Proposal PDF")).toHaveAttribute("aria-busy", "false");
}
// Somewhere else in the app, until nothing there is loading.
async function leave(page: Page) {
  await page.goto("/#/profile");
  await expect(page.getByRole("main").getByRole("button", { name: "Sign Out", exact: true })).toBeVisible();
  await expect(page.locator("#main-content [data-loading]")).toHaveCount(0);
}
// Notes every loading state of a proposal page or its document from now on.
async function watchLoading(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { loadingSeen: string[] }).loadingSeen = seen;
    new MutationObserver(() => {
      for (const node of document.querySelectorAll('#main-content [data-placeholder="record"], #main-content [data-block-id="document"] [data-loading]')) seen.push(node.outerHTML.slice(0, 120));
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { loadingSeen: string[] }).loadingSeen);
}

test("a proposal opened again shows at once, its Word file not drawn a second time", async ({ page }) => {
  test.setTimeout(120_000);
  const word = Buffer.from(syntheticProposalTemplate());
  // Connected, or the app would load everything again every 30 seconds, and the
  // page would wait for the new copy of the proposal on the way back.
  const live = await fakeRealtime(page);
  const { loads, workers } = await seed(page, { bytes: word, type: DOCX_TYPE });
  await open(page, "A", 2);
  await live.connected();
  // One worker wrote the PDF, one read it.
  expect([loads(), workers()]).toEqual(["1 0 0", 2]);
  await leave(page);
  const loading = await watchOnceLoaded(page, watchLoading);
  await open(page, "A", 2);
  await expect(card(page).getByTestId("document-pages")).toHaveText("Page 1 of 2");
  await expect(card(page).getByRole("link", { name: "Open PDF", exact: true })).toHaveAttribute("href", /^blob:/);
  expect(await loading()).toEqual([]);
  expect([loads(), workers()]).toEqual(["1 0 0", 2]);
});

test("the last two stay loaded, and opening a third lets the one opened first go", async ({ page }) => {
  const live = await fakeRealtime(page);
  const { loads, workers } = await seed(page);
  await open(page, "A");
  await live.connected();
  await open(page, "B");
  await open(page, "C");
  expect([loads(), workers()]).toEqual(["1 1 1", 3]);
  const loading = await watchOnceLoaded(page, watchLoading);
  await open(page, "B");
  expect(await loading()).toEqual([]);
  expect([loads(), workers()]).toEqual(["1 1 1", 3]);
  await open(page, "A");
  expect([loads(), workers()]).toEqual(["2 1 1", 4]);
});

test("looking at a proposal again doesn't keep it longer", async ({ page }) => {
  const { loads } = await seed(page);
  await open(page, "A");
  await open(page, "B");
  await open(page, "A");
  await open(page, "C");
  expect(loads()).toBe("1 1 1");
  // A was opened first, so it has gone; B is still there.
  await open(page, "B");
  expect(loads()).toBe("1 1 1");
  await open(page, "A");
  expect(loads()).toBe("2 1 1");
});

test("a version saved in the editor shows on the page, not the one kept", async ({ page, isMobile }) => {
  test.skip(isMobile, "The structured editor is checked on desktop.");
  test.setTimeout(120_000);
  const { asked, files } = await seed(page, { bytes: Buffer.from(await pdfProposal("$6,000.00")), type: PDF_TYPE });
  await browserDb(ensureBaseTemplates);
  await open(page, "A", 2);
  await card(page).getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Imported from A.pdf." })).toBeVisible();
  await page.getByRole("button", { name: "Save As New Version" }).click();
  await expect(page).toHaveURL(new RegExp(`#/proposals/${id("A")}$`), { timeout: 30_000 });
  const [saved] = await browserDb((db) => db.select({ id: proposals.currentVersionId }).from(proposals).where(eq(proposals.id, id("A"))));
  expect(saved.id).not.toBe(version("A"));
  const key = `proposal/${id("A")}/${saved.id}/proposal.pdf`;
  await open(page, "A", (await PDFDocument.load(files.get(key)!.bytes)).getPageCount());
  // The editor read the imported PDF once more; the page asks for the new one only.
  expect(asked.at(-1)).toBe(key);
  expect(asked.filter((each) => each === key)).toHaveLength(1);
});

test("someone else's new version shows when the proposal is opened again", async ({ page }) => {
  const { files, loads } = await seed(page);
  await open(page, "A");
  await leave(page);
  const next = "a0000000-0000-4000-8000-0000000010d7";
  const bytes = await pdfOf(4);
  const key = `proposal/${id("A")}/${next}/proposal.pdf`;
  files.set(key, { bytes, type: PDF_TYPE });
  await browserDb(async (db) => {
    await db.insert(proposalVersions).values({ id: next, proposalId: id("A"), number: 2, status: "ready", completedAt: new Date(), pdf: { key, fileName: "A2.pdf", contentType: PDF_TYPE, size: bytes.length } });
    await db.update(proposals).set({ currentVersionId: next }).where(eq(proposals.id, id("A")));
  });
  // E2E has no live connection, so the app catches up as it does when it is shown again.
  const followed = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/proposals/${id("A")}` && response.ok());
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await followed;
  await open(page, "A", 4);
  await expect(card(page).getByTestId("document-pages")).toHaveText("Page 1 of 4");
  expect(loads()).toBe("2 0 0");
});

test("after signing out, the next person's proposal loads from the start", async ({ page }) => {
  const { loads, workers } = await seed(page);
  await open(page, "A");
  await leave(page);
  await page.evaluate(() => { (window as unknown as { sameTab: boolean }).sameTab = true; });
  await page.getByRole("main").getByRole("button", { name: "Sign Out", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sign in to Flowbase" })).toBeVisible();
  const manager = personOf("sales_manager");
  await signInHere(page, manager.id);
  await expect(page.getByRole("heading", { name: manager.name })).toBeVisible();
  await open(page, "A");
  expect(await page.evaluate(() => (window as unknown as { sameTab?: boolean }).sameTab)).toBe(true);
  expect([loads(), workers()]).toEqual(["2 0 0", 2]);
});
