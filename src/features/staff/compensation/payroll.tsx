import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Download, Wallet } from "lucide-react";
import { payrollCsvHeaders, payrollCsvRows, payrollTotals, type PayrollPerson, type PayrollView } from "../../../../shared/compensation";
import { formatCents } from "../../../../shared/payments";
import { companySettingsLink } from "../../../../shared/settings-tabs";
import { businessToday, formatBusinessDate, formatBusinessDateTime, formatBusinessWeekdayDate } from "../../../../shared/time";
import { hoursText, type PeriodView } from "../../../../shared/work-hours";
import { Plural, T, useCopy } from "../../../app/copy";
import { LayoutItem } from "../../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { AppDialog, Button, DataTable, ErrorText, LoadingSkeleton, NoAccess, PageHeader, Section } from "../../../components/shared";
import { promptDialog } from "../../../components/shared/dialog";
import type { ColumnDef } from "../../../components/shared/table-features";
import { payrollApi } from "../../../services/compensation";
import { csvFileName, downloadCsv, toCsv } from "../../../services/csv";
import { HoursStatusPill, None, OverPill, PayTile, PersonOf } from "./parts";
import { LineAmount, LineHours, LineName, LineRate, shownLines, type ShownLine } from "./pay-lines";
import { PayExceptionsCard } from "./pay-exceptions";
import { NoScheduleCard, PeriodPicker, usePeriodParam } from "./period-picker";
import "./compensation.css";

// Compensation › Payroll: what everyone is owed for a pay period at each pay rate,
// before taxes, and approving it. For people with the Staff Pay area.
export function PayrollPage() {
  return usePermissions().can("staff.pay.read") ? <PayrollScreen />
    : <NoAccess title={<T id="compensation.payroll.denied">You don't have access to payroll.</T>} backTo="/compensation/hours" />;
}

type Shown = PayrollView & { view: PeriodView };
function PayrollScreen() {
  const edit = usePermissions().can("staff.pay.write");
  const [period, setPeriod] = usePeriodParam();
  const payroll = useResource(["payroll", period ?? "now"], () => payrollApi.get(period), { keepPrevious: true });
  const { data } = payroll;
  const shown = data?.view ? { ...data, view: data.view } : null;
  const reload = () => payroll.reload();
  const exportCsv = () => shown && downloadCsv(csvFileName(`payroll-${shown.view.period.start}`), toCsv(payrollCsvHeaders, payrollCsvRows(shown)));
  return <>
    <PageHeader pageKey="staff.payroll" eyebrow={<T id="compensation.eyebrow">Compensation</T>} title={<T id="compensation.payroll.title">Payroll</T>}
      titleAside={<PeriodPicker view={data?.view} onChange={setPeriod} />}>
      {shown && <LayoutItem id="compensation.payroll.export" name="Export CSV">
        <Button variant="outline" disabled={!shown.people.length} onClick={exportCsv}><Download size={16} aria-hidden="true" /><T id="compensation.export">Export CSV</T></Button>
      </LayoutItem>}
      {shown && edit && <LayoutItem id="compensation.payroll.approve" name="Approve Payroll">
        {shown.approved ? <Reopen payroll={shown} onReopened={reload} /> : <Approve payroll={shown} onApproved={reload} />}
      </LayoutItem>}
    </PageHeader>
    <ErrorText message={payroll.error} />
    <PageGrid pageKey="staff.payroll">
      {(!data || shown) && <Block id="totals" name="Totals" h={4}>{shown ? <PayrollTiles payroll={shown} /> : <LoadingSkeleton compact />}</Block>}
      <Block id="pay" name="Staff Pay" h={20}>
        {data && !shown ? <NoScheduleCard title={<T id="compensation.payroll.staff-pay">Staff Pay</T>} /> : <StaffPayCard payroll={shown} />}
      </Block>
      {data && <Block id="exceptions" name="Pay Exceptions" h={12}>
        <PayExceptionsCard period={shown?.view.period ?? null} edit={edit} onChanged={reload} />
      </Block>}
    </PageGrid>
  </>;
}

function PayrollTiles({ payroll: { view, people } }: { payroll: Shown }) {
  const totals = payrollTotals(people);
  return <div className="pay-tiles" data-testid="payroll-totals">
    <PayTile label={<T id="compensation.paycheck-date">Paycheck Date</T>}>{formatBusinessWeekdayDate(view.period.paycheckDate)}</PayTile>
    <PayTile label={<T id="compensation.total-hours">Total Hours</T>}>{hoursText(totals.hours)}</PayTile>
    <PayTile label={<T id="compensation.total">Total</T>}>{formatCents(totals.totalCents)}</PayTile>
    <PayTile label={<T id="compensation.payroll.not-approved">Not Approved Yet</T>}><Plural id="compensation.payroll.people-count" count={totals.notApproved} one="{count} person" other="{count} people" /></PayTile>
  </div>;
}

// Staff Pay: a row per person, with a line inside it for each pay rate. Their pay
// exceptions are counted together under the table.
const linesOf = (person: PayrollPerson) => shownLines(person.pay, false);
function Stack({ person, children }: { person: PayrollPerson; children: (line: ShownLine) => React.ReactNode }) {
  const lines = linesOf(person);
  return lines.length ? <span className="pay-stack">{lines.map((line) => <span key={line.key}>{children(line)}</span>)}</span> : <None />;
}
const columns: ColumnDef<PayrollPerson, unknown>[] = [
  { accessorKey: "name", header: "Name", meta: { opensRecord: true }, cell: ({ row }) => <PersonOf person={row.original} /> },
  { id: "position", header: "Position", enableSorting: false, accessorFn: (person) => person.pay.lines.map((line) => line.position).join(" "), cell: ({ row }) => <Stack person={row.original}>{(line) => <LineName shown={line} />}</Stack> },
  { id: "rate", header: "Pay Rate", enableSorting: false, enableGlobalFilter: false, cell: ({ row }) => <Stack person={row.original}>{(line) => <LineRate shown={line} />}</Stack> },
  { id: "hours", header: "# of Hrs", enableSorting: false, enableGlobalFilter: false, meta: { numeric: true }, cell: ({ row }) => <Stack person={row.original}>{(line) => <LineHours shown={line} />}</Stack> },
  { id: "amount", header: "Amount", enableSorting: false, enableGlobalFilter: false, meta: { numeric: true }, cell: ({ row }) => <Stack person={row.original}>{(line) => <LineAmount shown={line} />}</Stack> },
  { id: "total-hours", header: "Total Hrs", meta: { numeric: true }, accessorFn: (person) => person.pay.hours, cell: ({ row }) => <TotalHours person={row.original} /> },
  { id: "total", header: "Total", meta: { numeric: true }, accessorFn: (person) => person.pay.linesCents, cell: ({ row }) => <strong>{formatCents(row.original.pay.linesCents)}</strong> },
  { id: "status", header: "Hours", accessorFn: (person) => person.status ?? "", cell: ({ row }) => (row.original.status ? <HoursStatusPill status={row.original.status} waits /> : <None />) },
];
const TotalHours = ({ person }: { person: PayrollPerson }) => <span className="pay-total-hours">{hoursText(person.pay.hours)}{person.over && <OverPill />}</span>;

function StaffPayCard({ payroll }: { payroll: Shown | null }) {
  const totals = payroll && payrollTotals(payroll.people);
  return <Section title={<T id="compensation.payroll.staff-pay">Staff Pay</T>}>
    {payroll?.approved && <p className="pay-quiet pay-card-note" data-testid="payroll-approved">
      <T id="compensation.payroll.approved-by" values={{ name: payroll.approved.by, when: formatBusinessDateTime(payroll.approved.at) }}>{"Approved by {name}, {when}. These amounts no longer change."}</T>
    </p>}
    <DataTable copyKey="payroll.pay" data={payroll?.people ?? []} columns={columns} loading={!payroll} allRows
      label={<T id="compensation.staff-hours.people">people</T>} labelOne={<T id="compensation.staff-hours.people-one">person</T>}
      empty={{ icon: Wallet, title: <T id="compensation.payroll.empty">Nobody has hours or pay in this pay period yet.</T> }}
      phoneCard={(person) => <span className="pay-card">
        <span className="pay-card__row"><PersonOf person={person} />{person.status && <HoursStatusPill status={person.status} waits />}</span>
        {linesOf(person).map((line) => <span key={line.key} className="pay-rows__line"><span className="pay-rows__parts"><LineRate shown={line} times /><span className="pay-quiet"><LineName shown={line} /></span></span><span><LineAmount shown={line} /></span></span>)}
        <span className="pay-rows__line"><TotalHours person={person} /><strong>{formatCents(person.pay.linesCents)}</strong></span>
      </span>} />
    {totals && payroll.people.length > 0 && <div className="pay-totals" data-testid="staff-pay-totals">
      <p><span><T id="compensation.pay-exceptions">Pay Exceptions</T></span><strong>{formatCents(totals.exceptionCents)}</strong></p>
      <p className="pay-totals__all"><span><T id="compensation.total-before-taxes">Total Before Taxes</T></span>
        <strong><span><T id="compensation.hours-short" values={{ hours: hoursText(totals.hours) }}>{"{hours} Hrs"}</T></span>{formatCents(totals.totalCents)}</strong></p>
    </div>}
  </Section>;
}

// Approve Payroll says first what isn't ready. A missing rate has to be set; the
// hours of the rest can be left out, and are paid in the next period.
function Approve({ payroll, onApproved }: { payroll: Shown; onApproved: () => void }) {
  const [open, setOpen] = useState(false);
  const early = businessToday() < payroll.view.period.end;
  const hint = useCopy("compensation.payroll.early", "You can approve payroll from {date}", { date: formatBusinessDate(payroll.view.period.end) });
  return <>
    <Button disabled={!payroll.people.length || early} title={early ? hint : undefined} onClick={() => setOpen(true)}><Check size={16} aria-hidden="true" /><T id="compensation.payroll.approve">Approve Payroll</T></Button>
    {open && <ApproveDialog payroll={payroll} onClose={() => setOpen(false)} onApproved={() => { setOpen(false); onApproved(); }} />}
  </>;
}
function ApproveDialog({ payroll: { view, people, notReady }, onClose, onApproved }: { payroll: Shown; onClose: () => void; onApproved: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const missing = notReady.missingRates.length > 0;
  const left = [
    { key: "not-confirmed", title: <T id="compensation.payroll.left-not-confirmed">Not Confirmed</T>, names: notReady.notConfirmed },
    { key: "not-submitted", title: <T id="compensation.payroll.left-not-submitted">Not Submitted</T>, names: notReady.notSubmitted },
    { key: "not-approved", title: <T id="compensation.payroll.left-not-approved">Not Approved</T>, names: notReady.notApproved },
  ].filter((group) => group.names.length > 0);
  const paid = people.reduce((sum, person) => sum + person.pay.approvedCents, 0);
  const approve = async () => {
    setSaving(true); setError("");
    try { await payrollApi.approve(view.period.start, left.length > 0); onApproved(); }
    catch (e) { setError((e as Error).message); setSaving(false); }
  };
  return <AppDialog open onClose={onClose} size="md" title={<T id="compensation.payroll.approve">Approve Payroll</T>}
    actions={<>
      <Button variant="outline" onClick={onClose}><T id="compensation.payroll.go-back">Go Back</T></Button>
      {!missing && <Button disabled={saving} onClick={() => void approve()}>
        {left.length ? <T id="compensation.payroll.approve-without">Approve Without These Hours</T> : <T id="compensation.payroll.approve">Approve Payroll</T>}
      </Button>}
    </>}>
    <ErrorText message={error} />
    {missing && <div className="pay-ready" data-testid="missing-rates">
      <strong><T id="compensation.payroll.missing-rates">Set these pay rates first</T></strong>
      <ul className="pay-list">{notReady.missingRates.map((name) => <li key={name}>{name}</li>)}</ul>
      <Link to={companySettingsLink("compensation")}><T id="compensation.payroll.open-rates">Open Company Settings › Setup › Compensation</T></Link>
    </div>}
    {left.length > 0 && <div className="pay-ready">
      <strong><T id="compensation.payroll.left-out">These hours aren't ready</T></strong>
      {left.map((group) => <p key={group.key}><span className="pay-quiet">{group.title}</span> {group.names.join(", ")}</p>)}
      {!missing && <p><T id="compensation.payroll.left-out-body">Approve without them and they go to the next pay period.</T></p>}
    </div>}
    {!missing && <p><T id="compensation.payroll.pays" values={{ total: formatCents(paid), date: formatBusinessDate(view.period.paycheckDate) }}>{"This approves {total} before taxes, with a paycheck date of {date}."}</T></p>}
  </AppDialog>;
}

function Reopen({ payroll, onReopened }: { payroll: Shown; onReopened: () => void }) {
  const [error, setError] = useState("");
  const locked = useCopy("compensation.payroll.locked", "A later pay period is approved");
  const label = useCopy("compensation.payroll.reason", "Reason");
  const reopen = async () => {
    setError("");
    const reason = await promptDialog({
      title: <T id="compensation.payroll.reopen-title">Reopen this payroll?</T>,
      body: <T id="compensation.payroll.reopen-body">Its paychecks are taken back until you approve it again, and its hours and rates can change.</T>,
      confirmLabel: <T id="compensation.payroll.reopen">Reopen</T>,
      input: { label, ariaLabel: label, maxLength: 500, required: true },
    });
    if (!reason) return;
    try { await payrollApi.reopen(payroll.view.period.start, reason); onReopened(); } catch (e) { setError((e as Error).message); }
  };
  return <><ErrorText message={error} />
    <span className="status-pill status-pill--success"><T id="compensation.payroll.approved">Approved</T></span>
    <Button variant="outline" disabled={payroll.approved?.locked} title={payroll.approved?.locked ? locked : undefined} onClick={() => void reopen()}><T id="compensation.payroll.reopen">Reopen</T></Button>
  </>;
}
