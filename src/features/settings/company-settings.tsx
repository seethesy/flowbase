import type { ReactNode } from "react";
import { Navigate, useParams } from "react-router-dom";
import { usePermissions } from "../../app/permissions";
import { canSee, navigationGroups } from "../../app/navigation";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { NoAccess } from "../../components/shared/no-access";
import { companySettingsLink, companySettingsViews, mySettingsLink, type CompanySettingsView } from "../../../shared/settings-tabs";
import { CompanyTab } from "./tabs/company";
import { StaffTab } from "./tabs/staff";
import { EventsSettingsTab, ImportsTab, InventorySettingsTab, ListsTab } from "./tabs/records";
import { HistoryTab } from "./tabs/history";
import { TemplatesTab } from "./tabs/templates";
import { NavigationTab } from "./tabs/navigation";
import { ConnectionsTab } from "./tabs/connections";
import { AppAnalyticsTab } from "./tabs/app-analytics";
import "./settings.css";

// Company settings, how the business works: one page per tab of its sidebar
// heading (/company-settings/<view>). Who may open each is the tab's own rule in
// src/app/navigation.ts.
const titles: Record<CompanySettingsView, ReactNode> = {
  company: <T id="settings.settings-page.settings">Business Settings</T>,
  staff: <T id="settings.staff.title">Staff and Roles</T>,
  lists: <T id="settings.lists.title">Lists</T>,
  events: <T id="settings.events.title">Events</T>,
  inventory: <T id="settings.inventory.title">Inventory</T>,
  imports: <T id="settings.imports.title">Imports</T>,
  templates: <T id="settings.templates.title">Templates</T>,
  connections: <T id="settings.connections.title">Connections</T>,
  history: <T id="settings.history.title">History</T>,
  navigation: <T id="settings.navigation.title">Navigation</T>,
  analytics: <T id="settings.analytics.title">App Analytics</T>,
};

export function CompanySettingsPage() {
  const { actor, can } = usePermissions();
  const { view: requested } = useParams();
  const pages: Record<CompanySettingsView, ReactNode> = {
    // Company has sub-tabs, as Staff, Events and Connections do.
    company: <CompanyTab />,
    staff: <StaffTab />,
    lists: <ListsTab />,
    events: <EventsSettingsTab />,
    inventory: <InventorySettingsTab />,
    imports: <ImportsTab />,
    templates: <TemplatesTab />,
    connections: <ConnectionsTab />,
    history: <HistoryTab />,
    navigation: <NavigationTab />,
    analytics: <AppAnalyticsTab />,
  };
  const tabs = navigationGroups.find((group) => group.copyId === "company-settings")!.tabs;
  const opens = (view: CompanySettingsView) => tabs.some((tab) => tab.to === companySettingsLink(view) && canSee(tab, actor));
  const view = companySettingsViews.find((each) => each === requested);
  // No tab named, or none there is: the first one the person may open.
  if (!view) {
    const first = companySettingsViews.find(opens);
    return <Navigate replace to={first ? companySettingsLink(first) : mySettingsLink} />;
  }
  if (!opens(view))
    return <NoAccess backTo={mySettingsLink} title={view === "analytics"
      ? <T id="settings.analytics.no-access">You don't have access to App analytics.</T>
      : <T id="settings.company-settings.no-access">You don't have access to this part of Company settings.</T>} />;
  return <>
    <PageHeader pageKey={`settings.${view}`} title={titles[view]}
      // App analytics always says, under its title, who sees it and what is collected.
      belowTitle={view === "analytics"
        ? <p className="analytics-intro">
          <span className="pill pill--info"><T id="settings.analytics.admins-only">Admins Only</T></span>
          <span><T id="settings.analytics.intro">Counts and timings only. People appear as numbered codes; no names, note text, typing or audio is collected.</T></span>
        </p>
        : undefined}
      // Templates is also for people who keep only their own.
      subtitle={can("settings.manage")
        ? <T id="settings.settings-page.how-flowbase-works-for-the">{"How {crmName} works for the business. Changes apply without a deploy."}</T>
        : <T id="settings.settings-page.how-flowbase-works-for-you">{"How {crmName} works for you."}</T>} />
    <div id="record-panel">{pages[view]}</div>
  </>;
}
