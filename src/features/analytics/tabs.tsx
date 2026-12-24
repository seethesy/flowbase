import type { ReactNode } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { EmptyState, Section } from "../../components/shared";
import { canSeePayments } from "../../../shared/visibility";
import { CashFlowCard } from "./cash-flow";
import { RevenueForecastCard } from "./revenue-forecast";
import { ScorecardReport } from "./scorecard";

// Each Analytics tab's reports: a page layout of its own whose blocks are the
// reports, so an Admin moves, hides and limits them by role in live edit. A
// report is a ReportCard (src/components/reports/) that reads useReportFilters.
// Until a tab has one, its block says what will be there.
const ComingReports = ({ children }: { children: ReactNode }) => (
  <Section title={<T id="analytics.coming.title">Reports</T>}>
    <EmptyState icon={ChartNoAxesCombined} title={children} />
  </Section>
);

export function OverviewTab() {
  const { actor } = usePermissions();
  return (
    <PageGrid pageKey="analytics.overview" columns={{ above: ["scorecard"], columns: [["forecast"], ["cash-flow"]] }}>
      <Block id="scorecard" name="Scorecard" h={24} fold={false} fit><ScorecardReport /></Block>
      <Block id="forecast" name="Revenue Forecast" h={16}><RevenueForecastCard /></Block>
      {/* What clients owe follows the rule for who sees an event's payments. */}
      {actor && canSeePayments(actor) && <Block id="cash-flow" name="Cash Flow" h={16}><CashFlowCard /></Block>}
    </PageGrid>
  );
}

export const SalesTab = () => (
  <PageGrid pageKey="analytics.sales">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.sales.coming">Booking rates, reply times and lead times will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);

export const ProfitabilityTab = () => (
  <PageGrid pageKey="analytics.profitability">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.profitability.coming">Event profit, profit per guest and pricing will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);

export const ClientsVenuesTab = () => (
  <PageGrid pageKey="analytics.clients-venues">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.clients-venues.coming">Client value, venues, referral partners and vendor prices will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);

export const OperationsTab = () => (
  <PageGrid pageKey="analytics.operations">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.operations.coming">Time saved, admin time and automations will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);
