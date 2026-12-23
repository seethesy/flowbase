// Settings › Records split into four tabs. Each tab is its own page
// layout; migration 0136 copied a saved Records layout to each tab, keeping
// only the cards, field cards and tables that tab holds (custom cards and
// text went to Lists). The lists below are the migration's, plus the cards
// added since (addedRecordsCards): keep them in step
// (tests/settings/settings-tabs.test.ts reads both).
export type RecordsTab = {
  view: string;
  pageKey: string;
  // Built-in card (block) ids, in the code's order.
  blocks: readonly string[];
  // Field cards (settingsFieldCards) and layout-aware tables its cards hold.
  fieldCards: readonly string[];
  tables: readonly string[];
};

export const RECORDS_PAGE_KEY = "settings.records";

export const recordsTabs: readonly RecordsTab[] = [
  { view: "lists", pageKey: "settings.lists", blocks: ["lists"], fieldCards: [], tables: [] },
  { view: "events", pageKey: "settings.events", blocks: ["fields", "event-cards", "cost-categories"], fieldCards: [], tables: [] },
  {
    view: "inventory",
    pageKey: "settings.inventory",
    blocks: ["categories", "locations", "ratio-defaults", "pull-list-buffer"],
    fieldCards: ["ratio-defaults", "pull-list-buffer"],
    tables: ["settings.categories", "settings.locations"],
  },
  { view: "imports", pageKey: "settings.imports", blocks: ["imports"], fieldCards: [], tables: ["settings.import-log"] },
];

// Cards a tab got after the split, which no saved Records layout holds.
export const addedRecordsCards: readonly string[] = ["cost-categories"];

// My settings: each person's own settings (notifications, Google Calendar,
// appearance), for everyone, the Admin included. Its view keeps the id and page
// layout (settings.notifications) of the "My notifications" tab it grew from,
// so saved layouts and links still apply.
export const MY_SETTINGS_VIEW = "notifications";
export const mySettingsLink = `/settings?view=${MY_SETTINGS_VIEW}`;

// The tab an old Records link opens: the tab holding `card` when it names one
// of Records' cards, otherwise Lists. The Admin's former Company › Notifications
// sub-tab (?view=company&tab=notifications) opens My settings. Any other view is
// returned as it is.
export function settingsView(view: string | null, card: string | null = null, tab: string | null = null): string | null {
  if (view === "company" && tab === "notifications") return MY_SETTINGS_VIEW;
  if (view !== "records") return view;
  return recordsTabs.find((tab) => card !== null && tab.blocks.includes(card))?.view ?? "lists";
}

// The Settings link for one of Records' former cards.
export const settingsCardLink = (card: string) => card === "drink-packages" ? "/kitchen/packages" : `/settings?view=${settingsView("records", card)}`;
