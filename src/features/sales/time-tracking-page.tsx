import { PageHeader } from "../../components/shared";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { T } from "../../app/copy";
import { TimeReports, TimeTrackingNotice } from "../staff/time-tracking";
import { OperationalReports } from "../home/operational-reports";
import { SubTabs } from "../settings/tabs/sub-tabs";

// Sales › Time Tracking: time and the operational reports, one sub-tab each
// (?tab=operations), with what is recorded under either. Both reports' blocks
// stay in the page's one layout; the one whose sub-tab is closed is left out, as
// a block the code didn't render.
export function SalesTimeTrackingPage() {
  const { can } = usePermissions();
  const time = can("time.read");
  const operations = can("reports.operations.read");
  const page = (shown: "time" | "operations" | null) => (
    <PageGrid pageKey="sales.time-tracking" withheld={!shown}>
      {shown === "time" && <Block id="time" name="Time Reports" h={20}><TimeReports embedded /></Block>}
      {shown === "operations" && <Block id="operations" name="Operational Reports" h={20}><OperationalReports embedded /></Block>}
      <Block id="time-tracking-notice" name="Time Tracking Notice" h={8}><TimeTrackingNotice /></Block>
    </PageGrid>
  );
  const tabs = [
    ...(time ? [{ tab: "time", name: "Time Tracking", page: page("time") }] : []),
    ...(operations ? [{ tab: "operations", name: "Operational Reports", page: page("operations") }] : []),
  ];
  return <>
    <PageHeader pageKey="sales.time-tracking" title={<T id="sales.time-tracking.title">Time Tracking</T>} />
    {tabs.length ? <SubTabs copyKey="sales.time-tracking" tabs={tabs} /> : page(null)}
  </>;
}
