import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { builtinCards, layoutTables, recordPages, settingsFieldCards } from "../../shared/layout";
import { blockFixedReason, blockPartKind, blockParts, fixedBlocks, fixedReasons, fixedTables, partBlocks, partKinds } from "../../shared/layout-editability";
import manifest from "../../shared/generated/live-edit-keys.json";

// FLOW-392: every block on a page grid is editable in live edit (a built-in
// card, a field card, or layout-aware tables) or says why it isn't, and every
// DataTable on a routed page offers Columns or is listed with a reason.
// FLOW-530 to 532: every other built-in card is a card of parts. FLOW-710: no
// block is fixed since the placeholder page went.

type Manifest = Record<string, { blocks: string[]; fieldCards: string[] }>;
const pages = manifest.layout as Manifest;

// The blocks that are neither editable nor listed as fixed with a reason.
function unlistedBlocks(layout: Manifest): string[] {
  return Object.entries(layout).flatMap(([pageKey, page]) =>
    page.blocks
      .map((block) => `${pageKey}/${block}`)
      .filter((key) => {
        const block = key.slice(pageKey.length + 1);
        const parts = blockParts[key];
        const editable =
          key in builtinCards ||
          page.fieldCards.includes(block) ||
          Boolean(parts && (parts.tables ?? []).every((table) => table in layoutTables) &&
            (parts.fieldCards ?? []).every((card) => page.fieldCards.includes(card) || recordPages[pageKey]?.fieldCards.includes(card) || settingsFieldCards[pageKey]?.includes(card)));
        return !editable && !(key in partBlocks) && !(key in fixedBlocks);
      }),
  );
}

// Every DataTable's layout key in src: its tableKey, else its copyKey; a
// dynamic key names its literal prefix. TaskTable passes its copyKey through.
function dataTableKeys(): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith(".tsx")) files.push(path);
    }
  };
  walk("src");
  const keys = new Set<string>();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/<(DataTable|TaskTable)\b([\s\S]*?)(?:\/>|>)/g)) {
      const props = match[2];
      const key = /tableKey="([^"]+)"/.exec(props)?.[1] ?? /copyKey="([^"]+)"/.exec(props)?.[1];
      const prefix = /(?:tableKey|copyKey)=\{`([^`$]+)\$\{/.exec(props)?.[1];
      if (key) keys.add(key);
      else if (prefix) for (const table of Object.keys(layoutTables).filter((name) => name.startsWith(prefix))) keys.add(table);
    }
  }
  return [...keys].sort();
}

describe("live-edit editability coverage (FLOW-392)", () => {
  it("registers every Settings form and record table as editable (FLOW-474/476)", () => {
    for (const [page, block, card] of [
      ["settings.company", "company", "company"], ["settings.defaults", "defaults", "defaults"],
      ["settings.sms", "sms-settings", "sms-settings"], ["settings.staff", "invite", "invite"],
      ["settings.inventory", "ratio-defaults", "ratio-defaults"],
    ]) {
      expect(blockParts[`${page}/${block}`]?.fieldCards).toContain(card);
      expect(fixedBlocks[`${page}/${block}`]).toBeUndefined();
    }
    for (const [page, block, table] of [
      ["settings.staff", "staff-access", "settings.staff-access"],
      ["settings.inventory", "locations", "settings.locations"],
      ["settings.inventory", "categories", "settings.categories"],
      ["settings.imports", "imports", "settings.import-log"],
      ["settings.history", "deleted-records", "settings.deleted-records"],
      ["settings.history", "history", "settings.settings-history"],
    ]) {
      expect(blockParts[`${page}/${block}`]?.tables).toContain(table);
      expect(layoutTables[table]?.source).toBeTruthy();
      expect(fixedBlocks[`${page}/${block}`]).toBeUndefined();
    }
    for (const [pageKey, page] of Object.entries(pages).filter(([key]) => key.startsWith("settings.")))
      for (const block of page.blocks)
        expect(Boolean(partBlocks[`${pageKey}/${block}`] || blockParts[`${pageKey}/${block}`]), `${pageKey}/${block}`).toBe(true);
  });
  it("lists every block on a page grid as editable or fixed with a reason (AC1, AC3)", () => {
    expect(unlistedBlocks(pages)).toEqual([]);
  });

  it("fails for a new block that is neither editable nor listed (AC4)", () => {
    expect(unlistedBlocks({ ...pages, "dashboard.home": { blocks: [...pages["dashboard.home"].blocks, "new-card"], fieldCards: [] } }))
      .toEqual(["dashboard.home/new-card"]);
  });

  it("keeps no stale or contradictory entries", () => {
    const known = new Set(Object.entries(pages).flatMap(([pageKey, page]) => page.blocks.map((block) => `${pageKey}/${block}`)));
    for (const key of [...Object.keys(fixedBlocks), ...Object.keys(partBlocks), ...Object.keys(blockParts)]) expect(known.has(key), key).toBe(true);
    for (const key of [...Object.keys(fixedBlocks), ...Object.keys(partBlocks)]) {
      expect(key in builtinCards, key).toBe(false);
      expect(key in blockParts, key).toBe(false);
    }
    for (const key of Object.keys(fixedBlocks)) expect(fixedReasons[fixedBlocks[key]], key).toBeTruthy();
    for (const key of Object.keys(partBlocks)) {
      expect(key in fixedBlocks, key).toBe(false);
      expect(partKinds[partBlocks[key]], key).toBeTruthy();
    }
    for (const parts of Object.values(blockParts)) for (const table of parts.tables ?? []) expect(table in layoutTables, table).toBe(true);
  });

  it("gives every DataTable Columns in live edit, or a reason (AC2)", () => {
    const keys = dataTableKeys();
    expect(keys.length).toBeGreaterThan(20);
    expect(keys.filter((key) => !(key in layoutTables) && !(key in fixedTables))).toEqual([]);
  });

  it("makes the record-list cards on the dashboard, an event and a client editable (AC1, AC5)", () => {
    for (const key of ["dashboard.home/my-leads", "dashboard.home/my-tasks", "dashboard.home/all-tasks", "dashboard.home/upcoming-events",
      "dashboard.home/working-staff", "clients.detail/events", "events.operations/tasks", "events.detail/proposal"])
      expect(key in builtinCards, key).toBe(true);
    expect(blockParts["calendar.page/events"].tables).toEqual(["events.event-table"]);
    expect(blockParts["sales.pipeline/lead-table"].tables).toEqual(["leads.inbox.table"]);
  });

  it("no card says its content can't be changed (FLOW-532 AC3)", () => {
    expect(blockFixedReason("clients.detail", "files")).toBeNull();
    expect(blockFixedReason("dashboard.home", "my-leads")).toBeNull();
    expect(blockFixedReason("not-found.page", "content")).toBeNull();
    for (const reason of Object.values(fixedReasons) as string[]) expect(reason).not.toMatch(/can't be changed here/);
  });

  it("holds no block in fixedBlocks; any block added there fails (FLOW-532 AC3, FLOW-710)", () => {
    expect(Object.keys(fixedBlocks)).toEqual([]);
    expect(Object.keys(fixedReasons)).toEqual([]);
  });

  it("makes Help & resources and Page not found cards of parts (FLOW-710)", () => {
    for (const key of ["help.page/how-to", "help.page/contact", "help.page/shortcuts", "not-found.page/content"])
      expect(partBlocks[key], key).toBeTruthy();
  });

  it("makes the Settings, list, library and report cards cards of parts (FLOW-530 AC3)", () => {
    for (const key of ["settings.notifications/email-settings", "settings.roles/roles", "settings.events/event-cards", "settings.lists/lists",
      "settings.history/roles", "settings.usage/limits", "settings.collector/sites", "settings.operations/receipts", "notifications.settings/preferences",
      "imports.detail/columns", "imports.files/files", "documents.detail/preview",
      "reports.operations/leads", "sales.reports/pipeline", "sales.tracker/table", "sales.time-tracking/time",
      "leads.dashboard/totals", "recipes.client-book/dishes",
      "proposals.library/files", "calendar.page/calendar", "production.overview/days",
      "kitchen.menus/menus", "inventory.order-lists/builder",
      "inventory.count/lines", "inventory.photos/gallery", "kitchen.photos/gallery", "marketing.photos/gallery"])
      expect(partBlocks[key], key).toBeTruthy();
  });

  it("makes the record pages' cards cards of parts (FLOW-531 AC3)", () => {
    for (const key of ["events.detail/event-notes", "events.operations/files", "events.operations/history", "events.operations/lead-assignment",
      "events.activity/history", "clients.detail/files", "venues.detail/floor-plans", "staff.detail/staff-notes", "tasks.detail/notes",
      "sops.detail/procedure", "recipes.detail/method", "inventory.detail/photos", "proposals.detail/document", "proposals.editor/document",
      "notes.doc/note", "notes.list/notes-list", "documents.overview/pinned-note", "staffing.schedule/pinned-note",
      "marketing.seo/notes", "marketing.socials/notes", "marketing.influencers/notes", "marketing.partners/notes", "marketing.events/notes",
      "marketing.orders/notes", "marketing.website/notes", "marketing.photos/notes"])
      expect(partBlocks[key], key).toBeTruthy();
    expect(blockPartKind("events.detail", "event-notes")).toBe("record");
    expect(blockPartKind("notes.doc", "note")).toBe("notes");
  });

  it("makes the BEO, closeout and payments cards cards of parts (FLOW-532 AC3)", () => {
    for (const key of ["events.detail/rental-pull-list", "events.detail/bar-pull-list", "events.operations/trucks",
      "events.beo/summary", "events.beo/timeline", "events.closeout/finish", "events.closeout/pull-list",
      "events.timeline/timeline", "events.trucks/assignments", "events.payments/summary", "events.payments/received",
      "inventory.detail/planning", "inventory.detail/stock", "calendar.page/calendar", "production.overview/days"])
      expect(partBlocks[key], key).toBeTruthy();
    expect(blockPartKind("clients.list", "no-such-card")).toBeNull();
  });
});
