import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { Navigate, useParams } from "react-router-dom";
import { usePermissions } from "../../app/permissions";
import { canSee, developerGroup } from "../../app/navigation";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { NoAccess } from "../../components/shared/no-access";
import { developerLink, developerViews, mySettingsLink, type DeveloperView } from "../../../shared/settings-tabs";
import { ConnectionsTab } from "./tabs/connections";
import { AppAnalyticsTab } from "./tabs/app-analytics";
import { NavigationTab } from "./tabs/navigation";
import { ImportsTab } from "./tabs/records";
import { RolesAccessTab } from "./tabs/roles-access";
import { SettingsCards } from "./settings-form";
import "./settings.css";

// Developer, for whoever maintains the app (the Software Engineer): one page
// per tab of its sidebar heading (/developer/<view>). Who may open each is the
// tab's own rule in src/app/navigation.ts. A new tab is a view here, in
// developerViews (shared/settings-tabs.ts) and in developerGroup.
const titles: Record<DeveloperView, ReactNode> = {
  roles: <T id="settings.roles.title">Roles & Access</T>,
  analytics: <T id="settings.analytics.title">App Analytics</T>,
  connections: <T id="settings.connections.title">Connections</T>,
  imports: <T id="settings.imports.title">Imports</T>,
  navigation: <T id="settings.navigation.title">Navigation</T>,
};

// Says in the page's header who sees it.
const engineersOnly = <span className="pill pill--info engineers-only"><Lock size={12} aria-hidden="true" /><T id="settings.analytics.engineers-only">Software Engineers Only</T></span>;

export function DeveloperPage() {
  const { actor } = usePermissions();
  const { view: requested } = useParams();
  const pages: Record<DeveloperView, ReactNode> = {
    roles: <RolesAccessTab />,
    analytics: <AppAnalyticsTab />,
    connections: <ConnectionsTab />,
    imports: <ImportsTab />,
    navigation: <NavigationTab />,
  };
  const opens = (view: DeveloperView) => developerGroup.tabs.some((tab) => tab.to === developerLink(view) && canSee(tab, actor));
  const view = developerViews.find((each) => each === requested);
  const first = developerViews.find(opens);
  if (!first || (view && !opens(view)))
    return <NoAccess backTo={mySettingsLink} title={<T id="settings.developer.no-access">You don't have access to Developer.</T>} />;
  // No tab named, or none there is: the first one.
  if (!view) return <Navigate replace to={developerLink(first)} />;
  return <>
    <PageHeader pageKey={`settings.${view}`} title={titles[view]} titleAside={view === "roles" ? engineersOnly : undefined}
      // App analytics always says, under its title, who sees it and what is collected.
      belowTitle={view === "analytics"
        ? <p className="analytics-intro">
          {engineersOnly}
          <span><T id="settings.analytics.intro">Counts and timings only. People appear as numbered codes; no names, note text, typing or audio is collected.</T></span>
        </p>
        : undefined}
      subtitle={<T id="settings.settings-page.how-flowbase-works-for-the">{"How {crmName} works for the business. Changes apply without a deploy."}</T>} />
    <SettingsCards><div id="record-panel">{pages[view]}</div></SettingsCards>
  </>;
}
