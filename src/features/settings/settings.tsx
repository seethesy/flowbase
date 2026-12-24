import { Suspense, type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/auth";
import { T } from "../../app/copy";
import { lazyPage } from "../../app/page-transition";
import { usePermissions } from "../../app/permissions";
import { CardPlaceholder, PageHeader, Tabs } from "../../components/shared";
import { settingsAddress } from "../../../shared/settings-tabs";
import { keepsOwnTemplates } from "../../../shared/visibility";
import { MySettingsPage } from "./tabs/my-settings";
import "./settings.css";

const MyProfile = lazyPage(() => import("./tabs/my-profile").then((module) => ({ default: module.MyProfile })));
const MyTemplates = lazyPage(() => import("./tabs/my-templates").then((module) => ({ default: module.MyTemplates })));

type PersonalTab = { tab: string; name: string; header: ReactNode; page: ReactNode };

// Settings, the gear at the bottom of the sidebar: each person's own page, the
// same for everyone signed in, with My Templates for those who keep any. Its
// tabs are in the address (?tab=, Settings when absent), so a link or a reload
// opens the same one and Back returns to the one before; what another tab had
// open goes from the address with it. Each tab has its own header and page
// layout. How the business works is Company settings (company-settings.tsx); an
// old /settings?view=… address opens the page it names now.
export function SettingsPage() {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const user = useAuth()?.user;
  const { actor, can } = usePermissions();
  const ownTemplates = actor !== null && keepsOwnTemplates(actor);
  const moved = settingsAddress(location.search, ownTemplates && !can("settings.manage"));
  if (moved) return <Navigate replace to={moved} state={location.state} />;
  const tabs: PersonalTab[] = [
    {
      tab: "settings",
      name: "Settings",
      header: <PageHeader pageKey="settings.notifications" title={<T id="settings.my-settings.title">Settings</T>}
        subtitle={<T id="settings.settings-page.how-flowbase-works-for-you">{"How {crmName} works for you."}</T>} />,
      page: <MySettingsPage />,
    },
    {
      tab: "profile",
      name: "Profile",
      header: <PageHeader pageKey="notifications.settings" title={user?.name ?? <T id="settings.my-profile.title">Profile</T>}
        subtitle={<T id="settings.my-profile.subtitle">{"Your profile and how {crmName} reaches you"}</T>} />,
      page: <MyProfile />,
    },
    ...(ownTemplates ? [{
      tab: "templates",
      name: "My Templates",
      header: <PageHeader pageKey="settings.my-templates" title={<T id="settings.my-templates.title">My Templates</T>}
        subtitle={<T id="settings.my-templates.subtitle">Your own templates for proposals and emails.</T>} />,
      page: <MyTemplates />,
    }] : []),
  ];
  const current = tabs.find((entry) => entry.tab === params.get("tab")) ?? tabs[0];
  return <>
    {current.header}
    <Tabs label="Your settings" copyKey="settings.my-settings" tabs={tabs.map((entry) => entry.name)} value={current.name}
      onChange={(name) => {
        const next = tabs.find((entry) => entry.name === name) ?? tabs[0];
        setParams(next === tabs[0] ? {} : { tab: next.tab });
      }} />
    <div id="record-panel" role="tabpanel" aria-label={current.name}>
      <Suspense fallback={<CardPlaceholder variant="text" />}>{current.page}</Suspense>
    </div>
  </>;
}
