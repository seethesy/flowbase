import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { NavigationSettings } from "../../../app/navigation-settings";

// Company settings › Navigation: the sidebar's headings and tabs, who sees
// each and their icons. Replaces the editor's Menu panel.
export function NavigationTab() {
  return <PageGrid pageKey="settings.navigation">
    <Block id="navigation" name="Navigation" h={40}><NavigationSettings /></Block>
  </PageGrid>;
}
