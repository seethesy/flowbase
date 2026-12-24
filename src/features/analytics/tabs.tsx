import type { ReactNode } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { EmptyState, Section } from "../../components/shared";
import { canSeePayments } from "../../../shared/visibility";
import { CashFlowCard } from "./cash-flow";
import { ClientValueReport } from "./client-value";
import { PartnersReport } from "./partners";
import { PricingSimulator } from "./pricing-simulator";
import { RevenueForecastCard } from "./revenue-forecast";
import { ScorecardReport } from "./scorecard";
import { VendorPriceHistory } from "./vendor-price-history";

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
      <Block id="scorecard" name="Scorecard" h={24} fit><ScorecardReport /></Block>
      <Block id="forecast" name="Revenue Forecast" h={16}><RevenueForecastCard /></Block>
      {/* What clients owe follows the rule for who sees an event's payments. */}
      {actor && canSeePayments(actor) && <Block id="cash-flow" name="Cash Flow" h={16}><CashFlowCard /></Block>}
    </PageGrid>
  );
}

export const ProfitabilityTab = () => (
  <PageGrid pageKey="analytics.profitability">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.profitability.coming">Event profit, profit per guest and pricing will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);

export const ClientsVenuesTab = () => (
  <PageGrid pageKey="analytics.clients-venues">
    <Block id="client-value" name="Client Lifetime Value" h={20}><ClientValueReport /></Block>
    <Block id="partners" name="Venues and Referral Partners" h={20}><PartnersReport /></Block>
  </PageGrid>
);

export const OperationsTab = () => (
  <PageGrid pageKey="analytics.operations">
    <Block id="vendor-prices" name="Vendor Price History" h={14}><VendorPriceHistory /></Block>
    <Block id="pricing-simulator" name="Pricing Simulator" h={14}><PricingSimulator /></Block>
  </PageGrid>
);
