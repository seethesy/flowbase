import type { ReactNode } from "react";
import { analyticsScope } from "../../../../shared/policy";
import { eventTypeKey } from "../../../../shared/analytics";
import { describeRange } from "../../../../shared/report-periods";
import { T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { MultiFilter } from "../../../components/filter-row";
import { leadsApi } from "../../../services/leads";
import { useListLabels } from "../../common/list-fields";
import { useEventTypes, useReportFilters } from "../filters";

// What every card of the Sales tab covers: the page's period and event types,
// and only their own leads for a salesperson, which the card says.
export function useCardScope() {
  const { range, types } = useReportFilters();
  const { named } = useEventTypes();
  const { actor } = usePermissions();
  const own = Boolean(actor && analyticsScope(actor) === "own");
  const covers: ReactNode[] = [own && <T id="analytics.sales.own-leads">Your leads only</T>, named(types).join(", ")];
  return { asked: { ...range, types }, period: describeRange(range), covers, own };
}

// The lead sources to choose from: the company's list, the ones only the leads on
// show have, and any already chosen.
export function LeadSourceFilter({ found, value, onChange }: { found: readonly string[]; value: string[]; onChange: (sources: string[]) => void }) {
  const listed = useListLabels("lead_source");
  const sources = [...new Map([...found, ...value, ...listed].map((source) => [eventTypeKey(source), source])).values()].sort((a, b) => a.localeCompare(b));
  return <MultiFilter label={useCopy("analytics.sales.lead-source", "Lead Source")} value={value} onChange={onChange}
    options={sources.map((source) => ({ value: source, label: source, text: source }))} />;
}

const nobody: { id: string; name: string }[] = [];
// The salespeople to choose from; none for someone who sees only their own leads.
export function useSalespeople(own: boolean) {
  return useResource(["lead-owners"], leadsApi.owners, { enabled: !own }).data ?? nobody;
}
export function SalespersonFilter({ people, value, onChange }: { people: readonly { id: string; name: string }[]; value: string[]; onChange: (ids: string[]) => void }) {
  return <MultiFilter label={useCopy("analytics.sales.salesperson", "Salesperson")} value={value} onChange={onChange}
    options={people.map(({ id, name }) => ({ value: id, label: name, text: name }))} />;
}
