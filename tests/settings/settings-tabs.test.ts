import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addedRecordsCards, recordsTabs, settingsCardLink, settingsView } from "../../shared/settings-tabs";
import { settingsFieldCards } from "../../shared/layout";
import manifest from "../../shared/generated/live-edit-keys.json";

// Settings › Records split into Lists, Events, Inventory and Imports.
const recordsCards = ["categories", "cost-categories", "event-cards", "fields", "imports", "lists", "locations", "pull-list-buffer", "ratio-defaults"];

describe("Records tabs", () => {
  it("puts every Records card on exactly one tab", () => {
    const placed = recordsTabs.flatMap((tab) => tab.blocks);
    expect([...placed].sort()).toEqual(recordsCards);
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("holds the expected cards on each tab", () => {
    expect(Object.fromEntries(recordsTabs.map((tab) => [tab.view, [...tab.blocks].sort()]))).toEqual({
      lists: ["lists"],
      events: ["cost-categories", "event-cards", "fields"],
      inventory: ["categories", "locations", "pull-list-buffer", "ratio-defaults"],
      imports: ["imports"],
    });
  });

  it("matches the blocks each tab's code renders", () => {
    const layout = (manifest as { layout: Record<string, { blocks: string[] }> }).layout;
    expect(layout["settings.records"]).toBeUndefined();
    for (const tab of recordsTabs) expect([...layout[tab.pageKey].blocks].sort(), tab.pageKey).toEqual([...tab.blocks].sort());
    expect(settingsFieldCards["settings.inventory"]).toEqual(["ratio-defaults", "pull-list-buffer"]);
  });

  it("opens Lists for ?view=records and a card's tab for its link", () => {
    expect(settingsView("records")).toBe("lists");
    expect(settingsView("records", "imports")).toBe("imports");
    expect(settingsView("records", "event-cards")).toBe("events");
    expect(settingsView("records", "unknown")).toBe("lists");
    expect(settingsView("staff", "imports")).toBe("staff");
    expect(settingsView(null)).toBeNull();
    expect(settingsCardLink("locations")).toBe("/settings?view=inventory");
    expect(settingsCardLink("drink-packages")).toBe("/kitchen/packages");
  });

  // Compare the split with today’s tabs after moving drink packages to Kitchen.
  it("is the mapping migration 0136 carries saved layouts over with", () => {
    const sql = readFileSync("drizzle/0136_flow_626_settings_tabs.sql", "utf8");
    const arrays = (text: string) => [...text.matchAll(/ARRAY\[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((v) => v[1]));
    for (const tab of recordsTabs) {
      const row = sql.split("\n").find((line) => line.trim().startsWith(`('${tab.pageKey}'`));
      expect(row, tab.pageKey).toBeDefined();
      expect(arrays(row!).map((ids) => ids.filter((id) => id !== "drink-packages")), tab.pageKey).toEqual([tab.blocks.filter((block) => !addedRecordsCards.includes(block)), [...tab.fieldCards], [...tab.tables]]);
    }
  });
});
