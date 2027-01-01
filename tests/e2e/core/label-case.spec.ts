import type { Locator, Page } from "@playwright/test";
import { test, expect } from "../auth-fixture";
import { browserDb, seedLeads, seedRecords } from "../database";
import { choose } from "../dropdown";
import { glanceTile } from "../event-page";
import { fallGala, juniper, lead } from "../fixtures";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { scanLabels, sentenceShape, startCase } from "../../../scripts/label-case.mjs";

// Labels are in Start Case on the main pages and in a dialog opened from each:
// headings, titles, buttons, tabs, sidebar links, column headers, field labels
// and chips capitalise every word but the small ones, while hints, messages and
// empty-state text read as sentences. With the page editor open every built-in
// wording on the page carries its key, so each is checked against what the
// label check (scripts/label-case.mjs) says it is. Nothing wraps or crowds at
// 1280×800 with the editor open, and no header button or tab wraps at 390 px.
// Invented data only.
const desktop = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };
const inquiry = lead({ name: "Maya Ortiz", email: "maya@example.com", eventName: "Ortiz wedding" });

// The built-in wording by key: whether it is a label, and its words. A text
// with a value, an entity or an escape in it is not compared as written.
type Wording = { label: boolean; text: string };
let known: Map<string, Wording> | undefined;
let sentences: Set<string> | undefined;
function wording() {
  if (!known || !sentences) {
    known = new Map();
    sentences = new Set();
    for (const site of scanLabels(".")) {
      if (site.role !== "label") sentences.add(site.text);
      if (!site.id || /[{&\\]/.test(site.raw)) continue;
      if (!known.has(site.id) || site.role === "label") known.set(site.id, { label: site.role === "label", text: site.text });
    }
  }
  return { known, sentences };
}

// What each element says, the most lines one run of its text takes, and
// whether it sits in a button or a tab. Elements that take no room are left out.
type Shown = { id: string; text: string; lines: number; control: boolean };
const read = (scope: Locator): Promise<Shown[]> =>
  scope.evaluateAll((elements) =>
    elements.flatMap((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let lines = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(node);
        const middles = [...range.getClientRects()].filter((rect) => rect.width > 1 && rect.height > 1).map((rect) => rect.top + rect.height / 2).sort((a, b) => a - b);
        lines = Math.max(lines, middles.filter((middle, index) => index === 0 || middle - middles[index - 1] > 10).length);
      }
      if (!lines) return [];
      return [{
        id: element.getAttribute("data-copy-id") ?? "",
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
        lines,
        control: Boolean(element.closest("button, [role='tab']")),
      }];
    }),
  );
const notStartCase = (texts: string[]) => texts.filter((text) => startCase(text) !== text);

type PageCase = {
  name: string;
  path: string;
  seed?: () => Promise<unknown>;
  dialog: string;
  open: (page: Page) => Promise<unknown>;
  // What shows once the page has its record; the page's header when left out.
  ready?: (page: Page) => Locator;
};
const pages: PageCase[] = [
  {
    name: "Dashboard", path: "/#/", dialog: "Add Cards",
    open: async (page) => {
      await page.getByRole("button", { name: "Customize", exact: true }).click();
      await page.getByRole("toolbar", { name: "Customize Dashboard" }).getByRole("button", { name: "Add Cards" }).click();
    },
  },
  { name: "Leads", path: "/#/leads", dialog: "New Lead", open: (page) => page.getByRole("button", { name: "New Lead", exact: true }).first().click() },
  {
    name: "a lead", path: `/#/leads/${inquiry.id}`, seed: () => seedLeads([inquiry]), dialog: "Draft an Email",
    ready: (page) => page.locator('[data-page-header="leads.detail"]').getByRole("button", { name: "Email", exact: true }),
    open: (page) => page.locator('[data-page-header="leads.detail"]').getByRole("button", { name: "Email", exact: true }).click(),
  },
  { name: "Events", path: "/#/events/overview", dialog: "New Event", open: (page) => page.getByRole("button", { name: "New Event", exact: true }).first().click() },
  {
    name: "an event", path: `/#/events/${fallGala().id}`, seed: () => seedRecords({ clients: [juniper()], events: [fallGala()] }), dialog: "Create Proposal",
    ready: (page) => glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" }),
    open: (page) => glanceTile(page, "proposal").getByRole("button", { name: "Create Proposal" }).click(),
  },
  { name: "Tasks", path: "/#/tasks", dialog: "New Task", open: (page) => page.getByRole("button", { name: "New Task", exact: true }).first().click() },
  { name: "Staffing", path: "/#/staff", dialog: "Keyboard Shortcuts", open: (page) => page.keyboard.press("?") },
  { name: "Company Settings", path: "/#/company-settings/staff", dialog: "Invite User", open: (page) => page.getByRole("button", { name: "Invite User", exact: true }).click() },
  { name: "Inventory", path: "/#/inventory", dialog: "New Item", open: (page) => page.getByRole("button", { name: "New Item", exact: true }).first().click() },
  { name: "Kitchen", path: "/#/recipes", dialog: "New Recipe", open: (page) => choose(page.getByRole("combobox", { name: "New", exact: true }), { label: "Recipe" }) },
  { name: "Settings", path: "/#/settings", dialog: "Keyboard Shortcuts", open: (page) => page.keyboard.press("?") },
];

for (const { name, path, seed, dialog, open, ready } of pages) {
  const loaded = ready ?? ((page: Page) => page.locator("[data-page-header]").first());
  test(`${name}: labels are in Start Case, sentences read as written, and nothing wraps or crowds`, async ({ page }) => {
    const { known, sentences } = wording();
    await seed?.();
    await page.setViewportSize(desktop);
    await page.goto(path);
    await expect(loaded(page)).toBeVisible();

    await test.step("the sidebar's links", async () => {
      // A link with a count beside its name is left out: only names are compared.
      const links = (await read(page.locator("nav.primary-nav a, nav.primary-nav button"))).filter((link) => /^[\p{L} &'-]+$/u.test(link.text));
      expect(links.length).toBeGreaterThanOrEqual(5);
      expect(notStartCase(links.map((link) => link.text))).toEqual([]);
      expect(links.filter((link) => link.lines > 1).map((link) => link.text)).toEqual([]);
    });

    await test.step("the page's wording, with the editor open", async () => {
      await startEditing(page);
      const shown = (await read(page.locator("#main-content span.live-copy[data-copy-id]"))).filter((one) => known.has(one.id));
      const labels = shown.filter((one) => known.get(one.id)!.label);
      expect(labels.length).toBeGreaterThanOrEqual(3);
      expect(notStartCase(labels.map((one) => one.text))).toEqual([]);
      // A hint, a message or an empty-state text reads as it is written.
      const changed = shown.filter((one) => !known.get(one.id)!.label && one.text !== known.get(one.id)!.text);
      expect(changed.map((one) => `${one.id}: ${one.text}`)).toEqual([]);
      // No button's or tab's label takes a second line, and the header's buttons keep their room.
      expect(labels.filter((one) => one.control && one.lines > 1).map((one) => one.text)).toEqual([]);
      const header = page.locator("[data-page-header]").first();
      const buttons = header.locator(".page-header-right:not(:empty)");
      await expectNoCrowding((await buttons.count()) ? buttons.first() : header);
      await cancelEditing(page);
    });

    await test.step(`the ${dialog} dialog`, async () => {
      await open(page);
      const box = page.getByRole("dialog", { name: dialog, exact: true });
      await expect(box).toBeVisible();
      // Its short buttons are labels; a longer one may hold a sentence or a record's own words.
      const buttons = (await read(box.locator("button:not([role='combobox'])")))
        .map((button) => button.text)
        .filter((text) => text && text.split(" ").length <= 4 && !/\d/.test(text) && !sentenceShape(text) && !sentences.has(text));
      expect(notStartCase(buttons)).toEqual([]);
      await page.keyboard.press("Escape");
    });

    await test.step("at 390 px", async () => {
      await page.setViewportSize(phone);
      await page.goto(path);
      await expect(page.locator("[data-page-header]").first()).toBeVisible();
      const controls = await read(page.locator("[data-page-header] button, [role='tab']"));
      expect(controls.filter((control) => control.lines > 1).map((control) => control.text)).toEqual([]);
    });
  });
}

// "a" stays lowercase inside a label; the word that comes first has its capital.
test("a small word is lowercase inside a label and capitalised when it comes first", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await page.setViewportSize(desktop);
  await page.goto(`/#/events/${fallGala().id}`);
  await expect(page.locator('section[aria-label="At a Glance"]').first()).toBeVisible();
  expect(startCase("at a glance")).toBe("At a Glance");
  expect(startCase("a glance at the day")).toBe("A Glance At the Day");
});

// Wording an Admin retyped is matched by its key and shown exactly as typed.
test("a label the Admin retyped shows exactly as typed", async ({ page }) => {
  await browserDb((db) => db.insert(s.uiCopy).values([
    { key: "leads.inbox.title", text: "incoming leads" },
    { key: "leads.inbox.new-lead", text: "add a lead by hand" },
  ]));
  await page.setViewportSize(desktop);
  await page.goto("/#/leads");
  await expect(page.locator('[data-page-header="leads.inbox"] h1')).toHaveText("incoming leads");
  await expect(page.getByRole("button", { name: "add a lead by hand", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "New Lead", exact: true })).toHaveCount(0);
});
