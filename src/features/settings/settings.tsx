import { useEffect } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { usePermissions } from "../../app/permissions";
import { T, useLiveEdit } from "../../app/copy";
import { PageHeader, Tabs } from "../../components/shared";
import { MY_SETTINGS_VIEW, settingsView } from "../../../shared/settings-tabs";
import { CompanyTab } from "./tabs/company";
import { MySettingsPage } from "./tabs/my-settings";
import { StaffTab } from "./tabs/staff";
import { useCanEditPermissions } from "../../app/roles-permissions";
import { EventsSettingsTab, ImportsTab, InventorySettingsTab, ListsTab } from "./tabs/records";
import { HistoryTab } from "./tabs/history";
import { TemplatesTab, showsTemplatesTab } from "./tabs/templates";
import { NavigationTab } from "./tabs/navigation";
import { ConnectionsTab } from "./tabs/connections";
import { AppAnalyticsTab } from "./tabs/app-analytics";
import { NoAccess } from "../../components/shared/no-access";
import "./settings.css";

const titles: Record<string, React.ReactNode> = {
  company: <T id="settings.settings-page.settings">Business settings</T>,
  notifications: <T id="settings.my-settings.title">My settings</T>,
  staff: <T id="settings.staff.title">Staff and roles</T>,
  lists: <T id="settings.lists.title">Lists</T>,
  events: <T id="settings.events.title">Events</T>,
  inventory: <T id="settings.inventory.title">Inventory</T>,
  imports: <T id="settings.imports.title">Imports</T>,
  templates: <T id="settings.templates.title">Templates</T>,
  connections: <T id="settings.connections.title">Connections</T>,
  history: <T id="settings.history.title">History</T>,
  navigation: <T id="settings.navigation.title">Navigation</T>,
  analytics: <T id="settings.analytics.title">App analytics</T>,
};
// Settings › App analytics: who may see it, and the line under its title.
const ANALYTICS_VIEW = "analytics";
export function SettingsPage() {
  const permissions = usePermissions();
  const manage = permissions.can("settings.manage");
  // Who may arrange the sidebar (the editor's Menu panel had the same rule).
  const arrange = useLiveEdit().canEditLayout;
  // Staff holds people (users.manage) and roles and access (Admin).
  const editPermissions = useCanEditPermissions();
  const staff = permissions.can("users.manage") || editPermissions;
  const analytics = permissions.can("usage.analytics");
  const [params, setParams] = useSearchParams();
  const views = [
    // The Admin's Company tab has sub-tabs.
    ...(manage ? [{ view: "company", name: "Company", page: <CompanyTab /> }] : []),
    // everyone's own settings, after Company for the Admin and first
    // for everyone else.
    { view: MY_SETTINGS_VIEW, name: "My settings", page: <MySettingsPage /> },
    ...(staff ? [{ view: "staff", name: "Staff", page: <StaffTab /> }] : []),
    ...(manage ? [
      // Records' cards, split into four tabs.
      { view: "lists", name: "Lists", page: <ListsTab /> },
      { view: "events", name: "Events", page: <EventsSettingsTab /> },
      { view: "inventory", name: "Inventory", page: <InventorySettingsTab /> },
      ...(permissions.can("imports.run") ? [{ view: "imports", name: "Imports", page: <ImportsTab /> }] : []),
    ] : []),
    // Structured proposal and BEO templates (Admin); email templates, for
    // everyone who keeps them (personal ones beside the company's).
    ...(showsTemplatesTab(permissions.can) ? [{ view: "templates", name: "Templates", page: <TemplatesTab /> }] : []),
    // Outside services' status and setup steps (Admin).
    ...(permissions.can("connections.read") ? [{ view: "connections", name: "Connections", page: <ConnectionsTab /> }] : []),
    ...(manage ? [{ view: "history", name: "History", page: <HistoryTab /> }] : []),
    ...(arrange ? [{ view: "navigation", name: "Navigation", page: <NavigationTab /> }] : []),
    // Counts and timings of how the app is used (Admin only).
    ...(analytics ? [{ view: ANALYTICS_VIEW, name: "App analytics", page: <AppAnalyticsTab /> }] : []),
  ];
  // ?view=records (and ?view=records&card=<card>) open the tab that
  // now holds that card, Lists by default. The former Company ›
  // Notifications sub-tab opens My settings.
  const requested = params.get("view");
  const packages = params.get("card") === "drink-packages";
  const view = settingsView(requested, params.get("card"), params.get("tab"));
  useEffect(() => {
    if (!packages && requested && view && view !== requested) setParams({ view }, { replace: true });
  }, [packages, requested, view, setParams]);
  if (packages) return <Navigate to="/kitchen/packages" replace />;
  const current = views.find((entry) => entry.view === view) ?? views[0];
  // App analytics' address for anyone else: the no-access page.
  if (view === ANALYTICS_VIEW && !analytics)
    return <NoAccess title={<T id="settings.analytics.no-access">You don't have access to App analytics.</T>} backTo="/settings" />;
  // The tabs sit above the title, as every other section's do.
  return <>
    <Tabs copyKey="settings.views" tabs={views.map((entry) => entry.name)} value={current.name}
      onChange={(name) => {
        const next = views.find((entry) => entry.name === name) ?? views[0];
        setParams(next === views[0] ? {} : { view: next.view });
      }} />
    <PageHeader pageKey={`settings.${current.view}`} title={titles[current.view]}
      // App analytics always says, under its title, who sees it and what is collected.
      belowTitle={current.view === ANALYTICS_VIEW
        ? <p className="analytics-intro">
          <span className="pill pill--info"><T id="settings.analytics.admins-only">Admins only</T></span>
          <span><T id="settings.analytics.intro">Counts and timings only. People appear as numbered codes; no names, note text, typing or audio is collected.</T></span>
        </p>
        : undefined}
      subtitle={manage && current.view !== MY_SETTINGS_VIEW
        ? <T id="settings.settings-page.how-flowbase-works-for-the">How Flowbase works for the business. Changes apply without a deploy.</T>
        : <T id="settings.settings-page.how-flowbase-works-for-you">How Flowbase works for you.</T>} />
    <div id="record-panel" role="tabpanel" aria-label={current.name}>{current.page}</div>
  </>;
}
