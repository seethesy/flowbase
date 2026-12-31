import { useState, type ReactNode } from "react";
import type { ColumnDef } from "../../../components/shared/table-features";
import { AlertTriangle, BarChart3, Clock, MousePointerClick, Repeat } from "lucide-react";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { Plural, T } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { showSaved } from "../../../app/saved-value";
import { usageStatusKey } from "../../../app/useUsageRecording";
import { CardPlaceholder, DataTable, EmptyState, ErrorText, KpiCard, Section } from "../../../components/shared";
import { confirmDialog } from "../../../components/shared/dialog";
import { Dropdown } from "../../../components/ui/Dropdown";
import { RoundCheck } from "../../../components/ui/round-check";
import { usageApi } from "../../../services/app-usage";
import { rolesApi } from "../../../services/roles";
import { roleLabel } from "../../../services/users";
import { USAGE_DETAIL_DAYS, USAGE_TOTALS_MONTHS, usageNameLabel, type UsageStatus } from "../../../../shared/app-usage";
import {
  journeyStepLabels,
  usageWorkflows,
  type UsageCell,
  type UsageReport,
  type UsageReportQuery,
} from "../../../../shared/app-usage-reports";
import { roles as builtinRoles } from "../../../../shared/access";
import { addLocalDays, businessToday } from "../../../../shared/time";
import "../app-analytics.css";

// Developer › App analytics (Software Engineer only): where the app costs the team time,
// from counts and timings that name no one. Every figure comes from
// GET /api/app-usage/report; a figure built from too few people comes back
// without its number and shows "Not enough people to show this".

const ranges = [
  { key: "7", days: 7, label: "Last 7 Days" },
  { key: "30", days: 30, label: "Last 30 Days" },
  { key: "90", days: 90, label: "Last 90 Days" },
  { key: "365", days: 365, label: "Last 12 Months" },
] as const;
type RangeKey = (typeof ranges)[number]["key"];

const queryOf = (range: RangeKey, role: string): UsageReportQuery => {
  const to = businessToday();
  const days = ranges.find((each) => each.key === range)!.days;
  return { from: addLocalDays(to, -(days - 1)), to, ...(role ? { role } : {}) };
};

// 45 s, 12 min, 1.5 h.
export function usageDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.round((minutes / 60) * 10) / 10} h`;
}
// Hours as hours up to two days, then days: 5.2 h, 2.1 d.
export const usageHours = (hours: number) => (hours < 48 ? `${hours} h` : `${Math.round((hours / 24) * 10) / 10} d`);
const round1 = (value: number) => Math.round(value * 10) / 10;

const fewPeople = <T id="settings.analytics.few-people">Not enough people to show this</T>;
const detailOnly = <T id="settings.analytics.detail-only" values={{ days: USAGE_DETAIL_DAYS }}>{"Only for the last {days} days"}</T>;
// A cell's figure, or why it has none.
function cell<V>(value: UsageCell<V>, show: (value: V) => ReactNode): ReactNode {
  if (value.state === "few_people") return fewPeople;
  if (value.state === "detail_only") return detailOnly;
  return show(value.value);
}
const dash = "—";

export function AppAnalyticsTab() {
  const [range, setRange] = useState<RangeKey>("30");
  const [role, setRole] = useState("");
  const report = useResource(["app-usage-report", range, role], () => usageApi.report(queryOf(range, role)));
  const roleList = useResource(["roles"], () => rolesApi.list(), { reference: true });
  const roleOptions = roleList.data
    ? roleList.data.filter((each) => !each.archived).map((each) => ({ key: each.key, label: each.label }))
    : builtinRoles.map((key) => ({ key, label: roleLabel(key) }));
  const data = report.data;
  const status = data?.collection;
  const loading = !data && !report.error;
  return (
    <PageGrid pageKey="settings.analytics">
      <Block id="filters" name="Filters" h={3}>
        <div className="analytics-filters">
          <label>
            <span><T id="settings.analytics.range">Dates</T></span>
            <Dropdown aria-label="Dates" value={range} onChange={(event) => setRange(event.target.value as RangeKey)}>
              {ranges.map((each) => <option key={each.key} value={each.key}>{each.label}</option>)}
            </Dropdown>
          </label>
          <label>
            <span><T id="settings.analytics.role">Role</T></span>
            <Dropdown aria-label="Role" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="">All Roles</option>
              {roleOptions.map((each) => <option key={each.key} value={each.key}>{each.label}</option>)}
            </Dropdown>
          </label>
        </div>
        <ErrorText message={report.error} />
        {status && !status.collecting && <CollectionOff status={status} onChanged={report.reload} />}
        {data?.status === "empty" && (
          <EmptyState compact icon={BarChart3} title={<T id="settings.analytics.empty">No usage recorded in this range yet.</T>} />
        )}
        {data?.status === "few_people" && <p className="analytics-note" role="status">{fewPeople}</p>}
      </Block>
      <Block id="headline" name="Headline Figures" h={6}>
        {loading ? <CardPlaceholder variant="stat" /> : <Headline report={data} />}
      </Block>
      <Block id="journey" name="From Inquiry to Booked" h={6}>
        <Section title={<T id="settings.analytics.journey.title">From Inquiry to Booked</T>}>
          {loading ? <CardPlaceholder lines={2} /> : <Journey report={data} />}
        </Section>
      </Block>
      <Block id="automation" name="Repeated By Hand" h={8}>
        <Section title={<T id="settings.analytics.automation.title">Repeated By Hand: Automation Candidates</T>}>
          {loading ? <CardPlaceholder lines={4} /> : <Automation report={data} />}
        </Section>
      </Block>
      <Block id="workflows" name="Workflows" h={8}>
        <Section title={<T id="settings.analytics.workflows.title">Workflows</T>}>
          {loading ? <CardPlaceholder lines={4} /> : <Workflows report={data} />}
        </Section>
      </Block>
      <Block id="collection" name="Collection" h={4}>
        <Section title={<T id="settings.analytics.collection.title">Collection</T>}>
          {status ? <Collection status={status} onChanged={report.reload} /> : <CardPlaceholder lines={1} />}
        </Section>
      </Block>
    </PageGrid>
  );
}

// ---- Headline tiles ---------------------------------------------------------------------------

const noFigures = (report: UsageReport | undefined) => !report || report.status !== "ok" || !report.headline;

function Headline({ report }: { report: UsageReport | undefined }) {
  const headline = noFigures(report) ? null : report!.headline!;
  // A tile's number, or a dash when the cell has none.
  const number = <V,>(value: UsageCell<V> | undefined, show: (value: V) => string | number | null): string | number =>
    value?.state === "ok" ? show(value.value) ?? dash : dash;
  // A tile's bottom line: why there is no figure, or `line`.
  const bottom = (value: UsageCell<unknown> | undefined, line: () => ReactNode): ReactNode =>
    !value ? dash : value.state === "few_people" ? fewPeople : value.state === "detail_only" ? detailOnly : line();
  // A change from the range before, in words.
  const changeLine = (change: number | null, words: (amount: number, less: boolean) => ReactNode) =>
    change === null ? <T id="settings.analytics.no-earlier">No earlier range to compare</T>
      : change === 0 ? <T id="settings.analytics.same">Same as the range before</T>
      : words(Math.abs(change), change < 0);
  const active = headline?.activePerJob;
  const clicks = headline?.clicksPerJob;
  const response = headline?.firstResponseHours;
  const errors = headline?.errors;
  return (
    <div className="kpi-grid analytics-tiles">
      <KpiCard icon={<Clock size={16} />}
        label={<T id="settings.analytics.tile.active">Active Time Per Booked Job</T>}
        value={number(active, (value) => (value.median === null ? null : usageDuration(value.median)))}
        comparison={bottom(active, () => active?.state === "ok" && changeLine(active.value.change, (amount, less) =>
          <T id="settings.analytics.tile.active-change" values={{ amount: usageDuration(amount), direction: less ? "less" : "more" }}>{"{amount} {direction} than the range before"}</T>))} />
      <KpiCard icon={<MousePointerClick size={16} />}
        label={<T id="settings.analytics.tile.clicks">Clicks Per Booked Job</T>}
        value={number(clicks, (value) => (value.median === null ? null : round1(value.median)))}
        comparison={bottom(clicks, () => clicks?.state === "ok" && changeLine(clicks.value.change, (amount, less) =>
          <Plural id="settings.analytics.tile.clicks-change" count={round1(amount)} values={{ amount: round1(amount), direction: less ? "fewer" : "more" }} one="{amount} {direction} click than the range before" other="{amount} {direction} clicks than the range before" />))} />
      <KpiCard icon={<Repeat size={16} />}
        label={<T id="settings.analytics.tile.first-response">Inquiry to First Response</T>}
        value={number(response, (hours) => (hours === null ? null : `${hours} h`))}
        comparison={bottom(response, () => <T id="settings.analytics.tile.first-response-note">Median, in working hours (Mon–Fri, 9 AM–5 PM)</T>)} />
      <KpiCard icon={<AlertTriangle size={16} />}
        label={<T id="settings.analytics.tile.errors">Errors Shown to Staff</T>}
        value={number(errors, (value) => value.count)}
        comparison={bottom(errors, () => errors?.state === "ok" && (errors.value.top
          ? <T id="settings.analytics.tile.errors-top" values={{ count: errors.value.top.count, control: usageNameLabel(errors.value.top.name) }}>{"{count} on {control}"}</T>
          : <T id="settings.analytics.tile.errors-none">No control stands out</T>))} />
    </div>
  );
}

// ---- Journey ----------------------------------------------------------------------------------

function Journey({ report }: { report: UsageReport | undefined }) {
  if (noFigures(report) || !report!.journey) return <p className="analytics-note">{report?.status === "few_people" ? fewPeople : dash}</p>;
  return <>
    <ol className="analytics-journey">
      {report!.journey.map(({ step, figure }) => (
        <li key={step}>
          <span className="analytics-journey__step">{journeyStepLabels[step]}</span>
          <strong>{cell(figure, (value) => value.medianHours === null ? `${value.leads}` : `${value.leads} · ${usageHours(value.medianHours)}`)}</strong>
        </li>
      ))}
    </ol>
    <p className="analytics-caption">
      <T id="settings.analytics.journey.caption">Leads that arrived in the range and reached each step, then the median time from the step before. A lead that skips a step still counts at the steps before.</T>
    </p>
  </>;
}

// ---- Automation candidates --------------------------------------------------------------------

type SequenceRow = NonNullable<UsageReport["automation"]>["rows"][number] & { id: string };
const sequenceLabel = (row: SequenceRow) => row.sequence.map(usageNameLabel).join(" → ");
const sequenceColumns: ColumnDef<SequenceRow, unknown>[] = [
  { id: "sequence", header: "Sequence", accessorFn: sequenceLabel },
  { id: "times", header: "Times", accessorFn: (row) => row.times, cell: ({ row }) => `${row.original.times} of ${row.original.of}`, meta: { numeric: true } },
  { id: "median", header: "Median Time", accessorFn: (row) => row.medianMs, cell: ({ row }) => usageDuration(row.original.medianMs), meta: { numeric: true } },
  { id: "total", header: "Total", accessorFn: (row) => row.totalMs, cell: ({ row }) => usageDuration(row.original.totalMs), meta: { numeric: true } },
];

function Automation({ report }: { report: UsageReport | undefined }) {
  if (noFigures(report) || !report!.automation) return <p className="analytics-note">{report?.status === "few_people" ? fewPeople : dash}</p>;
  if (!report!.automation.available) return <p className="analytics-note">{detailOnly}</p>;
  const rows = report!.automation.rows.map((row) => ({ ...row, id: row.sequence.join(">") }));
  return <>
    <p className="analytics-caption">
      <T id="settings.analytics.automation.caption">Two or three steps that at least three people did in a row at least ten times. Times is how often the sequence followed its first step. Longest total first.</T>
    </p>
    <DataTable data={rows} columns={sequenceColumns} search={false} copyKey="settings.analytics.automation" allRows
      empty={<T id="settings.analytics.automation.empty">No sequence is repeated often enough yet.</T>}
      phoneCard={(row) => (
        <dl className="analytics-card">
          <dt><T id="settings.analytics.automation.sequence">Sequence</T></dt><dd>{sequenceLabel(row)}</dd>
          <dt><T id="settings.analytics.automation.times">Times</T></dt><dd><T id="settings.analytics.automation.times-of" values={{ times: row.times, of: row.of }}>{"{times} of {of}"}</T></dd>
          <dt><T id="settings.analytics.automation.median">Median Time</T></dt><dd>{usageDuration(row.medianMs)}</dd>
          <dt><T id="settings.analytics.automation.total">Total</T></dt><dd>{usageDuration(row.totalMs)}</dd>
        </dl>
      )} />
  </>;
}

// ---- Workflows --------------------------------------------------------------------------------

type WorkflowRow = NonNullable<UsageReport["workflows"]>[number] & { id: string };
const count = (value: UsageCell<number>) => cell(value, (n) => n);
const workflowFigures = (row: WorkflowRow) => ({
  completed: count(row.completed),
  abandoned: count(row.abandoned),
  active: cell(row.medianActiveMs, (ms) => (ms === null ? dash : usageDuration(ms))),
  clicks: cell(row.medianClicks, (n) => (n === null ? dash : round1(n))),
  repeats: cell(row.repeatsPerRun, (n) => (n === null ? dash : n)),
  errors: count(row.errors),
});
const okNumber = (value: UsageCell<number | null>) => (value.state === "ok" ? value.value ?? -1 : -1);
const workflowColumns: ColumnDef<WorkflowRow, unknown>[] = [
  { id: "workflow", header: "Workflow", accessorFn: (row) => usageWorkflows[row.workflow].label },
  { id: "completed", header: "Completed", accessorFn: (row) => okNumber(row.completed), cell: ({ row }) => workflowFigures(row.original).completed, meta: { numeric: true } },
  { id: "abandoned", header: "Abandoned", accessorFn: (row) => okNumber(row.abandoned), cell: ({ row }) => workflowFigures(row.original).abandoned, meta: { numeric: true } },
  { id: "active", header: "Median Active Time", accessorFn: (row) => okNumber(row.medianActiveMs), cell: ({ row }) => workflowFigures(row.original).active, meta: { numeric: true } },
  { id: "clicks", header: "Median Clicks", accessorFn: (row) => okNumber(row.medianClicks), cell: ({ row }) => workflowFigures(row.original).clicks, meta: { numeric: true } },
  { id: "repeats", header: "Repeated Steps", accessorFn: (row) => okNumber(row.repeatsPerRun), cell: ({ row }) => workflowFigures(row.original).repeats, meta: { numeric: true } },
  { id: "errors", header: "Errors", accessorFn: (row) => okNumber(row.errors), cell: ({ row }) => workflowFigures(row.original).errors, meta: { numeric: true } },
];

function Workflows({ report }: { report: UsageReport | undefined }) {
  if (noFigures(report) || !report!.workflows) return <p className="analytics-note">{report?.status === "few_people" ? fewPeople : dash}</p>;
  const rows = report!.workflows.map((row) => ({ ...row, id: row.workflow }));
  return <>
    <p className="analytics-caption">
      <T id="settings.analytics.workflows.caption">A run starts at the workflow's first step and ends at its last on the same job. A run not finished within 7 days is abandoned. Repeated steps are per run.</T>
    </p>
    <DataTable data={rows} columns={workflowColumns} search={false} copyKey="settings.analytics.workflows" allRows
      phoneCard={(row) => {
        const figures = workflowFigures(row);
        return (
          <dl className="analytics-card">
            <dt className="analytics-card__title">{usageWorkflows[row.workflow].label}</dt><dd />
            <dt><T id="settings.analytics.workflows.completed">Completed</T></dt><dd>{figures.completed}</dd>
            <dt><T id="settings.analytics.workflows.abandoned">Abandoned</T></dt><dd>{figures.abandoned}</dd>
            <dt><T id="settings.analytics.workflows.active">Median Active Time</T></dt><dd>{figures.active}</dd>
            <dt><T id="settings.analytics.workflows.clicks">Median Clicks</T></dt><dd>{figures.clicks}</dd>
            <dt><T id="settings.analytics.workflows.repeats">Repeated Steps</T></dt><dd>{figures.repeats}</dd>
            <dt><T id="settings.analytics.workflows.errors">Errors</T></dt><dd>{figures.errors}</dd>
          </dl>
        );
      }} />
  </>;
}

// ---- Collection -------------------------------------------------------------------------------

async function setCollection(enabled: boolean, onChanged: () => void) {
  const status = await usageApi.setCollection(enabled);
  showSaved(usageStatusKey, status);
  onChanged();
}

// At the top while nothing is collected: why, and the switch to turn it on.
function CollectionOff({ status, onChanged }: { status: UsageStatus; onChanged: () => void }) {
  const [error, setError] = useState("");
  return (
    <div className="analytics-off" role="status">
      {!status.enabled
        ? <>
          <span><T id="settings.analytics.off">Collection is off. Nothing new is counted.</T></span>
          <label className="analytics-switch">
            <RoundCheck role="switch" checked={false} onChange={() => void setCollection(true, onChanged).catch((cause: Error) => setError(cause.message))} />
            <span><T id="settings.analytics.turn-on">Turn on Collection</T></span>
          </label>
        </>
        : <span><T id="settings.analytics.not-set-up">Collection is on, but the server isn't set up to count yet.</T></span>}
      <ErrorText message={error} />
    </div>
  );
}

function Collection({ status, onChanged }: { status: UsageStatus; onChanged: () => void }) {
  const [error, setError] = useState("");
  const toggle = async (enabled: boolean) => {
    setError("");
    if (!enabled) {
      const sure = await confirmDialog({
        title: <T id="settings.analytics.confirm-off.title">Turn off collection?</T>,
        body: <T id="settings.analytics.confirm-off.body">{"{crmName} stops counting active time, clicks, steps and errors for everyone. What is already kept stays until it ages out."}</T>,
        confirmLabel: <T id="settings.analytics.confirm-off.confirm">Turn Off</T>,
      });
      if (!sure) return;
    }
    await setCollection(enabled, onChanged).catch((cause: Error) => setError(cause.message));
  };
  return (
    <div className="analytics-collection">
      <p>
        {status.collecting
          ? <T id="settings.analytics.collection.on">On.</T>
          : status.enabled
          ? <T id="settings.analytics.collection.waiting">On, waiting for the server to be set up.</T>
          : <T id="settings.analytics.collection.off">Off.</T>}{" "}
        <T id="settings.analytics.collection.kept" values={{ days: USAGE_DETAIL_DAYS, months: USAGE_TOTALS_MONTHS }}>{"Keeps {days} days of detail and {months} months of daily totals."}</T>
      </p>
      <label className="analytics-switch">
        <RoundCheck role="switch" checked={status.enabled} onChange={(event) => void toggle(event.target.checked)} />
        <span><T id="settings.analytics.collection.switch">Collect Usage for the Whole Company</T></span>
      </label>
      <ErrorText message={error} />
    </div>
  );
}
