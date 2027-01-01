import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { Tabs } from "../../../components/shared";
import { SegmentedControl } from "../../../components/ui/segmented-control";

// A tab's page split into sub-tabs (Company settings › Setup: Lists, Events,
// Inventory), a second row under the page title. The sub-tab
// is in the URL (`?tab=`, the first when absent) beside the other parameters,
// so a link opens it and Back returns to the one before. Each sub-tab is its
// own page grid. A form with unsaved changes asks before another sub-tab opens
// (UnsavedLeaveGuard: it blocks any change of address). Only the sub-tabs the
// person may open are passed in, and one alone draws no row.
export type SubTab = { tab: string; name: string; page: ReactNode };

export const SECTION_PARAM = "section";

// Opens one of `tabs` by its parameter: the first one's address leaves it out.
function usePart(tabs: readonly { tab: string }[], param: string) {
  const [params, setParams] = useSearchParams();
  const current = Math.max(0, tabs.findIndex((entry) => entry.tab === params.get(param)));
  const open = (index: number) => setParams((now) => {
    const updated = new URLSearchParams(now);
    if (index <= 0) updated.delete(param);
    else updated.set(param, tabs[index].tab);
    // A section is one sub-tab's own.
    if (param !== SECTION_PARAM) updated.delete(SECTION_PARAM);
    return updated;
  });
  return [current, open] as const;
}

export function SubTabs({ tabs, copyKey }: { tabs: SubTab[]; copyKey: string }) {
  const [at, open] = usePart(tabs, "tab");
  const current = tabs[at];
  if (!current) return null;
  return (
    <>
      {tabs.length > 1 && (
        <Tabs sub label="Sections" copyKey={copyKey} tabs={tabs.map((entry) => entry.name)} value={current.name}
          onChange={(name) => open(tabs.findIndex((entry) => entry.name === name))} />
      )}
      <div id="sub-panel" role="tabpanel" aria-label={current.name}>{current.page}</div>
    </>
  );
}

// A sub-tab's page with sections of its own (Setup › Events: Fields and Cards,
// Suggested Tasks), chosen with a switch above the page and named in the URL
// (`?section=`) as a sub-tab is. Each section is its own page grid.
export function PageSections({ label, sections }: { label: string; sections: SubTab[] }) {
  const [at, open] = usePart(sections, SECTION_PARAM);
  const current = sections[at];
  if (!current) return null;
  return (
    <>
      {sections.length > 1 && (
        <div className="page-sections">
          <SegmentedControl quiet label={label} value={current.tab} options={sections.map(({ tab, name }) => ({ value: tab, label: name }))}
            onChange={(tab) => open(sections.findIndex((entry) => entry.tab === tab))} />
        </div>
      )}
      {current.page}
    </>
  );
}
