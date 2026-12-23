import { Suspense, type ReactNode } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../../app/auth";
import { T } from "../../app/copy";
import { lazyPage } from "../../app/page-transition";
import { CardPlaceholder, PageHeader, Tabs } from "../../components/shared";
import { settingsAddress } from "../../../shared/settings-tabs";
import { MySettingsPage } from "./tabs/my-settings";
import "./settings.css";

const MyProfile = lazyPage(() => import("./tabs/my-profile").then((module) => ({ default: module.MyProfile })));

type PersonalTab = { tab: string; name: string; header: ReactNode; page: ReactNode };

// Settings, the gear at the bottom of the sidebar: each person's own page, the
// same for everyone signed in. Its tabs are in the address (?tab=, Settings
// when absent), so a link or a reload opens the same one and Back returns to
// the one before; what another tab had open goes from the address with it.
// Each tab has its own header and page layout. How the business works is
// Company settings (company-settings.tsx); an old /settings?view=… address
// opens the page it names now.
export function SettingsPage() {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const user = useAuth()?.user;
  const moved = settingsAddress(location.search);
  if (moved) return <Navigate replace to={moved} state={location.state} />;
  const tabs: PersonalTab[] = [
    {
      tab: "settings",
      name: "Settings",
      header: <PageHeader pageKey="settings.notifications" title={<T id="settings.my-settings.title">Settings</T>}
        subtitle={<T id="settings.settings-page.how-flowbase-works-for-you">How Flowbase works for you.</T>} />,
      page: <MySettingsPage />,
    },
    {
      tab: "profile",
      name: "Profile",
      header: <PageHeader pageKey="notifications.settings" title={user?.name ?? <T id="settings.my-profile.title">Profile</T>}
        subtitle={<T id="settings.my-profile.subtitle">Your profile and how Flowbase reaches you</T>} />,
      page: <MyProfile />,
    },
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
