import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs } from "../../../components/shared";

// A tab's page split into sub-tabs (Company settings › Company: Company,
// Defaults, SMS), a second row under the page title. The sub-tab
// is in the URL (`?tab=`, the first when absent) beside the other parameters,
// so a link opens it and Back returns to the one before. Each sub-tab is its
// own page grid. A form with unsaved changes asks before another sub-tab opens
// (UnsavedLeaveGuard: it blocks any change of address).
export type SubTab = { tab: string; name: string; page: ReactNode };

export function SubTabs({ tabs, copyKey }: { tabs: SubTab[]; copyKey: string }) {
  const [params, setParams] = useSearchParams();
  const current = tabs.find((entry) => entry.tab === params.get("tab")) ?? tabs[0];
  if (!current) return null;
  return (
    <>
      {tabs.length > 1 && (
        <Tabs sub label="Sections" copyKey={copyKey} tabs={tabs.map((entry) => entry.name)} value={current.name}
          onChange={(name) => {
            const next = tabs.find((entry) => entry.name === name) ?? tabs[0];
            setParams((now) => {
              const updated = new URLSearchParams(now);
              if (next === tabs[0]) updated.delete("tab");
              else updated.set("tab", next.tab);
              return updated;
            });
          }} />
      )}
      <div id="sub-panel" role="tabpanel" aria-label={current.name}>{current.page}</div>
    </>
  );
}
