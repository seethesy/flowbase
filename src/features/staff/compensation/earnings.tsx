import { Link } from "react-router-dom";
import { Wallet } from "lucide-react";
import type { Earnings, PastPaycheck, WaitingEvent } from "../../../../shared/compensation";
import { formatCents } from "../../../../shared/payments";
import type { PayResult } from "../../../../shared/pay-run";
import { weekLabel } from "../../../../shared/pay-periods";
import { formatBusinessDate, formatBusinessWeekdayDate } from "../../../../shared/time";
import { hoursText, type PeriodView } from "../../../../shared/work-hours";
import { T } from "../../../app/copy";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePagedList } from "../../../app/paging";
import { useResource } from "../../../app/useResource";
import { DataTable, EmptyState, ErrorText, LoadingSkeleton, PageHeader, Section } from "../../../components/shared";
import { TableScroll } from "../../../components/shared/table-scroll";
import type { ColumnDef } from "../../../components/shared/table-features";
import { usePhone } from "../../../components/shared/use-phone";
import { earningsApi } from "../../../services/compensation";
import { dayText, PayTile } from "./parts";
import { LineAmount, LineHours, LineName, LineRate, shownLines } from "./pay-lines";
import { NoSchedule, PeriodPicker, usePeriodParam } from "./period-picker";
import "./compensation.css";

// Compensation › Earnings: what a person is paid for a pay period, before taxes, and
// the paychecks before it. Only ever their own.
export function EarningsPage() {
  const [period, setPeriod] = usePeriodParam();
  const earnings = useResource(["earnings", period ?? "now"], () => earningsApi.get(period), { keepPrevious: true });
  const { data } = earnings;
  const shown = data?.view && data.pay ? { view: data.view, pay: data.pay } : null;
  return <>
    <PageHeader pageKey="compensation.earnings" foldAll={false} eyebrow={<T id="compensation.eyebrow">Compensation</T>} title={<T id="compensation.earnings.title">Earnings</T>}
      titleAside={<PeriodPicker view={data?.view} onChange={setPeriod} />} />
    <ErrorText message={earnings.error} />
    <PageGrid pageKey="compensation.earnings" columns={{ above: ["totals"], columns: [["this-period"], ["past-paychecks"]] }}>
      <Block id="totals" name="Totals" h={4} fold={false}>
        {!data ? <LoadingSkeleton compact /> : shown ? <EarningsTotals {...shown} /> : <section className="panel"><NoSchedule /></section>}
      </Block>
      <Block id="this-period" name="This Pay Period" h={14} fold={false}>
        <Section title={<T id="compensation.this-period">This Pay Period</T>}>
          {!data ? <LoadingSkeleton compact /> : <ThisPeriod pay={shown?.pay ?? null} waiting={data.waiting} />}
        </Section>
      </Block>
      <Block id="past-paychecks" name="Past Paychecks" h={14} fold={false}><PastPaychecks onOpen={(paycheck) => setPeriod(paycheck.start)} /></Block>
    </PageGrid>
  </>;
}

type Shown = { view: PeriodView; pay: NonNullable<Earnings["pay"]> };
function EarningsTotals({ view, pay }: Shown) {
  const phone = usePhone();
  const label = {
    date: <T id="compensation.paycheck-date">Paycheck Date</T>,
    total: <T id="compensation.total">Total</T>,
    approved: <T id="compensation.approved-so-far">Approved So Far</T>,
  };
  const paycheckDate = formatBusinessWeekdayDate(view.period.paycheckDate);
  if (phone) return <section className="panel pay-summary">
    <div className="section-heading"><h2>{paycheckDate}</h2><span className="pay-quiet">{label.date}</span></div>
    <p className="pay-summary__total"><span>{label.total}</span><strong>{formatCents(pay.totalCents)}</strong></p>
    <p><span>{label.approved}</span><strong>{formatCents(pay.approvedCents)}</strong></p>
  </section>;
  return <div className="pay-tiles" data-testid="earnings-totals">
    <PayTile label={label.date}>{paycheckDate}</PayTile>
    <PayTile label={<T id="compensation.total-hours">Total Hours</T>}>{hoursText(pay.hours)}</PayTile>
    <PayTile label={label.total}>{formatCents(pay.totalCents)}</PayTile>
    <PayTile label={label.approved}>{formatCents(pay.approvedCents)}</PayTile>
  </div>;
}

function ThisPeriod({ pay, waiting }: { pay: PayResult | null; waiting: readonly WaitingEvent[] }) {
  const phone = usePhone();
  const lines = pay ? shownLines(pay) : [];
  const total = <T id="compensation.total-before-taxes">Total Before Taxes</T>;
  return <>
    {!lines.length || !pay ? <EmptyState icon={Wallet} title={<T id="compensation.earnings.empty">No hours in this pay period yet.</T>} />
      : phone ? <ul className="pay-rows" data-testid="this-period">
        {lines.map((shown) => <li key={shown.key} className="pay-rows__line">
          <span className="pay-rows__parts"><LineRate shown={shown} times /><span className="pay-quiet"><LineName shown={shown} /></span></span><strong><LineAmount shown={shown} /></strong>
        </li>)}
        <li className="pay-rows__line pay-rows__total"><strong>{total}</strong><strong>{formatCents(pay.totalCents)}</strong></li>
      </ul>
      : <TableScroll><table className="pay-table" data-testid="this-period">
        <thead><tr>
          <th><T id="compensation.time.rate">Pay Rate</T></th>
          <th><T id="compensation.time.position">Position</T></th>
          <th data-numeric="true"><T id="compensation.time.hours"># of Hrs</T></th>
          <th data-numeric="true"><T id="compensation.amount">Amount</T></th>
        </tr></thead>
        <tbody>{lines.map((shown) => <tr key={shown.key}>
          <td><LineRate shown={shown} /></td>
          <td><LineName shown={shown} /></td>
          <td data-numeric="true"><LineHours shown={shown} /></td>
          <td data-numeric="true"><strong><LineAmount shown={shown} /></strong></td>
        </tr>)}</tbody>
        <tfoot><tr>
          <th colSpan={2} scope="row">{total}</th>
          <td data-numeric="true">{hoursText(pay.hours)}</td>
          <td data-numeric="true">{formatCents(pay.totalCents)}</td>
        </tr></tfoot>
      </table></TableScroll>}
    {waiting.length > 0 && <p className="pay-quiet pay-card-note" data-testid="not-confirmed">
      <T id="compensation.earnings.waiting" values={{ events: waiting.map((event) => `${event.eventTitle} (${dayText(event.date)})`).join(", ") }}>{"Not counted until you confirm your hours: {events}."}</T>{" "}
      <Link to="/compensation/hours"><T id="compensation.earnings.confirm-link">Confirm Your Hours</T></Link>
    </p>}
  </>;
}

const columns: ColumnDef<PastPaycheck, unknown>[] = [
  { accessorKey: "paycheckDate", header: "Paycheck Date", enableSorting: false, cell: ({ row }) => <strong>{formatBusinessDate(row.original.paycheckDate)}</strong> },
  { accessorKey: "start", header: "Pay Period", enableSorting: false, cell: ({ row }) => weekLabel(row.original) },
  { accessorKey: "hours", header: "# of Hrs", enableSorting: false, meta: { numeric: true }, cell: ({ row }) => hoursText(row.original.hours) },
  { accessorKey: "totalCents", header: "Amount", enableSorting: false, meta: { numeric: true }, cell: ({ row }) => <strong>{formatCents(row.original.totalCents)}</strong> },
];
// The approved periods, newest first, as they were when payroll was approved.
function PastPaychecks({ onOpen }: { onOpen: (paycheck: PastPaycheck) => void }) {
  const past = usePagedList(["earnings", "past"], earningsApi.past);
  return <Section title={<T id="compensation.past-paychecks">Past Paychecks</T>}>
    <ErrorText message={past.error} />
    {!past.error && <DataTable copyKey="compensation.past-paychecks" data={past.data ?? []} columns={columns} paging={past} search={false} onRow={onOpen} pageSize={10}
      label={<T id="compensation.paychecks">paychecks</T>}
      empty={{ icon: Wallet, title: <T id="compensation.past-paychecks.empty">Your paychecks show here once payroll is approved.</T> }}
      phoneCard={(paycheck) => <span className="pay-rows__line">
        <span>{formatBusinessDate(paycheck.paycheckDate)}<small className="pay-note"><T id="compensation.hours-short" values={{ hours: hoursText(paycheck.hours) }}>{"{hours} Hrs"}</T></small></span>
        <strong>{formatCents(paycheck.totalCents)}</strong>
      </span>} />}
  </Section>;
}
