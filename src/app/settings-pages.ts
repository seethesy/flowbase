import type { Actor } from "../../shared/access";
import { can } from "../../shared/policy";
import { companySettingsPages, type CompanySettingsPageName, type CompanySettingsView } from "../../shared/settings-tabs";
import { keepsCompanyTemplates } from "../../shared/visibility";

// Company settings' pages by name, and who opens each. A tab of the heading
// (src/app/navigation.ts) shows for whoever opens one of its pages, and its
// sub-tabs are the ones they open. UI convenience only: the API enforces
// permissions.
type SettingsPage = { name: string; visible: (actor: Actor) => boolean };
const manages = (actor: Actor) => can(actor, "settings.manage");
export const settingsPages: Record<CompanySettingsPageName, SettingsPage> = {
  company: { name: "Company", visible: manages },
  defaults: { name: "Defaults", visible: manages },
  sms: { name: "Text Messages", visible: manages },
  // The company's structured proposal, BEO and invoice templates (Admin) and its
  // email templates. A person's own are in Settings › My Templates.
  templates: { name: "Templates", visible: keepsCompanyTemplates },
  // People with an account and the role each has.
  staff: { name: "Staff", visible: (actor) => can(actor, "users.manage") },
  lists: { name: "Lists", visible: manages },
  events: { name: "Events", visible: manages },
  inventory: { name: "Inventory", visible: manages },
  // The pay schedule and pay rates (the Staff Pay area).
  compensation: { name: "Compensation", visible: (actor) => can(actor, "staff.pay.read") },
  history: { name: "History", visible: manages },
};

export const settingsPagesOf = (view: CompanySettingsView, actor: Actor | null): CompanySettingsPageName[] =>
  actor ? companySettingsPages[view].filter((page) => settingsPages[page].visible(actor)) : [];
export const opensSettingsView = (view: CompanySettingsView) => (actor: Actor) => settingsPagesOf(view, actor).length > 0;
