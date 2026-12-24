import { useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Target } from "lucide-react";
import { answerValue, eventTypeKey, figureDateBasis, figureKinds, type Answer } from "../../../shared/analytics";
import { describeRange } from "../../../shared/report-periods";
import { changeOnLastYear, compareUnits, periodNames, scorecardFigures, trendRange, type Scorecard, type ScorecardFigure } from "../../../shared/scorecard";
import { Plural, shownText, T, useCopy, useLiveEdit } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { formatChange, formatFigure, roundedMove } from "../../components/reports/format";
import { ReportCard } from "../../components/reports/report-card";
import { hasNumber, reportStatus, type ReportWords } from "../../components/reports/report-state";
import type { RowPick } from "../../components/reports/series";
import { StatTile } from "../../components/reports/stat-tile";
import { BlockFoldConfigContext, BlockFoldContext } from "../../components/shared/card-fold";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { analyticsApi } from "../../services/analytics";
import { useReportFilters } from "./filters";
import { allowedFigures, firstView, isCompared, scorecardData, scorecardSpans, unitOf, type ScorecardView } from "./scorecard-data";
import { TargetsForm } from "./targets-form";
import "./scorecard.css";

const names: Record<ScorecardFigure, ReactNode> = {
  revenue: <T id="analytics.scorecard.revenue">Revenue</T>,
  profit: <T id="analytics.scorecard.profit">Profit</T>,
  margin: <T id="analytics.scorecard.margin">Margin</T>,
  bookings: <T id="analytics.scorecard.bookings">Bookings</T>,
  average_event_value: <T id="analytics.scorecard.average-event-value">Average Event Value</T>,
};
// In a sentence.
const spoken: Record<ScorecardFigure, ReactNode> = {
  revenue: <T id="analytics.scorecard.revenue-was">revenue was</T>,
  profit: <T id="analytics.scorecard.profit-was">profit was</T>,
  margin: <T id="analytics.scorecard.margin-was">margin was</T>,
  bookings: <T id="analytics.scorecard.bookings-were">bookings were</T>,
  average_event_value: <T id="analytics.scorecard.average-event-value-was">average event value was</T>,
};
const calculations: Record<ScorecardFigure, ReactNode> = {
  revenue: <T id="analytics.scorecard.revenue-how">The revenue of finished events, by the day of the event. An event's revenue is the one on its Financials card.</T>,
  profit: <T id="analytics.scorecard.profit-how">Revenue minus recorded costs, for finished events whose costs are marked complete, by the day of the event.</T>,
  margin: <T id="analytics.scorecard.margin-how">Profit as a percentage of revenue, for finished events whose costs are marked complete, by the day of the event.</T>,
  bookings: <T id="analytics.scorecard.bookings-how">Leads that became booked, by the day they were first booked.</T>,
  average_event_value: <T id="analytics.scorecard.average-event-value-how">What the leads booked are worth, divided by how many there are, by the day they were first booked.</T>,
};
const byRows: Record<"month" | "quarter" | "season" | "type", ReactNode> = {
  month: <T id="analytics.scorecard.by-month">By Month</T>,
  quarter: <T id="analytics.scorecard.by-quarter">By Quarter</T>,
  season: <T id="analytics.scorecard.by-season">By Season</T>,
  type: <T id="analytics.scorecard.by-event-type">By Event Type</T>,
};

// The records behind a figure, and what it says without any.
function wordsOf(figure: ScorecardFigure, period: string): ReportWords {
  if (figureDateBasis(figure) === "booking_date")
    return {
      none: <T id="analytics.scorecard.no-bookings" values={{ period }}>{"No bookings in {period}."}</T>,
      counted: (count) => <Plural id="analytics.scorecard.counted-bookings" count={count} one="{count} booking" other="{count} bookings" />,
    };
  return {
    none: <T id="analytics.scorecard.no-events" values={{ period }}>{"No finished events in {period}."}</T>,
    counted: (count) => <Plural id="analytics.scorecard.counted-events" count={count} one="{count} finished event" other="{count} finished events" />,
  };
}

// Analytics › Overview's first report: five figures for the period, each beside
// last year and its target, and one of them as a chart across the year. What the
// chart shows is chosen here; the period and the event types are the page's.
export function ScorecardReport() {
  const { range, types, set } = useReportFilters();
  const { can } = usePermissions();
  const live = useLiveEdit();
  const load = useResource(["analytics", "scorecard", range.from, range.to, types], () => analyticsApi.scorecard(range, types), { keepPrevious: true });
  const [view, setView] = useState<ScorecardView>(firstView);
  const change = (next: Partial<ScorecardView>) => setView((now) => ({ ...now, ...next }));
  // The page as it was before one event type was opened from the chart.
  const [back, setBack] = useState<{ type: string; types: string[]; view: ScorecardView } | null>(null);
  const [targets, setTargets] = useState(false);
  // The button that opened a type, or went back, goes away: the focus stays in the card.
  const root = useRef<HTMLDivElement>(null);
  const keepFocus = () => root.current?.querySelector<HTMLElement>(".report-controls [role=combobox]")?.focus();
  const report = load.data;
  const words = {
    figures: Object.fromEntries(scorecardFigures.map((figure) => [figure, shownText(live, names[figure])])) as Record<ScorecardFigure, string>,
    target: useCopy("analytics.scorecard.target", "Target"),
    change: useCopy("analytics.scorecard.change", "Change"),
    percentage: useCopy("analytics.scorecard.percent-change", "% Change"),
    noType: useCopy("analytics.scorecard.no-type", "No Event Type"),
    now: useCopy("analytics.scorecard.this-period", "This Period"),
    before: useCopy("analytics.scorecard.year-before", "The Year Before"),
  };
  const units = {
    month: useCopy("analytics.scorecard.month", "Month"),
    quarter: useCopy("analytics.scorecard.quarter", "Quarter"),
    season: useCopy("analytics.scorecard.season", "Season"),
  };
  const labels = {
    type: useCopy("analytics.scorecard.event-type", "Event Type"),
    group: useCopy("analytics.scorecard.group-by", "Group By"),
    compare: useCopy("analytics.scorecard.compare-by", "Compare By"),
  };

  const shown = report ? allowedFigures(report) : scorecardFigures;
  const unit = unitOf(view);
  const compared = isCompared(view);
  // The figure the card counts its records by.
  const figure = view.both ? "revenue" : view.figure;
  const period = describeRange(report ?? range);
  const covers = describeRange(report ? scorecardSpans(report, view).total : trendRange(range));
  // Pressed from the chart, and still what the page is about.
  const opened = back && types.length === 1 && eventTypeKey(types[0]) === back.type ? back : null;
  const pick: RowPick | undefined = view.byType ? {
    label: ({ label }) => `Show only ${label}`,
    can: ({ key }) => key !== "",
    onPick: ({ key, label }) => {
      setBack({ type: key, types, view });
      change({ byType: false });
      set({ types: [label] });
      keepFocus();
    },
  } : undefined;

  return (
    <div className="scorecard" ref={root}>
      <div className="scorecard__top">
        <div className="scorecard__summary" aria-live="polite">
          {report && <Summary report={report} view={view} />}
          {report && <Elapsed report={report} />}
        </div>
        {can("analytics.targets") && (
          <Button type="button" variant="outline" onClick={() => setTargets(true)}><Target size={15} aria-hidden="true" /><T id="analytics.scorecard.set-targets">Set Targets</T></Button>
        )}
      </div>
      <div className="scorecard__body">
        {/* What couldn't be loaded says so once, in the card. */}
        {(report || !load.error) && <div className="scorecard__tiles">
          {shown.map((each) => {
            const answers = report?.figures[each];
            return (
              <StatTile key={each} label={names[each]} unit={figureKinds[each]} words={wordsOf(each, period)}
                status={reportStatus(load, (loaded) => loaded.figures[each].now)}
                change={report && answers && report.elapsed !== 0 ? {
                  by: changeOnLastYear(each, answers.now, answers.before), since: describeRange(report.lastYear), was: answers.before, upIsGood: true,
                } : undefined}
                target={answers?.target}
                noTarget={report?.chosen.length ? (
                  <Plural id="analytics.scorecard.no-type-target" count={report.chosen.length} one="No target set for one event type." other="No target set for {count} event types." />
                ) : undefined}
                basis={figureDateBasis(each)}
                pick={{ chosen: view.both ? each === "revenue" || each === "profit" : each === figure, onPick: () => change({ figure: each, both: false }) }} />
            );
          })}
        </div>}
        {/* The block folds as a whole, never this card alone. */}
        <BlockFoldContext.Provider value={null}><BlockFoldConfigContext.Provider value={null}>
        <ReportCard
          title={view.both
            ? <><T id="analytics.scorecard.revenue-and-profit">Revenue and Profit</T> {byRows[view.byType ? "type" : unit]}</>
            : <>{names[figure]} {byRows[view.byType ? "type" : unit]}</>}
          period={covers}
          filters={report?.chosen ?? types}
          basis={figureDateBasis(figure)}
          status={reportStatus(load, (loaded) => scorecardSpans(loaded, view).total.figures[figure].now)}
          data={report ? scorecardData(report, view, { ...words, category: view.byType ? labels.type : units[unit] }) : null}
          chart={view.byType ? { form: "bar", rows: true } : { form: "line", tall: true }}
          words={wordsOf(figure, covers)}
          calculation={(
            <>
              {view.both ? <>{calculations.revenue} {calculations.profit}</> : calculations[figure]}{" "}
              <T id="analytics.scorecard.target-how">A year's target is shared over its months as last year's total was, or evenly by days with nothing last year to go by. A period that isn't over is compared with as many days of last year's.</T>
            </>
          )}
          pick={pick}
          controls={report && (
            <>
              {opened && (
                <Button type="button" variant="outline" onClick={() => { setView(opened.view); set({ types: opened.types }); setBack(null); keepFocus(); }}>
                  <ArrowLeft size={14} aria-hidden="true" /><T id="analytics.scorecard.back">Back to Overview</T>
                </Button>
              )}
              <span className="report-controls__field">
                <span id="scorecard-show"><T id="analytics.scorecard.show">Show</T></span>
                <Dropdown variant="filter" aria-labelledby="scorecard-show" value={view.both ? "" : figure}
                  placeholder={<T id="analytics.scorecard.revenue-and-profit">Revenue and Profit</T>}
                  options={shown.map((each) => ({ value: each, label: names[each], text: words.figures[each] }))}
                  onValueChange={(next) => change({ figure: scorecardFigures.find((each) => each === next) ?? view.figure, both: false })} />
              </span>
              {shown.includes("profit") && (
                <Button type="button" variant="outline" onClick={() => change({ both: !view.both })}>
                  {view.both ? <T id="analytics.scorecard.show-one">Show One Metric</T> : <T id="analytics.scorecard.compare">Compare Revenue and Profit</T>}
                </Button>
              )}
              <span className="report-controls__field">
                <span aria-hidden="true">{labels.group}</span>
                <SegmentedControl quiet label={labels.group} value={view.byType ? "type" : "time"} onChange={(next) => change({ byType: next === "type" })}
                  options={[{ value: "time", label: units[compared ? view.unit : "month"] }, { value: "type", label: labels.type }]} />
              </span>
              {!view.both && (
                <label className="report-controls__switch">
                  <RoundCheck role="switch" checked={view.lastYear} onChange={({ target }) => change({ lastYear: target.checked })} />
                  <T id="analytics.scorecard.compare-last-year">Compare With Last Year</T>
                </label>
              )}
              {compared && !view.byType && (
                <span className="report-controls__field">
                  <span aria-hidden="true">{labels.compare}</span>
                  <SegmentedControl quiet label={labels.compare} value={unit} onChange={(next) => change({ unit: next })}
                    options={compareUnits.map((value) => ({ value, label: units[value] }))} />
                </span>
              )}
            </>
          )}
        >
          {report && <Notes report={report} view={view} covers={covers} />}
        </ReportCard>
        </BlockFoldConfigContext.Provider></BlockFoldContext.Provider>
      </div>
      {targets && <TargetsForm year={Number(range.to.slice(0, 4))} onClose={() => setTargets(false)} onSaved={() => { setTargets(false); load.reload(); }} />}
    </div>
  );
}

// The figure on show in a sentence, and how it moved: "April revenue was
// $12,000, up $2,000 (20%) from last April."
function Summary({ report, view }: { report: Scorecard; view: ScorecardView }) {
  const figure = view.both ? "revenue" : view.figure;
  const { now: period, before: earlier } = periodNames(report, report.today);
  const { now, before } = report.figures[figure];
  const write = (answer: Answer) => (hasNumber(answer) ? formatFigure(answer.value, figureKinds[figure]) : null);
  const value = write(now);
  const only = report.chosen.length > 0 && <> <T id="analytics.scorecard.only" values={{ types: report.chosen.join(", ") }}>{"Event types: {types}."}</T></>;
  const { revenue, profit } = report.figures;
  if (view.both && hasNumber(revenue.now)) {
    const amount = formatFigure(revenue.now.value, "money");
    return (
      <p>
        {hasNumber(profit.now)
          ? <T id="analytics.scorecard.summary-both" values={{ period, revenue: amount, profit: formatFigure(profit.now.value, "money") }}>{"{period} revenue was {revenue} and profit was {profit}."}</T>
          : <T id="analytics.scorecard.summary-no-profit" values={{ period, revenue: amount }}>{"{period} revenue was {revenue}. There is not enough data to calculate profit."}</T>}{only}
      </p>
    );
  }
  if (value === null)
    return (
      <p>
        {now.state !== "no_records" ? <T id="analytics.scorecard.summary-unknown" values={{ period, figure: names[figure] }}>{"{period}: not enough data to calculate {figure}."}</T>
          : figureDateBasis(figure) === "booking_date" ? <T id="analytics.scorecard.summary-no-bookings" values={{ period }}>{"{period} has no bookings."}</T>
          : <T id="analytics.scorecard.summary-no-events" values={{ period }}>{"{period} has no finished events."}</T>}{only}
      </p>
    );
  const by = changeOnLastYear(figure, now, before);
  const moved = answerValue(by.amount);
  const size = moved === null ? 0 : roundedMove(moved, figureKinds[figure]);
  const share = answerValue(by.percent);
  const kind = figureKinds[figure];
  const values = {
    period, figure: spoken[figure], value, before: earlier,
    change: formatChange(Math.abs(size), kind).replace("+", ""),
    percentage: share === null ? "" : formatFigure(Math.abs(share), "percent"),
  };
  return (
    <p>
      {moved === null || report.elapsed === 0 ? <T id="analytics.scorecard.summary" values={values}>{"{period} {figure} {value}."}</T>
        : size === 0 ? <T id="analytics.scorecard.summary-same" values={values}>{"{period} {figure} {value}, the same as {before}."}</T>
        : share === null ? (size > 0
          ? <T id="analytics.scorecard.summary-up-by" values={values}>{"{period} {figure} {value}, up {change} from {before}."}</T>
          : <T id="analytics.scorecard.summary-down-by" values={values}>{"{period} {figure} {value}, down {change} from {before}."}</T>)
        : size > 0 ? <T id="analytics.scorecard.summary-up" values={values}>{"{period} {figure} {value}, up {change} ({percentage}) from {before}."}</T>
        : <T id="analytics.scorecard.summary-down" values={values}>{"{period} {figure} {value}, down {change} ({percentage}) from {before}."}</T>}{only}
    </p>
  );
}

// A period that isn't over: which days of it stand against which of last year's.
function Elapsed({ report }: { report: Scorecard }) {
  if (report.elapsed === null) return null;
  const { now, before } = periodNames(report, report.today);
  return (
    <p className="scorecard__elapsed">
      {report.elapsed === 0 ? <T id="analytics.scorecard.not-started" values={{ period: now }}>{"{period} has not started yet."}</T> : (
        <Plural id="analytics.scorecard.elapsed" count={report.elapsed} values={{ now, before }}
          one="First day of {now} against the first day of {before}." other="First {count} days of {now} against the first {count} days of {before}." />
      )}
    </p>
  );
}

// Under the chart: the events profit leaves out, for the year and the period,
// and the row that is compared by its days so far.
function Notes({ report, view, covers }: { report: Scorecard; view: ScorecardView; covers: string }) {
  const { rows, total } = scorecardSpans(report, view);
  const incomplete = (figures: Scorecard["figures"]) => figures.profit.now.leftOut.find(({ reason }) => reason === "costs_incomplete")?.count ?? 0;
  const [all, here] = [incomplete(total.figures), incomplete(report.figures)];
  const costs = view.both || view.figure === "profit" || view.figure === "margin";
  const current = isCompared(view) && !view.byType ? rows.find(({ elapsed }) => elapsed) : undefined;
  return (
    <div className="scorecard__notes">
      {costs && all > 0 && (
        <p>
          <Plural id="analytics.scorecard.incomplete" count={all} values={{ period: covers }}
            one="{count} finished event in {period} has incomplete costs, so its profit is left out." other="{count} finished events in {period} have incomplete costs, so their profit is left out." />
          {!view.byType && here > 0 && here < all && <> <T id="analytics.scorecard.incomplete-here" values={{ count: here, period: describeRange(report) }}>{"{count} of them in {period}."}</T></>}
        </p>
      )}
      {current && (
        <p>
          <Plural id="analytics.scorecard.current" count={current.elapsed!} values={{ now: current.label, before: describeRange(current.lastYear) }}
            one="{now} isn't over: its first day is compared with {before}." other="{now} isn't over: its first {count} days are compared with {before}." />
        </p>
      )}
    </div>
  );
}
