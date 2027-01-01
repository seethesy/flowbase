import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { companySettingsLink, companySettingsPages, companySettingsViews, developerLink, developerViews, movedSettingsAddress, movedSettingsPages, recordsTabs, settingsAddress, settingsCardLink, type CompanySettingsPageName } from "../../shared/settings-tabs";
import { settingsFieldCards } from "../../shared/layout";
import { developerGroup } from "../../src/app/navigation";
import manifest from "../../shared/generated/live-edit-keys.json";

// What was one Records page is Lists, Events and Inventory under Company
// Settings › Setup, and Developer › Imports.
const recordsCards = ["categories", "event-cards", "fields", "imports", "lists", "locations", "pull-list-buffer", "ratio-defaults"];

describe("Records tabs", () => {
  it("puts every Records card on exactly one tab", () => {
    const placed = recordsTabs.flatMap((tab) => tab.blocks);
    expect([...placed].sort()).toEqual(recordsCards);
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("holds the expected cards on each tab", () => {
    expect(Object.fromEntries(recordsTabs.map((tab) => [tab.view, [...tab.blocks].sort()]))).toEqual({
      lists: ["lists"],
      events: ["event-cards", "fields"],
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
    expect(settingsCardLink("locations")).toBe("/company-settings/setup?tab=inventory");
    expect(settingsCardLink("event-cards")).toBe("/company-settings/setup?tab=events");
    expect(settingsCardLink("imports")).toBe("/developer/imports");
    expect(settingsCardLink("unknown")).toBe("/company-settings/setup?tab=lists");
    // Cost categories are a list.
    expect(settingsCardLink("cost-categories")).toBe("/company-settings/setup?tab=lists");
    expect(settingsCardLink("drink-packages")).toBe("/kitchen/packages");
  });

  // Compare the split with today’s tabs after moving drink packages to Kitchen.
  it("is the mapping migration 0136 carries saved layouts over with", () => {
    const sql = readFileSync("drizzle/0136_flow_626_settings_tabs.sql", "utf8");
    const arrays = (text: string) => [...text.matchAll(/ARRAY\[([^\]]*)\]/g)].map((m) => [...m[1].matchAll(/'([^']+)'/g)].map((v) => v[1]));
    for (const tab of recordsTabs) {
      const row = sql.split("\n").find((line) => line.trim().startsWith(`('${tab.pageKey}'`));
      expect(row, tab.pageKey).toBeDefined();
      expect(arrays(row!).map((ids) => ids.filter((id) => id !== "drink-packages")), tab.pageKey).toEqual([[...tab.blocks], [...tab.fieldCards], [...tab.tables]]);
    }
  });
});

describe("Company Settings' pages", () => {
  it("gives every page one address, naming its sub-tab when its tab holds several", () => {
    expect(companySettingsPages).toEqual({
      company: ["company", "defaults", "sms", "templates"],
      staff: ["staff"],
      setup: ["lists", "events", "inventory", "compensation"],
      history: ["history"],
    });
    const pages = companySettingsViews.flatMap((view): readonly CompanySettingsPageName[] => companySettingsPages[view]);
    expect(Object.fromEntries(pages.map((page) => [page, companySettingsLink(page)]))).toEqual({
      company: "/company-settings/company",
      defaults: "/company-settings/company?tab=defaults",
      sms: "/company-settings/company?tab=sms",
      templates: "/company-settings/company?tab=templates",
      staff: "/company-settings/staff",
      lists: "/company-settings/setup?tab=lists",
      events: "/company-settings/setup?tab=events",
      inventory: "/company-settings/setup?tab=inventory",
      compensation: "/company-settings/setup?tab=compensation",
      history: "/company-settings/history",
    });
    expect(companySettingsLink("events", "automatic-tasks")).toBe("/company-settings/setup?tab=events&section=automatic-tasks");
  });
});

// Every tab, and tab and sub-tab, name an old link can hold, and where it opens:
// under /company-settings/<view>, and as /settings?view=<view>.
const oldTabs: [view: string, search: string, to: string][] = [
  ["analytics", "", "/developer/analytics"],
  ["compensation", "", "/company-settings/setup?tab=compensation"],
  ["connections", "", "/developer/connections"],
  ["connections", "?tab=integrations", "/developer/connections?tab=integrations"],
  ["connections", "?tab=status", "/developer/connections?tab=status"],
  ["connections", "?tab=collector", "/developer/connections?tab=collector"],
  ["connections", "?tab=sms", "/developer/connections?tab=sms"],
  ["connections", "?tab=usage&from=help", "/developer/connections?tab=usage&from=help"],
  ["events", "", "/company-settings/setup?tab=events"],
  ["events", "?tab=fields", "/company-settings/setup?tab=events"],
  ["events", "?tab=automatic-tasks", "/company-settings/setup?tab=events&section=automatic-tasks"],
  ["imports", "", "/developer/imports"],
  ["inventory", "", "/company-settings/setup?tab=inventory"],
  ["lists", "", "/company-settings/setup?tab=lists"],
  ["lists", "?list=venue-types", "/company-settings/setup?list=venue-types&tab=lists"],
  ["navigation", "", "/developer/navigation"],
  ["staff", "?tab=navigation", "/developer/navigation"],
  ["staff", "?tab=roles", "/developer/roles"],
  ["templates", "", "/company-settings/company?tab=templates"],
  ["templates", "?tab=templates", "/company-settings/company?tab=templates"],
  ["templates", "?tab=automated-emails", "/company-settings/company?tab=templates&section=automated-emails"],
  ["templates", "?template=abc", "/company-settings/company?template=abc&tab=templates"],
];
// The tabs that are where they were, with the sub-tab names they hold or held.
const keptTabs: [view: string, search: string][] = [
  ["company", ""],
  ["company", "?tab=company"],
  ["company", "?tab=defaults"],
  ["company", "?tab=sms"],
  ["staff", ""],
  ["staff", "?tab=people"],
  ["history", ""],
  ["setup", "?tab=events"],
];

describe("old Settings addresses", () => {
  it.each(oldTabs)("opens %s%s where the page is now", (view, search, to) => {
    expect(movedSettingsAddress(view, search)).toBe(to);
    expect(settingsAddress(`?view=${view}${search.replace("?", "&")}`)).toBe(to);
  });

  it("has an old address for every moved tab", () => {
    const named = oldTabs.map(([view, search]) => {
      const tab = new URLSearchParams(search).get("tab");
      return Object.hasOwn(movedSettingsPages, `${view}/${tab}`) ? `${view}/${tab}` : view;
    });
    expect([...new Set(named)].sort()).toEqual(Object.keys(movedSettingsPages).sort());
  });

  it.each(keptTabs)("leaves %s%s where it is", (view, search) => {
    expect(movedSettingsAddress(view, search)).toBeNull();
    expect(settingsAddress(`?view=${view}${search.replace("?", "&")}`)).toBe(`/company-settings/${view}${search}`);
  });

  it("opens a moved page once: no new address is an old one", () => {
    for (const to of Object.values(movedSettingsPages).filter((each) => each.startsWith("/company-settings/"))) {
      const [path, search] = to.split("?");
      expect(movedSettingsAddress(path.split("/")[2], `?${search}`), to).toBeNull();
    }
    for (const view of ["nothing-here", undefined]) expect(movedSettingsAddress(view, "?tab=sms"), view).toBeNull();
  });

  it("opens My Templates for someone whose own templates were there", () => {
    expect(settingsAddress("?view=templates&from=help")).toBe("/company-settings/company?from=help&tab=templates");
    expect(settingsAddress("?view=templates&from=help", true)).toBe("/settings?from=help&tab=templates");
  });

  it("opens personal settings for the notifications view and Company's former Notifications sub-tab", () => {
    expect(settingsAddress("?view=notifications")).toBe("/settings");
    expect(settingsAddress("?view=company&tab=notifications")).toBe("/settings");
    expect(settingsAddress("?view=notifications&google=connected")).toBe("/settings?google=connected");
  });

  it("opens Lists for the records view, or the page holding the card it names", () => {
    expect(settingsAddress("?view=records")).toBe("/company-settings/setup?tab=lists");
    expect(settingsAddress("?view=records&card=imports")).toBe("/developer/imports");
    expect(settingsAddress("?view=records&card=locations")).toBe("/company-settings/setup?tab=inventory");
    expect(settingsAddress("?view=records&card=drink-packages")).toBe("/kitchen/packages");
    expect(settingsAddress("?view=inventory&card=drink-packages")).toBe("/kitchen/packages");
    expect(settingsAddress("?view=records&card=unknown")).toBe("/company-settings/setup?tab=lists");
  });

  it("leaves Settings' own address alone and opens it for a view there is none of", () => {
    expect(settingsAddress("")).toBeNull();
    expect(settingsAddress("?google=failed")).toBeNull();
    expect(settingsAddress("?view=nothing-here")).toBe("/settings");
  });
});

// The migration that moves what is saved by address, and the map, agree.
describe("saved addresses", () => {
  const file = readdirSync("drizzle").find((name) => name.endsWith("_company_settings_tabs.sql"))!;
  const sql = readFileSync(`drizzle/${file}`, "utf8");

  it("carries each moved tab's Help guides to the page's new address", () => {
    const rows = [...sql.matchAll(/\('(\/company-settings\/[^']+)', '([^']+)'\)/g)].map((row) => [row[1], row[2]]);
    expect(rows.length).toBeGreaterThan(0);
    for (const [from, to] of rows) expect(movedSettingsAddress(from.split("/")[2]), from).toBe(to);
  });
});

describe("Developer's addresses", () => {
  it("gives each tab its own, in the order the tabs show", () => {
    expect(developerViews.map((view) => developerLink(view))).toEqual([
      "/developer/roles", "/developer/analytics", "/developer/connections", "/developer/imports", "/developer/navigation",
    ]);
    expect(developerViews.map((view) => developerLink(view))).toEqual(developerGroup.tabs.map((tab) => tab.to));
    expect(developerLink("connections", "status")).toBe("/developer/connections?tab=status");
  });

  it("keeps each page's layout key, so its saved layout still applies", () => {
    const layout = (manifest as { layout: Record<string, unknown> }).layout;
    for (const key of ["settings.roles", "settings.analytics", "settings.connections", "settings.operations", "settings.collector", "settings.sms-outbox", "settings.usage", "settings.imports", "settings.navigation"])
      expect(layout[key], key).toBeDefined();
    for (const key of ["settings.company", "settings.defaults", "settings.sms", "settings.templates", "settings.automated-emails", "settings.staff", "settings.lists", "settings.events", "settings.automatic-tasks", "settings.inventory", "settings.compensation", "settings.history"])
      expect(layout[key], key).toBeDefined();
  });
});
