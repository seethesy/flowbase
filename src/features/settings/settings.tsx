import { Navigate, useLocation } from "react-router-dom";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { settingsAddress } from "../../../shared/settings-tabs";
import { MySettingsPage } from "./tabs/my-settings";
import "./settings.css";

// Settings, the gear at the bottom of the sidebar: each person's own settings,
// the same for everyone signed in, with no tabs. How the business works is
// Company settings (company-settings.tsx); an old /settings?view=… address
// opens the page it names now.
export function SettingsPage() {
  const location = useLocation();
  const moved = settingsAddress(location.search);
  if (moved) return <Navigate replace to={moved} state={location.state} />;
  return <>
    <PageHeader pageKey="settings.notifications" title={<T id="settings.my-settings.title">Settings</T>}
      subtitle={<T id="settings.settings-page.how-flowbase-works-for-you">{"How {crmName} works for you."}</T>} />
    <div id="record-panel"><MySettingsPage /></div>
  </>;
}
