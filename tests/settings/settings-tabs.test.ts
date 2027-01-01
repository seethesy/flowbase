import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addedRecordsCards, companySettingsLink, companySettingsViews, developerLink, developerViews, movedSettingsAddress, recordsTabs, settingsAddress, settingsCardLink } from "../../shared/settings-tabs";
import { settingsFieldCards } from "../../shared/layout";
import { developerGroup } from "../../src/app/navigation";
import manifest from "../../shared/generated/live-edit-keys.json";

// Company settings › Records split into Lists, Events, Inventory and Imports.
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

  it("links a card to the tab that holds it", () => {
    expect(settingsCardLink("locations")).toBe("/company-settings/inventory");
    expect(settingsCardLink("event-cards")).toBe("/company-settings/events");
    expect(settingsCardLink("unknown")).toBe("/company-settings/lists");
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

describe("old Settings addresses", () => {
  it("opens every company view under Company settings", () => {
    expect(companySettingsViews).toHaveLength(10);
    for (const view of companySettingsViews) expect(settingsAddress(`?view=${view}`), view).toBe(`/company-settings/${view}`);
  });

  it("keeps the sub-tab and any other parameter", () => {
    expect(settingsAddress("?view=events&tab=automatic-tasks")).toBe(companySettingsLink("events", "automatic-tasks"));
    expect(settingsAddress("?view=connections&tab=usage")).toBe("/developer/connections?tab=usage");
    expect(settingsAddress("?view=company&tab=defaults")).toBe("/company-settings/company?tab=defaults");
    expect(settingsAddress("?view=templates&from=help")).toBe("/company-settings/templates?from=help");
    // Someone whose own templates were there.
    expect(settingsAddress("?view=templates&from=help", true)).toBe("/settings?from=help&tab=templates");
  });

  it("opens personal settings for the notifications view and Company's former Notifications sub-tab", () => {
    expect(settingsAddress("?view=notifications")).toBe("/settings");
    expect(settingsAddress("?view=company&tab=notifications")).toBe("/settings");
    expect(settingsAddress("?view=notifications&google=connected")).toBe("/settings?google=connected");
  });

  it("opens Lists for the records view, or the tab holding the card it names", () => {
    expect(settingsAddress("?view=records")).toBe("/company-settings/lists");
    expect(settingsAddress("?view=records&card=imports")).toBe("/company-settings/imports");
    expect(settingsAddress("?view=records&card=drink-packages")).toBe("/kitchen/packages");
    expect(settingsAddress("?view=inventory&card=drink-packages")).toBe("/kitchen/packages");
    expect(settingsAddress("?view=records&card=unknown")).toBe("/company-settings/lists");
  });

  it("leaves Settings' own address alone and opens it for a view there is none of", () => {
    expect(settingsAddress("")).toBeNull();
    expect(settingsAddress("?google=failed")).toBeNull();
    expect(settingsAddress("?view=nothing-here")).toBe("/settings");
  });
});

describe("Developer's addresses", () => {
  it("gives each tab its own, in the order the tabs show", () => {
    expect(developerViews.map((view) => developerLink(view))).toEqual(["/developer/roles", "/developer/analytics", "/developer/connections"]);
    expect(developerViews.map((view) => developerLink(view))).toEqual(developerGroup.tabs.map((tab) => tab.to));
    expect(developerLink("connections", "status")).toBe("/developer/connections?tab=status");
  });

  // Every tab and sub-tab name an old link can hold, and where it opens.
  it.each([
    ["connections", "", "/developer/connections"],
    ["connections", "?tab=integrations", "/developer/connections?tab=integrations"],
    ["connections", "?tab=status", "/developer/connections?tab=status"],
    ["connections", "?tab=collector", "/developer/connections?tab=collector"],
    ["connections", "?tab=sms", "/developer/connections?tab=sms"],
    ["connections", "?tab=usage&from=help", "/developer/connections?tab=usage&from=help"],
    ["analytics", "", "/developer/analytics"],
  ])("opens %s%s of Company Settings and of the older Settings page there", (view, search, to) => {
    expect(movedSettingsAddress(view, search)).toBe(to);
    expect(settingsAddress(`?view=${view}${search.replace("?", "&")}`)).toBe(to);
  });

  it("leaves Company settings' own tabs where they are", () => {
    for (const view of [...companySettingsViews, "nothing-here", undefined]) expect(movedSettingsAddress(view, "?tab=sms"), view).toBeNull();
  });

  it("opens Roles & Access and Navigation for Staff's old sub-tabs", () => {
    expect(movedSettingsAddress("staff", "?tab=roles")).toBe("/developer/roles");
    expect(movedSettingsAddress("staff", "?tab=navigation")).toBe("/company-settings/navigation");
    expect(movedSettingsAddress("staff", "?tab=people")).toBeNull();
  });

  it("keeps each tab's page keys, so its saved layouts still apply", () => {
    const layout = (manifest as { layout: Record<string, unknown> }).layout;
    for (const key of ["settings.roles", "settings.analytics", "settings.connections", "settings.operations", "settings.collector", "settings.sms-outbox", "settings.usage"])
      expect(layout[key], key).toBeDefined();
  });
});
