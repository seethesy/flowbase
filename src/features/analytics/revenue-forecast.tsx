import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { LabelT, Plural, T, useCopy } from "../../app/copy";
import { useResource } from "../../app/useResource";
import type { ReportFilter } from "../../components/reports/filter-notes";
import { formatFigure } from "../../components/reports/format";
import { ReportCard } from "../../components/reports/report-card";
import { reportStatus, type ReportWords } from "../../components/reports/report-state";
import { addUp, colorSeries, type ReportData } from "../../components/reports/series";
import { Dialog } from "../../components/shared/dialog";
import { RecordBubble } from "../../components/shared/record-bubble";
import { Button } from "../../components/ui/button";
import { analyticsApi } from "../../services/analytics";
import { pipelineLabels, type PipelineStatus } from "../../../shared/pipeline";
import { weightOf, type LeadList, type RevenueForecast } from "../../../shared/revenue-forecast";
import { formatBusinessDate, formatLongDate } from "../../../shared/time";
import { useReportFilters } from "./filters";
import "./revenue-forecast.css";

// Overview's Revenue Forecast: the next twelve months by event month, what is
// booked and what open proposals are expected to add, whatever the page's
// Period. The server works it all out (shared/revenue-forecast.ts).
const ignores: readonly ReportFilter[] = ["period"];
const words: ReportWords = {
  none: <T id="analytics.forecast.none">No booked events or weighted proposals in the next twelve months.</T>,
  counted: (count) => <Plural id="analytics.forecast.counted" count={count} one="{count} booked event or open lead" other="{count} booked events and open leads" />,
};
const stageName = (stage: PipelineStatus) => <LabelT id="labels.pipeline-status" value={stage}>{pipelineLabels[stage]}</LabelT>;
const monthsTotal = (report: RevenueForecast, key: "confirmedCents" | "openCents" | "weightedCents") => addUp(report.months.map((month) => month[key]));

export function RevenueForecastCard() {
  const { types } = useReportFilters();
  const load = useResource(["analytics", "forecast", ...types], () => analyticsApi.forecast(types));
  const report = load.data;
  const today = report ? formatLongDate(report.today) : "";
  const asOf = useCopy("analytics.forecast.as-of", "As of {date}", { date: today });
  const names = {
    month: useCopy("analytics.forecast.month", "Month"),
    confirmed: useCopy("analytics.forecast.confirmed", "Confirmed"),
    open: useCopy("analytics.forecast.open", "Open Proposals"),
    weighted: useCopy("analytics.forecast.weighted", "Open Proposals, Weighted"),
    forecast: useCopy("analytics.forecast.forecast", "Forecast"),
  };
  const data: ReportData | null = report ? {
    category: names.month, unit: "money", totals: "sum", stackName: names.forecast,
    series: colorSeries([{ key: "confirmed", name: names.confirmed }, { key: "weighted", name: names.weighted }]),
    // "Dec 2026": short, so that more months are named under their bars.
    rows: report.months.map(({ month, confirmedCents, weightedCents }) => ({
      key: month, label: formatBusinessDate(`${month}-01`).replace(" 1,", ""), values: { confirmed: confirmedCents, weighted: weightedCents },
    })),
    columns: [{
      key: "open", name: names.open, unit: "money", after: "confirmed",
      values: Object.fromEntries(report.months.map(({ month, openCents }) => [month, openCents])), total: monthsTotal(report, "openCents"),
    }],
  } : null;
  const money = (cents: number | null) => formatFigure(cents ?? 0, "money");
  return (
    <ReportCard title={<T id="analytics.forecast.title">Revenue Forecast</T>} period={report ? asOf : ""} filters={types.length ? [types.join(", ")] : []}
      basis="event_month" status={reportStatus(load, ({ forecast }) => forecast)} data={data} chart={{ form: "stacked", totals: true }} words={words} ignores={ignores}
      summary={report && "value" in report.forecast && (
        <T id="analytics.forecast.summary" values={{
          forecast: money(report.forecast.value), confirmed: money(monthsTotal(report, "confirmedCents")), expected: money(monthsTotal(report, "weightedCents")),
        }}>{"{forecast} is forecast for the next twelve months: {confirmed} already booked and {expected} expected from open proposals."}</T>
      )}
      calculation={
        <T id="analytics.forecast.calculation">
          Confirmed is the value of booked events. Open proposals is the value of each open lead's current proposal, each lead counted once. Weighted, it is multiplied by the chance of booking at the lead's stage: of the leads that reached that stage and were booked or lost in the last twelve months, the share that booked. The chances are the company's, over every event type. The status a lead was imported with doesn't count. A stage with fewer than ten decided leads has no weight, and its proposals are left out of the forecast.
        </T>
      }>
      {report && <Notes report={report} today={today} />}
    </ReportCard>
  );
}

// Under the chart: the weights, the open proposals that have none, and the open
// leads that are in no month.
function Notes({ report, today }: { report: RevenueForecast; today: string }) {
  const weighted = report.weights.flatMap((stage) => {
    const weight = weightOf(stage);
    return weight === null ? [] : [{ ...stage, chance: formatFigure(weight * 100, "percent") }];
  });
  return (
    <div className="forecast-notes">
      {weighted.length > 0 && (
        <div>
          <p><T id="analytics.forecast.weights" values={{ date: today }}>{"Weights by stage, worked out {date}:"}</T></p>
          <ul className="forecast-weights">
            {weighted.map(({ stage, decided, chance }) => (
              <li key={stage}>
                <Plural id="analytics.forecast.weight" count={decided} values={{ stage: stageName(stage), chance }} one="{stage} {chance}, from {count} decided lead" other="{stage} {chance}, from {count} decided leads" />
              </li>
            ))}
          </ul>
        </div>
      )}
      {report.unweighted.map(({ stage, leads, cents }) => (
        <p key={stage}>
          <Plural id="analytics.forecast.unweighted" count={leads} values={{ stage: stageName(stage), amount: formatFigure(cents, "money") }}
            one="{stage}: {amount} from {count} open lead, not weighted, too little history"
            other="{stage}: {amount} from {count} open leads, not weighted, too little history" />
        </p>
      ))}
      <LeadLine list={report.noPrice} title={<T id="analytics.forecast.no-price.title">Open Leads With No Price</T>}>
        <Plural id="analytics.forecast.no-price" count={report.noPrice.count} one="{count} open lead has no price" other="{count} open leads have no price" />
      </LeadLine>
      <LeadLine list={report.noDate} title={<T id="analytics.forecast.no-date.title">Open Leads With No Event Date</T>}>
        <Plural id="analytics.forecast.no-date" count={report.noDate.count} one="{count} open lead has no event date" other="{count} open leads have no event date" />
      </LeadLine>
      <LeadLine list={report.passed} title={<T id="analytics.forecast.passed.title">Open Leads Whose Event Date Has Passed</T>}>
        <Plural id="analytics.forecast.passed" count={report.passed.count} one="{count} open lead has an event date that has passed" other="{count} open leads have an event date that has passed" />
      </LeadLine>
    </div>
  );
}

// How many leads the forecast leaves out, and which. Someone who may open none
// of them reads the count alone.
function LeadLine({ list, title, children }: { list: LeadList; title: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!list.count) return null;
  if (!list.leads.length) return <p>{children}</p>;
  const more = list.count - list.leads.length;
  return (
    <div>
      <Button type="button" variant="ghost" className="forecast-line" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span>{children}</span><ChevronRight size={14} aria-hidden="true" />
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={title}
        description={<T id="analytics.forecast.in-no-month">They are in no month of the forecast.</T>}>
        <ul className="forecast-leads">
          {list.leads.map((lead) => <li key={lead.id}><RecordBubble kind="lead" id={lead.id}>{lead.name}</RecordBubble></li>)}
        </ul>
        {more > 0 && <p><Plural id="analytics.forecast.more-leads" count={more} one="{count} more lead you can't open" other="{count} more leads you can't open" /></p>}
      </Dialog>
    </div>
  );
}
