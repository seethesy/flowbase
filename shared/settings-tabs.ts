// The cards of what was one Records page, by the page that holds each now: Lists,
// Events and Inventory under Company settings › Setup, and Developer › Imports.
// Each is its own page layout; the migration that split the page copied a saved
// Records layout to each, keeping only the cards, field cards and tables it
// holds (custom cards and text went to Lists). The lists below are the
// migration's: keep them in step (tests/settings/settings-tabs.test.ts reads both).
export type RecordsTab = {
  view: "lists" | "events" | "inventory" | "imports";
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
  { view: "events", pageKey: "settings.events", blocks: ["fields", "event-cards"], fieldCards: [], tables: [] },
  {
    view: "inventory",
    pageKey: "settings.inventory",
    blocks: ["categories", "locations", "ratio-defaults", "pull-list-buffer"],
    fieldCards: ["ratio-defaults", "pull-list-buffer"],
    tables: ["settings.categories", "settings.locations"],
  },
  { view: "imports", pageKey: "settings.imports", blocks: ["imports"], fieldCards: [], tables: ["settings.import-log"] },
];

// Settings (the gear): each person's own page, for everyone, the Admin
// included, with its tabs in the address (?tab=, Settings when absent). The
// Settings tab's page layout is settings.notifications, the page it grew from,
// so a saved layout applies.
export const mySettingsLink = "/settings";
export const myProfileLink = "/settings?tab=profile";
// The Notification Preferences card there: opens at the card, or shows the same
// settings on their own when the page doesn't have it (tabs/my-profile.tsx).
export const NOTIFICATIONS_CARD = "notifications";
export const myNotificationsLink = `${myProfileLink}&card=${NOTIFICATIONS_CARD}`;
export const myTemplatesLink = "/settings?tab=templates";
// One of the person's own proposal templates, open in its builder.
export const myTemplateLink = (id: string) => `${myTemplatesLink}&template=${id}`;

// Company settings: how the business works, a sidebar heading with one tab per
// view (/company-settings/<view>, src/app/navigation.ts). Company and Setup hold
// several pages each, as sub-tabs (?tab=, the first one the person may open when
// absent), and two of those pages have sections of their own (?section=). Who
// opens which is in src/app/settings-pages.ts. A page's layout key
// (settings.<page>) doesn't depend on its address.
export const COMPANY_SETTINGS_PATH = "/company-settings";
export const companySettingsPages = {
  company: ["company", "defaults", "sms", "templates"],
  staff: ["staff"],
  setup: ["lists", "events", "inventory", "compensation"],
  history: ["history"],
} as const;
export type CompanySettingsView = keyof typeof companySettingsPages;
export type CompanySettingsPageName = (typeof companySettingsPages)[CompanySettingsView][number];
export const companySettingsViews = Object.keys(companySettingsPages) as CompanySettingsView[];
const viewOf = (page: CompanySettingsPageName) =>
  companySettingsViews.find((view) => (companySettingsPages[view] as readonly string[]).includes(page))!;
// A page's address, named by the page: its tab, its sub-tab when the tab holds
// several, and one of its sections.
export function companySettingsLink(page: CompanySettingsPageName, section?: string): string {
  const view = viewOf(page);
  const query = new URLSearchParams({
    ...((page as string) !== view && { tab: page }),
    ...(section && { section }),
  }).toString();
  return `${COMPANY_SETTINGS_PATH}/${view}${query && `?${query}`}`;
}

// Developer: the pages only a Software Engineer opens, the last sidebar heading
// with one tab per view, in the order its tabs show. As under Company settings,
// a view's page keys (settings.<view>) and sub-tabs don't depend on its address.
export const DEVELOPER_PATH = "/developer";
export const developerViews = ["roles", "analytics", "connections", "imports", "navigation"] as const;
export type DeveloperView = (typeof developerViews)[number];
export const developerLink = (view: DeveloperView, tab?: string) =>
  `${DEVELOPER_PATH}/${view}${tab ? `?tab=${tab}` : ""}`;

// An address with other parameters beside its own, which win.
function withParams(address: string, params: URLSearchParams): string {
  const [path, query = ""] = address.split("?");
  const merged = new URLSearchParams(params);
  for (const [key, value] of new URLSearchParams(query)) merged.set(key, value);
  const rest = merged.toString();
  return rest ? `${path}?${rest}` : path;
}

// Where the pages that had a Company settings tab of their own are, by that
// tab's name, or its name and sub-tab (?tab=).
export const movedSettingsPages: Readonly<Record<string, string>> = {
  analytics: developerLink("analytics"),
  compensation: companySettingsLink("compensation"),
  connections: developerLink("connections"),
  events: companySettingsLink("events"),
  "events/automatic-tasks": companySettingsLink("events", "automatic-tasks"),
  "events/fields": companySettingsLink("events"),
  imports: developerLink("imports"),
  inventory: companySettingsLink("inventory"),
  lists: companySettingsLink("lists"),
  navigation: developerLink("navigation"),
  "staff/navigation": developerLink("navigation"),
  "staff/roles": developerLink("roles"),
  templates: companySettingsLink("templates"),
  "templates/automated-emails": companySettingsLink("templates", "automated-emails"),
  "templates/templates": companySettingsLink("templates"),
};

// Where a Company settings address (/company-settings/<view>, with its sub-tab
// and other parameters) opens when its page is somewhere else, or null when it
// is where the address says. Every other parameter goes along (a list, a
// template, a sub-tab of Connections).
export function movedSettingsAddress(view: string | undefined, search = ""): string | null {
  const params = new URLSearchParams(search);
  const withTab = `${view}/${params.get("tab")}`;
  const to = [withTab, view ?? ""].find((each) => Object.hasOwn(movedSettingsPages, each));
  if (to === undefined) return null;
  if (to === withTab) params.delete("tab");
  return withParams(movedSettingsPages[to], params);
}

// The page that holds one of Records' former cards, Lists by default. Drink
// packages are in Kitchen › Packages.
export const settingsCardLink = (card: string) =>
  card === "drink-packages" ? "/kitchen/packages"
    : movedSettingsPages[recordsTabs.find((tab) => tab.blocks.includes(card))?.view ?? "lists"];

// Where an old Settings address (/settings?view=<view>, with its tab and card)
// is now, or null for the Settings page's own address. Company and personal
// settings were tabs of one page: ?view=notifications (and the older
// ?view=company&tab=notifications) is the person's own settings, ?view=records
// the page holding `card`, and any other view the Company settings or Developer
// page it is now, with its other parameters. A link that names the Drink
// packages card opens it in Kitchen. ?view=templates held everyone's own
// templates too: `ownTemplates`, for a person whose own they were, opens My
// Templates.
export function settingsAddress(search: string, ownTemplates = false): string | null {
  const params = new URLSearchParams(search);
  const requested = params.get("view");
  if (requested === null) return null;
  const card = params.get("card") ?? "";
  if (card === "drink-packages") return settingsCardLink(card);
  params.delete("view");
  if (requested === "company" && params.get("tab") === "notifications") {
    params.delete("tab");
    return withParams(mySettingsLink, params);
  }
  if (requested === "records") {
    params.delete("card");
    return withParams(settingsCardLink(card), params);
  }
  if (requested === "templates" && ownTemplates) {
    return withParams(myTemplatesLink, params);
  }
  const moved = movedSettingsAddress(requested, `?${params}`);
  if (moved) return moved;
  return withParams((companySettingsViews as string[]).includes(requested) ? `${COMPANY_SETTINGS_PATH}/${requested}` : mySettingsLink, params);
}
