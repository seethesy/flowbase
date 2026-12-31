import { Link } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { CalendarDays, Check, CircleDollarSign, TrendingUp, Trophy } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { Plural, T } from "../../app/copy";
import { ErrorText, KpiCard, LoadingSkeleton, PageHeader, RecordBubble, Section, EmptyState } from "../../components/shared";
import { proposalPath } from "../../../shared/proposals";
import { formatCents } from "../../../shared/payments";
import { formatBusinessDate } from "../../../shared/time";
import type { SalesOverview as Overview } from "../../../shared/sales";
import { salesApi } from "../../services/sales";
import "./sales-overview.css";

// Sales › Overview: four tiles and a short Needs action
// list, each as the viewer's role may see it. The pipeline table that used to
// sit here is its own tab, Sales › Pipeline (sales-pipeline.tsx).
// Cards an Admin placed around it stay on this page. A role that opens this
// page through another Sales tab but can't read leads sees only those cards,
// or "Nothing here for your role" when there are none.
export function SalesOverview() {
  const { can } = usePermissions();
  return (
    <>
      <PageHeader pageKey="sales.overview" title={<T id="heading-overview.sales.title">Sales Overview</T>} eyebrow={<T id="heading-overview.sales.eyebrow">Sales</T>} />
      {can("leads.read") ? <SalesReport /> : <PageGrid pageKey="sales.overview" withheld>{null}</PageGrid>}
    </>
  );
}

const percent = (rate: number | null) => (rate === null ? "—" : `${Math.round(rate * 100)}%`);
const dollars = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;

function SalesReport() {
  const overview = useResource(["sales-overview"], salesApi.overview);
  return (
    <PageGrid pageKey="sales.overview">
      <Block id="sales-tiles" name="Sales Tiles" h={6}>
        {overview.error ? <ErrorText message={overview.error} /> : !overview.data ? <LoadingSkeleton /> : <SalesTiles data={overview.data} />}
      </Block>
      <Block id="needs-action" name="Needs Action" h={10}>
        <Section title={<T id="sales.overview.needs-action">Needs Action</T>}
          action={<Link to="/leads"><T id="sales.overview.see-all-leads">See All Leads</T></Link>}>
          {overview.data && <NeedsAction items={overview.data.needsAction} />}
        </Section>
      </Block>
    </PageGrid>
  );
}

function SalesTiles({ data }: { data: Overview }) {
  const navigate = useNavigate();
  return (
    <div className="kpi-grid sales-overview-tiles">
      {data.bookedThisMonth && (
        <KpiCard
          label={<T id="sales.overview.booked-this-month">Booked This Month</T>}
          value={data.bookedThisMonth.count}
          icon={<Trophy size={19} />}
          comparison={data.bookedThisMonth.cents === null
            ? <T id="sales.overview.booked-value-unknown">No totals yet</T>
            : <T id="sales.overview.booked-value" values={{ value: dollars(data.bookedThisMonth.cents) }}>{"{value} booked value"}</T>}
          onClick={() => navigate("/events/overview")}
        />
      )}
      {data.pipelineCents !== null && (
        <KpiCard
          label={<T id="sales.overview.pipeline-value">Pipeline Value</T>}
          value={dollars(data.pipelineCents)}
          icon={<CircleDollarSign size={19} />}
          comparison={<T id="sales.overview.open-proposals">Open proposals</T>}
          onClick={() => navigate("/proposals")}
        />
      )}
      {data.conversion && (
        <KpiCard
          label={<T id="sales.overview.conversion">Conversion</T>}
          value={percent(data.conversion.rate)}
          icon={<TrendingUp size={19} />}
          comparison={<Plural id="sales.overview.conversion-detail" count={data.conversion.leads} values={{ converted: data.conversion.converted, leads: data.conversion.leads }} one="{converted} of {leads} lead, last 90 days" other="{converted} of {leads} leads, last 90 days" />}
          onClick={() => navigate("/leads/dashboard")}
        />
      )}
      {data.eventsNext7Days !== null && (
        <KpiCard
          label={<T id="sales.overview.events-next-7-days">Events in the Next 7 Days</T>}
          value={data.eventsNext7Days}
          icon={<CalendarDays size={19} />}
          comparison={<T id="sales.overview.booked-events">Booked events</T>}
          onClick={() => navigate("/events/overview")}
        />
      )}
    </div>
  );
}

function NeedsAction({ items }: { items: Overview["needsAction"] }) {
  if (!items.length) return <EmptyState icon={Check} title={<T id="sales.overview.nothing-needs-action">Nothing needs action.</T>} />;
  return (
    <ul className="sales-needs-action" aria-label="Needs Action">
      {items.map((item) => (
        <li key={`${item.kind}:${item.id}`}>
          {item.kind === "proposal" ? <RecordBubble kind="proposal" id={item.id} to={proposalPath(item.id)}>{item.title}</RecordBubble>
            : item.kind === "contract" ? <RecordBubble kind="event" id={item.eventId ?? item.id}>{item.title}</RecordBubble>
            : <RecordBubble kind="invoice" id={item.id}>{item.title}</RecordBubble>}
          <span className="sales-needs-action__why">
            {item.kind === "proposal" ? <T id="sales.overview.waiting-on-reply">Proposal waiting on a reply</T>
              : item.kind === "contract" ? <T id="sales.overview.contract-not-signed">Contract not signed</T>
              : <T id="sales.overview.invoice-due" values={{ amount: formatCents(item.amountCents ?? 0) }}>{"Invoice due: {amount}"}</T>}
          </span>
          {item.eventStartsAt && <span className="sales-needs-action__date">{formatBusinessDate(item.eventStartsAt)}</span>}
        </li>
      ))}
    </ul>
  );
}
