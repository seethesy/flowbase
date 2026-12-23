// Company settings › Records split into four tabs, now under Company settings. Each tab is its own page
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

// Settings (the gear): each person's own page, for everyone, the Admin
// included, with its tabs in the address (?tab=, Settings when absent). The
// Settings tab's page layout is settings.notifications, the page it grew from,
// so a saved layout applies.
export const mySettingsLink = "/settings";
export const myProfileLink = "/settings?tab=profile";
export const myTemplatesLink = "/settings?tab=templates";
// One of the person's own proposal templates, open in its builder.
export const myTemplateLink = (id: string) => `${myTemplatesLink}&template=${id}`;

// Company settings: how the business works, a sidebar heading with one tab per
// view (src/app/navigation.ts). A view's page keys (settings.<view>) and its
// sub-tabs' (?tab=) don't depend on its address.
export const COMPANY_SETTINGS_PATH = "/company-settings";
export const companySettingsViews = [
  "company", "staff", "lists", "events", "inventory", "imports", "templates", "connections", "history", "navigation", "analytics",
] as const;
export type CompanySettingsView = (typeof companySettingsViews)[number];
export const companySettingsLink = (view: CompanySettingsView, tab?: string) =>
  `${COMPANY_SETTINGS_PATH}/${view}${tab ? `?tab=${tab}` : ""}`;

// The Company settings view of one of Records' former cards, Lists by default.
const recordsView = (card: string | null) =>
  (recordsTabs.find((tab) => card !== null && tab.blocks.includes(card))?.view ?? "lists") as CompanySettingsView;
// Drink packages are in Kitchen › Packages.
export const settingsCardLink = (card: string) =>
  card === "drink-packages" ? "/kitchen/packages" : companySettingsLink(recordsView(card));

// Where an old Settings address (/settings?view=<view>, with its tab and card)
// is now, or null for the Settings page's own address. Company and personal
// settings were tabs of one page: ?view=notifications (and the older
// ?view=company&tab=notifications) is the person's own settings, ?view=records
// the tab holding `card`, and any other parameter goes along. A link that
// names the Drink packages card opens it in Kitchen. ?view=templates held
// everyone's own templates too: `ownTemplates`, for a person whose own they
// were, opens My Templates.
export function settingsAddress(search: string, ownTemplates = false): string | null {
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  if (requested === null) return null;
  if (params.get("card") === "drink-packages") return settingsCardLink("drink-packages");
  params.delete("view");
  let path = mySettingsLink;
  if (requested === "company" && params.get("tab") === "notifications") params.delete("tab");
  else if (requested === "records") {
    path = settingsCardLink(params.get("card") ?? "");
    params.delete("card");
  } else if (requested === "templates" && ownTemplates) params.set("tab", "templates");
  else {
    const view = companySettingsViews.find((each) => each === requested);
    if (view) path = companySettingsLink(view);
  }
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}
