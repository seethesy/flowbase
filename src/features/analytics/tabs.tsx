import type { ReactNode } from "react";
import { ChartNoAxesCombined } from "lucide-react";
import { T } from "../../app/copy";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { EmptyState, Section } from "../../components/shared";
import { PricingSimulator } from "./pricing-simulator";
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

export const OverviewTab = () => (
  <PageGrid pageKey="analytics.overview">
    <Block id="reports" name="Reports" h={10}>
      <ComingReports><T id="analytics.overview.coming">Revenue, profit, bookings and forecasts will appear here.</T></ComingReports>
    </Block>
  </PageGrid>
);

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
    <Block id="vendor-prices" name="Vendor Price History" h={14}><VendorPriceHistory /></Block>
    <Block id="pricing-simulator" name="Pricing Simulator" h={14}><PricingSimulator /></Block>
  </PageGrid>
);
