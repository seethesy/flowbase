import type { Action } from "../../shared/policy";
import { MY_SETTINGS_VIEW } from "../../shared/settings-tabs";

// Who gets each of Settings' tabs (/settings?view=<view>), in their order. The
// Settings page draws these, and search lists them as pages.

// Settings › Templates: the Admin (document templates), anyone who writes
// proposals (their own proposal templates), and everyone who keeps email
// templates: whoever drafts client emails (clients.read) or keeps an
// audience's company templates. Marketing is readable by everyone, so reading
// it alone doesn't bring the tab.
export const showsTemplatesTab = (may: (action: Action) => boolean) =>
  may("settings.manage") || may("proposals.write") || may("clients.read") || may("email_templates.manage") || may("marketing.write");

// `arrange`: whether they may arrange the sidebar (live edit's canEditLayout).
export function settingsViewsFor(may: (action: Action) => boolean, arrange: boolean): string[] {
  const manage = may("settings.manage");
  return [
    ...(manage ? ["company"] : []),
    MY_SETTINGS_VIEW,
    ...(may("users.manage") ? ["staff"] : []),
    ...(manage ? ["lists", "events", "inventory"] : []),
    ...(manage && may("imports.run") ? ["imports"] : []),
    ...(showsTemplatesTab(may) ? ["templates"] : []),
    ...(may("connections.read") ? ["connections"] : []),
    ...(manage ? ["history"] : []),
    ...(arrange ? ["navigation"] : []),
    ...(may("usage.analytics") ? ["analytics"] : []),
  ];
}
