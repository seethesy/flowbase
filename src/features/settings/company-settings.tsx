import type { ReactNode } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { usePermissions } from "../../app/permissions";
import { canSee, navigationGroups } from "../../app/navigation";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { NoAccess } from "../../components/shared/no-access";
import { companySettingsLink, companySettingsViews, movedSettingsAddress, mySettingsLink, type CompanySettingsView } from "../../../shared/settings-tabs";
import { keepsOwnTemplates } from "../../../shared/visibility";
import { CompanyTab } from "./tabs/company";
import { CompensationTab } from "./tabs/compensation";
import { StaffTab, useAddPeople } from "./tabs/staff";
import { EventsSettingsTab, ImportsTab, InventorySettingsTab, ListsTab } from "./tabs/records";
import { HistoryTab } from "./tabs/history";
import { TemplatesTab } from "./tabs/templates";
import { NavigationTab } from "./tabs/navigation";
import "./settings.css";

// Company settings, how the business works: one page per tab of its sidebar
// heading (/company-settings/<view>). Who may open each is the tab's own rule in
// src/app/navigation.ts. An address whose page is somewhere else opens it there.
const titles: Record<CompanySettingsView, ReactNode> = {
  company: <T id="settings.settings-page.settings">Business Settings</T>,
  staff: <T id="settings.staff.title">Staff</T>,
  compensation: <T id="settings.compensation.title">Compensation</T>,
  lists: <T id="settings.lists.title">Lists</T>,
  events: <T id="settings.events.title">Events</T>,
  inventory: <T id="settings.inventory.title">Inventory</T>,
  imports: <T id="settings.imports.title">Imports</T>,
  templates: <T id="settings.templates.title">Templates</T>,
  history: <T id="settings.history.title">History</T>,
  navigation: <T id="settings.navigation.title">Navigation</T>,
};

export function CompanySettingsPage() {
  const { actor } = usePermissions();
  const addPeople = useAddPeople();
  const { view: requested } = useParams();
  const location = useLocation();
  const pages: Record<CompanySettingsView, ReactNode> = {
    // Company has sub-tabs, as Events does.
    company: <CompanyTab />,
    staff: <StaffTab />,
    compensation: <CompensationTab />,
    lists: <ListsTab />,
    events: <EventsSettingsTab />,
    inventory: <InventorySettingsTab />,
    imports: <ImportsTab />,
    templates: <TemplatesTab />,
    history: <HistoryTab />,
    navigation: <NavigationTab />,
  };
  const tabs = navigationGroups.find((group) => group.copyId === "company-settings")!.tabs;
  const opens = (view: CompanySettingsView) => tabs.some((tab) => tab.to === companySettingsLink(view) && canSee(tab, actor));
  const view = companySettingsViews.find((each) => each === requested);
  const moved = movedSettingsAddress(requested, location.search);
  if (moved) return <Navigate replace to={moved} state={location.state} />;
  // No tab named, or none there is: the first one the person may open.
  if (!view) {
    const first = companySettingsViews.find(opens);
    return <Navigate replace to={first ? companySettingsLink(first) : mySettingsLink} />;
  }
  // A person's own templates are in Settings › My Templates: one of them
  // (?template=), or all of them for someone who keeps none of the company's.
  const params = new URLSearchParams(location.search);
  if (view === "templates" && actor && keepsOwnTemplates(actor) && (params.has("template") || !opens(view))) {
    params.set("tab", "templates");
    return <Navigate replace to={`${mySettingsLink}?${params}`} />;
  }
  if (!opens(view))
    return <NoAccess backTo={mySettingsLink} title={<T id="settings.company-settings.no-access">You don't have access to this part of Company Settings.</T>} />;
  return <>
    <PageHeader pageKey={`settings.${view}`} title={titles[view]}
      subtitle={<T id="settings.settings-page.how-flowbase-works-for-the">{"How {crmName} works for the business. Changes apply without a deploy."}</T>}>
      {view === "staff" && addPeople.buttons}
    </PageHeader>
    <div id="record-panel">{pages[view]}</div>
    {view === "staff" && addPeople.form}
  </>;
}
