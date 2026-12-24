import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { T } from "../../app/copy";
import { PageHeader } from "../../components/shared";
import { salesHeadingDefaultStatuses, salesHeadingStatuses } from "../../../shared/leads";
import { useLeadTable } from "../leads/lead-inbox";

// Sales › Pipeline: the leads table limited to the Sales heading's statuses
// (P Creation to Closed), with Lost behind the status filter. Each row is a
// lead and shows its event, once it has one, in the Event column.
export function SalesPipeline() {
  const { can } = usePermissions();
  return (
    <>
      <PageHeader pageKey="sales.pipeline" title={<T id="sales.pipeline.title">Pipeline</T>} eyebrow={<T id="heading-overview.sales.eyebrow">Sales</T>} />
      {can("leads.read") ? <PipelineTable /> : <PageGrid pageKey="sales.pipeline" withheld>{null}</PageGrid>}
    </>
  );
}

function PipelineTable() {
  const leads = useLeadTable({ heading: "sales", statuses: salesHeadingStatuses, shownByDefault: salesHeadingDefaultStatuses });
  return (
    <>
      <PageGrid pageKey="sales.pipeline">
        <Block id="lead-table" name="Leads Table" h={24}>{leads.table}</Block>
      </PageGrid>
      {leads.overlays}
    </>
  );
}
