import type { ReactNode } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { usePermissions } from "../../app/permissions";
import { settingsPages, settingsPagesOf } from "../../app/settings-pages";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { NoAccess } from "../../components/shared/no-access";
import { COMPANY_SETTINGS_PATH, companySettingsPages, companySettingsViews, movedSettingsAddress, mySettingsLink, settingsAddress, type CompanySettingsPageName, type CompanySettingsView } from "../../../shared/settings-tabs";
import { keepsOwnTemplates } from "../../../shared/visibility";
import { CompanyProfileTab, DefaultsTab, TextMessagesTab } from "./tabs/company";
import { CompensationTab } from "./tabs/compensation";
import { StaffTab, useAddPeople } from "./tabs/staff";
import { EventsSettingsTab, InventorySettingsTab, ListsTab } from "./tabs/records";
import { HistoryTab } from "./tabs/history";
import { TemplatesTab } from "./tabs/templates";
import { SubTabs } from "./tabs/sub-tabs";
import "./settings.css";

// Company settings, how the business works: one page per tab of its sidebar
// heading (/company-settings/<view>). Company and Setup hold several pages as
// sub-tabs, each its own page layout. Who may open each page is its own rule in
// src/app/settings-pages.ts. An address whose page is somewhere else opens it there.
const titles: Record<CompanySettingsView, ReactNode> = {
  company: <T id="settings.settings-page.settings">Company</T>,
  staff: <T id="settings.staff.title">Staff</T>,
  setup: <T id="settings.setup.title">Setup</T>,
  history: <T id="settings.history.title">History</T>,
};

const pages: Record<CompanySettingsPageName, ReactNode> = {
  company: <CompanyProfileTab />,
  defaults: <DefaultsTab />,
  sms: <TextMessagesTab />,
  templates: <TemplatesTab />,
  staff: <StaffTab />,
  lists: <ListsTab />,
  events: <EventsSettingsTab />,
  inventory: <InventorySettingsTab />,
  compensation: <CompensationTab />,
  history: <HistoryTab />,
};

// The page whose header settings (its saved layout) the title row uses: each
// Setup page and Templates keep their own, Company's other sub-tabs share one.
const headerPage = (page: CompanySettingsPageName) => (page === "defaults" || page === "sms" ? "company" : page);

export function CompanySettingsPage() {
  const { actor } = usePermissions();
  const addPeople = useAddPeople();
  const { view: requested } = useParams();
  const location = useLocation();
  const moved = movedSettingsAddress(requested, location.search);
  if (moved) return <Navigate replace to={moved} state={location.state} />;
  const view = companySettingsViews.find((each) => each === requested);
  // No tab named, or none there is: the first one the person may open.
  if (!view) {
    const first = companySettingsViews.find((each) => settingsPagesOf(each, actor).length);
    return <Navigate replace to={first ? `${COMPANY_SETTINGS_PATH}/${first}` : mySettingsLink} />;
  }
  const open = settingsPagesOf(view, actor);
  const params = new URLSearchParams(location.search);
  const named = companySettingsPages[view].find((page) => page === params.get("tab"));
  // A person's own templates are in Settings › My Templates: one of them
  // (?template=), or all of them for someone who keeps none of the company's.
  if (named === "templates" && actor && keepsOwnTemplates(actor) && (params.has("template") || !open.includes(named))) {
    params.delete("tab");
    params.set("view", "templates");
    return <Navigate replace to={settingsAddress(`?${params}`, true)!} />;
  }
  const page = named ?? open[0];
  if (!page || !open.includes(page))
    return <NoAccess backTo={mySettingsLink} title={<T id="settings.company-settings.no-access">You don't have access to this part of Company Settings.</T>} />;
  const subTabs = open.map((each) => ({ tab: each, name: settingsPages[each].name, page: pages[each] }));
  return <>
    <PageHeader key={headerPage(page)} pageKey={`settings.${headerPage(page)}`} title={titles[view]}
      subtitle={<T id="settings.settings-page.how-flowbase-works-for-the">{"How {crmName} works for the business. Changes apply without a deploy."}</T>}>
      {view === "staff" && addPeople.buttons}
    </PageHeader>
    <div id="record-panel">
      {view === "company" ? <SubTabs copyKey="settings.company" tabs={subTabs} />
        : view === "setup" ? <SubTabs copyKey="settings.setup" tabs={subTabs} />
        : pages[page]}
    </div>
    {view === "staff" && addPeople.form}
  </>;
}
