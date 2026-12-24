import { useState, type ReactNode } from "react";
import { cashFlowBy, OVERDUE, type CashFlow, type CashFlowGroup, type CashFlowReport, type CashFlowUnit, type DueInstallment } from "../../../shared/cash-flow";
import { scheduleKindLabels } from "../../../shared/payments";
import { formatBusinessDate, formatBusinessMonth, formatLongDate } from "../../../shared/time";
import { joined, LabelT, Plural, T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { formatCell, formatFigure, hasCents } from "../../components/reports/format";
import { ReportCard } from "../../components/reports/report-card";
import { reportStatus } from "../../components/reports/report-state";
import { colorSeries, type ReportData, type RowPick } from "../../components/reports/series";
import { AppDialog as Dialog, RecordBubble } from "../../components/shared";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { analyticsApi } from "../../services/analytics";
import "./cash-flow.css";

const EVERY = "every";
const money = (cents: number) => formatFigure(cents, "money");
// "Dec 21" and "Dec 2026": there are seven side by side.
const shortWeek = (date: string) => formatBusinessDate(date).replace(/, \d+$/, "");
const shortMonth = (date: string) => formatBusinessDate(date).replace(/ \d+,/, "");

const spans: Record<CashFlowUnit, ReactNode> = {
  week: <T id="analytics.cash-flow.six-weeks">the next six weeks</T>,
  month: <T id="analytics.cash-flow.six-months">the next six months</T>,
};

// The scheduled payments clients still owe, overdue first, then by the week or
// the month they are due. What has come in is beside them, never added to them.
export function CashFlowCard() {
  const load = useResource(["analytics", "cash-flow"], analyticsApi.cashFlow);
  const [by, setBy] = useState<CashFlowUnit>("week");
  // The group whose payments are open, or every one of them.
  const [opened, setOpened] = useState<string | null>(null);
  const report = load.data;
  const flow = report ? cashFlowBy(by, report) : null;
  const names = {
    overdue: useCopy("analytics.cash-flow.overdue", "Overdue"),
    week: useCopy("analytics.cash-flow.week-of", "Week of"),
    month: useCopy("analytics.cash-flow.month", "Month"),
    deposits: useCopy("analytics.cash-flow.deposits", "Deposits"),
    balances: useCopy("analytics.cash-flow.balances", "Remaining Balances"),
    due: useCopy("analytics.cash-flow.still-due", "Still Due"),
    received: useCopy("analytics.cash-flow.received", "Received"),
  };
  const showBy = useCopy("analytics.cash-flow.show-by", "Show Payments By");
  const units = [
    { value: "week", label: useCopy("analytics.cash-flow.by-week", "By Week") },
    { value: "month", label: useCopy("analytics.cash-flow.by-month", "By Month") },
  ] as const;
  const asOf = useCopy("analytics.cash-flow.as-of", "As of {date}", { date: report ? formatLongDate(report.today) : "" });

  const data: ReportData | null = flow && {
    category: names[by],
    unit: "money",
    totals: "sum",
    series: colorSeries([{ key: "deposits", name: names.deposits }, { key: "balances", name: names.balances }]),
    stackName: names.due,
    rows: flow.groups.map(({ key, depositCents, balanceCents }) => ({
      key,
      label: key === OVERDUE ? names.overdue : by === "week" ? shortWeek(key) : shortMonth(key),
      values: { deposits: depositCents, balances: balanceCents },
    })),
    columns: [{
      key: "received", name: names.received, unit: "money", total: flow.receivedCents,
      values: Object.fromEntries(flow.groups.map(({ key, receivedCents }) => [key, receivedCents])),
    }],
  };
  const groupOf = (key: string | null) => flow?.groups.find((group) => group.key === key);
  const pick: RowPick = {
    label: ({ key, label }) => (key === OVERDUE ? "Open the overdue payments" : `Open the payments due ${by === "week" ? "the week of" : "in"} ${label}`),
    onPick: ({ key }) => setOpened(key),
    can: ({ key }) => Boolean(groupOf(key)?.installments.length),
    all: { label: "Open every payment still due", onPick: () => setOpened(EVERY) },
  };
  const group = groupOf(opened);

  return (
    <>
      <ReportCard
        title={<T id="analytics.cash-flow.title">Cash Flow</T>}
        period={report ? asOf : ""}
        basis="due_date"
        status={reportStatus(load, (loaded) => cashFlowBy(by, loaded).status)}
        data={data}
        chart={{ form: "stacked", totals: true }}
        controls={!load.error && <SegmentedControl quiet label={showBy} value={by} options={units} onChange={setBy} />}
        summary={flow && <Summary flow={flow} span={spans[by]} />}
        words={{
          none: flow?.later
            ? <T id="analytics.cash-flow.none-yet" values={{ span: spans[by] }}>{"No payments are scheduled in {span}."}</T>
            : <T id="analytics.cash-flow.none">No payments are scheduled.</T>,
          counted: (count) => <Plural id="analytics.cash-flow.counted" count={count} one="{count} scheduled payment" other="{count} scheduled payments" />,
        }}
        calculation={<T id="analytics.cash-flow.calculation">What clients still owe on the payment schedules of Pending, Confirmed and Finished events, by the day each payment is due. Canceled and archived events are left out. What a client has paid goes to their oldest scheduled payment first, so a partial payment leaves the rest of it due. A payment past its due date is in Overdue and in no week or month; one due today is not overdue. Weeks start on Monday, and payments due after the last week or month shown are not counted. Received is every payment by the day it came in, canceled events' payments included, and is never added to what is due. What an invoice asks for past its event's schedule has no due date, so it is not counted.</T>}
        pick={pick}
        ignores={["period", "event_type"]}
      >
        {report && flow && <Notes report={report} flow={flow} by={by} />}
      </ReportCard>
      {opened === EVERY && flow && (
        <Installments title={<T id="analytics.cash-flow.every">Every Payment Still Due</T>} items={flow.installments} onClose={() => setOpened(null)} />
      )}
      {group && <Installments title={<GroupTitle group={group} by={by} />} items={group.installments} onClose={() => setOpened(null)} />}
    </>
  );
}

// What is due and what is overdue, each by its own name.
function Summary({ flow: { status, dueCents, overdueCents }, span }: { flow: CashFlow; span: ReactNode }) {
  const values = { total: "value" in status && money(status.value), due: money(dueCents), overdue: money(overdueCents), span };
  if (!overdueCents) return <T id="analytics.cash-flow.summary-due" values={values}>{"{due} is due in {span}. Nothing is overdue."}</T>;
  if (!dueCents) return <T id="analytics.cash-flow.summary-overdue" values={values}>{"{overdue} is overdue. Nothing is due in {span}."}</T>;
  return <T id="analytics.cash-flow.summary" values={values}>{"{total} is still due: {due} in {span}, and {overdue} overdue."}</T>;
}

// The lines under the chart: what has come in, what has no due date, and what
// this report leaves out.
function Notes({ report: { undated }, flow, by }: { report: CashFlowReport; flow: CashFlow; by: CashFlowUnit }) {
  const values = { amount: money(flow.receivedCents) };
  return (
    <div className="cash-flow-notes">
      <p>{by === "week"
        ? <T id="analytics.cash-flow.received-week" values={values}>{"Received so far this week: {amount}."}</T>
        : <T id="analytics.cash-flow.received-month" values={values}>{"Received so far this month: {amount}."}</T>}</p>
      {undated.invoices > 0 && (
        <p><Plural id="analytics.cash-flow.undated" count={undated.invoices} values={{ amount: money(undated.cents) }}
          one="{count} invoice asks for {amount} with no due date." other="{count} invoices ask for {amount} with no due date." /></p>
      )}
      <p><T id="analytics.cash-flow.in-only">Payments due in only. Expenses are not included.</T></p>
    </div>
  );
}

function GroupTitle({ group: { key }, by }: { group: CashFlowGroup; by: CashFlowUnit }) {
  if (key === OVERDUE) return <T id="analytics.cash-flow.overdue-payments">Overdue Payments</T>;
  return by === "week"
    ? <T id="analytics.cash-flow.due-week" values={{ date: formatBusinessDate(key) }}>{"Due the Week of {date}"}</T>
    : <T id="analytics.cash-flow.due-month" values={{ month: formatBusinessMonth(key) }}>{"Due in {month}"}</T>;
}

// The payments behind a total: they add up to it.
function Installments({ title, items, onClose }: { title: ReactNode; items: readonly DueInstallment[]; onClose: () => void }) {
  const total = items.reduce((all, item) => all + item.remainingCents, 0);
  const cents = hasCents(items.flatMap((item) => [item.remainingCents, item.amountCents]));
  const write = (value: number) => formatCell(value, "money", cents);
  return (
    <Dialog open onClose={onClose} size="md" title={title}
      description={<Plural id="analytics.cash-flow.list-total" count={items.length} values={{ amount: write(total) }}
        one="{amount} still owed on {count} scheduled payment." other="{amount} still owed on {count} scheduled payments." />}
      actions={<Button variant="outline" onClick={onClose}><T id="analytics.cash-flow.close">Close</T></Button>}>
      <ul className="cash-flow-list">
        {items.map((item) => (
          <li key={item.id}>
            <span className="cash-flow-list__records">
              <RecordBubble kind="event" id={item.eventId} to={`/events/${item.eventId}?tab=financials`}>{item.eventTitle}</RecordBubble>
              {item.invoice && <RecordBubble kind="invoice" id={item.invoice.id}>{item.invoice.number}</RecordBubble>}
            </span>
            <strong>{write(item.remainingCents)}</strong>
            <span className="cash-flow-list__what">
              {joined([<InstallmentName item={item} />, <T id="analytics.cash-flow.due-on" values={{ date: formatBusinessDate(item.dueDate) }}>{"Due {date}"}</T>])}
              {item.overdue && <> <span className="status-pill status-pill--error"><T id="analytics.cash-flow.overdue">Overdue</T></span></>}
            </span>
            {item.remainingCents < item.amountCents && (
              <span className="cash-flow-list__of"><T id="analytics.cash-flow.of-amount" values={{ amount: write(item.amountCents) }}>{"of {amount}"}</T></span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

// "Deposit", "Installment — Second third". One labelled with its own kind is
// said once, as on the event's Financials card.
function InstallmentName({ item: { kind, label } }: { item: DueInstallment }) {
  const name = scheduleKindLabels[kind];
  return <><LabelT id="labels.schedule-kind" value={kind}>{name}</LabelT>{label && label.trim().toLowerCase() !== name.toLowerCase() && ` — ${label}`}</>;
}
