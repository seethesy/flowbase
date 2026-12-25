import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { pageLoaded } from "../loading";
import * as s from "../../../worker/db/schema";
import { browserDb, leadIdOf, seedRecords } from "../database";
import { fallGala, juniper } from "../fixtures";
import { saveAndExit, select, startEditing, inspector, inspectorTab } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { editBlock, eventColumnsDoc, GAP, putLayout, row, rowsDoc, viewBlock } from "./page-grid-helpers";

// At a glance sits straight on the page: only its fields, never folded, one
// grid gap above the next row; and what a folded card says beside its title.
test.use({ openCards: false, viewport: { width: 1280, height: 800 } });

const KEY = "events.detail";
const proposalId = "f0000000-0000-4000-8000-000000000975";
const eventPath = `/#/events/${fallGala().id}`;
const glance = (page: Page) => page.locator("section.at-a-glance").first();
const all = (page: Page, name: "Collapse" | "Expand") => page.getByRole("button", { name, exact: true });

// What the facts row and everything around it, up to its cell, draws.
async function expectPlain(section: Locator) {
  await expect(section).toBeVisible();
  const drawn = await section.evaluate((element) => {
    const out: string[] = [];
    for (let at: HTMLElement | null = element as HTMLElement; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.backgroundColor !== "rgba(0, 0, 0, 0)" || style.borderTopWidth !== "0px" || style.boxShadow !== "none")
        out.push(`${at.className}: ${style.backgroundColor} ${style.borderTopWidth} ${style.boxShadow}`);
      if (at.dataset.blockId) return out;
    }
    return [...out, "no block around it"];
  });
  expect(drawn).toEqual([]);
  // The name is for screen readers only.
  const heading = (await section.getByRole("heading", { name: "At a Glance" }).boundingBox())!;
  expect(Math.max(heading.width, heading.height)).toBeLessThanOrEqual(1);
  await expect(section.page().getByRole("button", { name: /^(Fold|Unfold) At a Glance$/ })).toHaveCount(0);
}

// Px from the facts to the row under them.
const gapUnder = (section: Locator) => section.evaluate((element) => {
  const next = element.closest(".grid-row")!.nextElementSibling!;
  return next.getBoundingClientRect().top - element.getBoundingClientRect().bottom;
});

test("event, proposal and BEO pages show only the fields, one card gap above the next row", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const beo = await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId: leadIdOf(fallGala().id), clientId: juniper().id, title: "Gala proposal", stage: "p_creation" });
    const [made] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning();
    return made;
  });
  for (const path of [eventPath, `/#/proposals/${proposalId}`, `${eventPath}/beo/${beo.id}`])
    await test.step(path, async () => {
      await page.goto(path);
      await expect(glance(page).locator(".glance-tile").first()).toBeVisible();
      await expectPlain(glance(page));
      await expect.poll(() => gapUnder(glance(page)).then((gap) => Math.abs(gap - GAP))).toBeLessThanOrEqual(1);
    });
});

test("Collapse folds the other cards and leaves the facts showing", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(eventPath);
  await expect(page.getByRole("button", { name: "Fold Notes", exact: true })).toBeVisible();
  await pageLoaded(page);
  await all(page, "Collapse").click();
  await expect(page.getByRole("button", { name: "Unfold Staffing", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Unfold Notes", exact: true })).toBeVisible();
  await expect(glance(page).locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  await expectPlain(glance(page));
});

test("facts saved as starting collapsed open showing, and a page's card look doesn't reach them", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(eventPath);
  await expect(glance(page)).toBeVisible();
  const doc = eventColumnsDoc();
  const blocks = doc.blocks.map((block) => (block.id === "at-a-glance"
    ? { ...block, fold: { allowed: true, start: "collapsed", stamp: "s1" }, style: { background: "#ffeeaa", shadow: "large" } } : block));
  // Page defaults go on the document as it is stored, in the current version.
  const { layout } = (await putLayout(page, KEY, { ...doc, blocks })).body as { layout: object };
  expect((await putLayout(page, KEY, { ...layout, defaults: { preset: "outline", accent: "#a91e34", inside: "roomy" } })).status).toBe(200);
  await page.reload();
  await expect(glance(page).locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Lead", "Proposal", "BEO"]);
  await expectPlain(glance(page));
  await expect.poll(() => gapUnder(glance(page)).then((gap) => Math.abs(gap - GAP))).toBeLessThanOrEqual(1);
});

test("in the editor the facts can be selected, moved, hidden and their fields changed", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto(eventPath);
  await expect(glance(page)).toBeVisible();
  await startEditing(page);
  const frame = page.locator('.layout-block-frame[data-block-id="at-a-glance"]');
  const tools = await select(page, frame, "At a Glance");
  // Its name is on the selection outline only.
  await expect(frame.locator(".layout-block-tag")).toHaveText("At a Glance");
  for (const action of ["Move", "Hide"]) await expect(tools.getByRole("button", { name: `${action} At a Glance`, exact: true })).toBeEnabled();
  await expectNoCrowding(page.locator(".record-page-heading"));
  await expectNoCrowding(page.locator(".glance-tiles"));
  await inspectorTab(page, "Content");
  // It holds six fields, so one goes before another is added.
  await inspector(page).getByRole("button", { name: "Remove lead", exact: true }).click();
  await inspector(page).getByRole("checkbox", { name: "Guests", exact: true }).check();
  await expect(page.locator(".glance-tile small")).toHaveText(["Client", "Date", "Venue", "Proposal", "BEO", "Guests"]);
  // It never folds, so it has no Starts setting.
  const layout = await inspectorTab(page, "Layout");
  await expect(layout.getByRole("group", { name: "Starts" })).toHaveCount(0);
  // Space picks it up; one press down sets it under the cards' first row.
  await expect(frame).toHaveAttribute("aria-label", /^At a Glance, row 1/);
  await frame.focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(frame).toHaveAttribute("aria-label", /^At a Glance, row 2/);
  await select(page, frame, "At a Glance");
  await tools.getByRole("button", { name: "Hide At a Glance", exact: true }).click();
  await expect(frame).toHaveCount(0);
  await saveAndExit(page);
  await expect(glance(page)).toHaveCount(0);
});

const noteOrganizer = (id: string, y: number) => boxOrganizer(id, y, "note", "Door notes", { id: "note-box", kind: "note", noteTitle: "Door notes", text: "Bring the synthetic keys." });
const boxOrganizer = (id: string, y: number, kind: "card" | "note", title: string, box: object) => ({
  kind: "card", id, x: 0, y, w: 1, h: 1, style: { titleHidden: true },
  card: {
    title, organizer: kind, source: { type: "list", list: "events" }, limit: 1, filters: [],
    display: {
      type: "boxes",
      grid: { rows: [{ height: 120, cols: [10000], merges: [], stacks: [] }] },
      boxes: [{ x: 0, y: 0, w: 1, h: 1, ...box }],
    },
  },
});

test("a folded note says its first line; a folded card with no summary of its own shows only its title", async ({ page }) => {
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const doc = rowsDoc([row([10000], 2000), row([10000], 2000)], [
    noteOrganizer("synthetic-note", 0),
    boxOrganizer("synthetic-card", 1, "card", "Reminders", { id: "text-box", kind: "text", text: "Lock the synthetic van." }),
  ] as never);
  expect((await putLayout(page, "tasks.dashboard", doc)).status).toBe(200);
  await page.reload();
  const note = viewBlock(page, "tasks.dashboard", "synthetic-note");
  const card = viewBlock(page, "tasks.dashboard", "synthetic-card");
  await note.getByRole("button", { name: /^Fold / }).click();
  await expect(note.locator(".organizer-fold__title")).toHaveText("Door notes");
  await expect(note.locator(".organizer-fold__summary")).toHaveText("Bring the synthetic keys.");
  await card.getByRole("button", { name: "Fold Reminders", exact: true }).click();
  await expect(card.locator(".organizer-fold__title")).toHaveText("Reminders");
  await expect(card.locator(".organizer-fold__summary")).toHaveCount(0);
});

test("a table card and a note that start folded say their rows and first line, and fit with the editor open", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.goto("/#/tasks");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  const folded = { fold: { allowed: true, start: "collapsed", stamp: "s1" } };
  const doc = rowsDoc([row([10000], 2000), row([10000], 2000)], [
    { ...noteOrganizer("synthetic-note", 0), ...folded },
    {
      kind: "card", id: "synthetic-table", x: 0, y: 1, w: 1, h: 1, style: { titleHidden: true }, ...folded,
      card: { title: "Next Events", source: { type: "list", list: "events" }, limit: 5, filters: [], display: { type: "table", columns: [{ key: "title" }] } },
    },
  ] as never);
  expect((await putLayout(page, "tasks.dashboard", doc)).status).toBe(200);
  await page.reload();
  const summary = (id: string) => viewBlock(page, "tasks.dashboard", id).locator(".organizer-fold__summary");
  await expect(summary("synthetic-note")).toHaveText("Bring the synthetic keys.");
  await expect(summary("synthetic-table")).toHaveText("1 row");
  await startEditing(page);
  for (const id of ["synthetic-note", "synthetic-table"])
    await expectNoCrowding(editBlock(page, "tasks.dashboard", id).locator(".organizer-fold__head"));
});
