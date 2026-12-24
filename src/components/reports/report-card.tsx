import { lazy, Suspense, useId, useState, type ReactNode } from "react";
import { ChevronDown, CircleHelp, SlidersHorizontal } from "lucide-react";
import type { DateBasis } from "../../../shared/analytics";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { joined, shownText, T, useCopy, useLiveEdit } from "../../app/copy";
import { CardPlaceholder } from "../shared/loading";
import { Section } from "../shared";
import { Button } from "../ui/button";
import { SegmentedControl } from "../ui/segmented-control";
import type { ChartForm } from "./charts";
import { useIgnoredFilters, type ReportFilter } from "./filter-notes";
import { formatFigure } from "./format";
import { Funnel, type FunnelForm } from "./funnel";
import { hasNumber, isCounted, LeftOutLine, RecordCount, ReportState, useSettled, type ReportStatus, type ReportWords } from "./report-state";
import { ReportTable } from "./report-table";
import { isFlat, type ReportData, type RowPick } from "./series";
import "./reports.css";

// Charts load when the first one is drawn: their library is too big for every page.
const ReportChart = lazy(() => import("./charts"));

// Which date puts a record where it is on the report. A price has a date of its
// own and no event behind it.
export type ReportBasis = DateBasis | "event_month" | "due_date" | "price_date";
export const reportBases: Record<ReportBasis, ReactNode> = {
  event_date: <T id="shared.report-card.by-event-date">By Event Date</T>,
  booking_date: <T id="shared.report-card.by-booking-date">By Booking Date</T>,
  received_date: <T id="shared.report-card.by-received-date">By Date Received</T>,
  lost_date: <T id="shared.report-card.by-lost-date">By Date Lost</T>,
  event_month: <T id="shared.report-card.by-event-month">By Event Month</T>,
  due_date: <T id="shared.report-card.by-due-date">By Due Date</T>,
  price_date: <T id="shared.report-card.by-price-date">By the Day a Price Was Recorded</T>,
};
const noFilters: readonly ReportFilter[] = [];

// The one card every business report is. It says what it covers, states its main
// number in a sentence, draws its chart or the same numbers as a table, counts
// its records, and explains itself. With no number to show it says why instead
// (ReportState). Give it one `data`: the chart and the table both read it. A
// report with a row to a client or a venue has no chart: its `table` is what it
// draws.
export function ReportCard({
  title,
  period,
  filters = [],
  basis,
  status: given,
  data = null,
  chart,
  second,
  table,
  action,
  figure,
  summary,
  words,
  calculation,
  controls,
  more,
  pick,
  ignores = noFilters,
  children,
  below,
}: {
  // A <T>: its words also name the chart and the table to a screen reader.
  title: ReactNode;
  // What the numbers cover, in words: "April 2026", and the filters it follows.
  period: ReactNode;
  filters?: readonly ReactNode[];
  // Left out by a table whose columns each say their own.
  basis?: ReportBasis;
  status: ReportStatus;
  // Null until the report has loaded.
  data?: ReportData | null;
  chart?: ChartForm | FunnelForm;
  // Another chart of the same records, in a unit of its own, beside the first
  // where the card has room: its numbers are columns of the table. Each then
  // takes a heading, the first one's in `first`.
  second?: { first: ReactNode; heading: ReactNode; data: ReportData; chart: ChartForm };
  // A table of its own, for records with more to them than a chart's numbers.
  // Beside a chart it is the Table view, and is offered even when the chart can
  // draw none of them.
  table?: ReactNode;
  // The switch between a table report's views, where a chart has Chart / Table.
  action?: ReactNode;
  // A second figure, shown whether or not the report itself has a number.
  figure?: ReactNode;
  // The main number in plain words, written from the data: "Revenue is $12,000,
  // up $2,000 (20%) on the same period last year." Left out only where the page
  // states it above the card.
  summary?: ReactNode;
  words: ReportWords;
  // The definition, in plain words.
  calculation: ReactNode;
  // What the person chooses for the report, above the chart and always in view:
  // what it is about (an item), what its rows are (a GroupBy), what it compares
  // with.
  controls?: ReactNode;
  // Filters only this report has, behind More Filters, and how many are set.
  more?: { controls: ReactNode; set: number };
  // Opens what is behind a row, from the chart and the table alike.
  pick?: RowPick;
  // The page's filters this report can't use.
  ignores?: readonly ReportFilter[];
  // What the report says besides its numbers, under its chart or table in both
  // views, or under why it has none.
  children?: ReactNode;
  // What follows from its numbers, under the count of its records. It stays
  // while the report loads, so it says for itself what it has to show.
  below?: ReactNode;
}) {
  const status = useSettled(given);
  const [view, setView] = useState<"chart" | "table">("chart");
  // Kept here, so it stays chosen while other numbers load.
  const [step, setStep] = useState<number | null>(null);
  const name = shownText(useLiveEdit(), title);
  const showAs = useCopy("shared.report-card.show-as", "Show As");
  const views = [
    { value: "chart", label: useCopy("shared.report-card.chart", "Chart") },
    { value: "table", label: useCopy("shared.report-card.table", "Table") },
  ] as const;
  useIgnoredFilters(title, ignores);
  const listed = (chart ? isCounted(status) && status.state !== "no_records" : hasNumber(status)) ? table : undefined;
  // A true zero is its number; only values that cancel out have something to draw.
  const drawn = hasNumber(status) && data && chart && !(status.state === "zero" && isFlat(data)) ? data : null;
  return (
    <Section title={title} action={action ?? (chart && (drawn || listed) && (
      <LayoutItem id="shared.report-card.view" name="Chart or Table">
        <span className="report-view"><SegmentedControl quiet label={showAs} value={view} options={views} onChange={setView} /></span>
      </LayoutItem>
    ))}>
      <div className="report">
        <p className="report-covers">{joined([period, ...filters, basis && reportBases[basis]])}</p>
        {controls && <div className="report-controls">{controls}</div>}
        {more && (
          <Disclosure icon={<SlidersHorizontal size={14} aria-hidden="true" />} name={<T id="shared.report-card.more-filters">More Filters</T>} count={more.set}>
            <div className="report-more">{more.controls}</div>
          </Disclosure>
        )}
        {isCounted(status) && figure}
        {hasNumber(status) && summary && <p className="report-summary">{summary}</p>}
        {listed && (!chart || view === "table") ? listed : drawn && chart ? (
          view === "table" ? <ReportTable data={drawn} form={chart.form} label={name} pick={pick} />
            : chart.form === "funnel" ? <Funnel data={drawn} label={name} detail={chart.detail} picked={step} onPick={setStep} />
              : (
                <Suspense fallback={<CardPlaceholder variant="chart" />}>
                  {second ? (
                    <div className="report-pair">
                      <PairedChart heading={second.first} data={drawn} chart={chart} />
                      <PairedChart heading={second.heading} data={second.data} chart={second.chart} />
                    </div>
                  ) : <ReportChart data={drawn} label={name} pick={pick} {...chart} />}
                </Suspense>
              )
        ) : hasNumber(status) && data ? <p className="report-number">{formatFigure(status.value, data.unit)}</p>
          : <ReportState status={status} words={words} />}
        {isCounted(status) && children}
        <RecordCount status={status} words={words} />
        {below}
        {status.state !== "not_allowed" && (
          <Disclosure icon={<CircleHelp size={14} aria-hidden="true" />} name={<T id="shared.report-card.how">How Is This Calculated</T>}>
            <div className="report-how">
              <p>{calculation}</p>
              {isCounted(status) && (
                <ul>
                  <li><T id="shared.report-card.counted" values={{ records: words.counted(status.records) }}>{"Counted: {records}."}</T></li>
                  {status.leftOut.map((left) => <li key={left.reason}><LeftOutLine {...left} /></li>)}
                  {basis !== "price_date" && <li><T id="shared.report-card.no-internal">Internal events are never counted.</T></li>}
                </ul>
              )}
            </div>
          </Disclosure>
        )}
      </div>
    </Section>
  );
}

// One of a card's two charts, which its heading names.
function PairedChart({ heading, data, chart }: { heading: ReactNode; data: ReportData; chart: ChartForm }) {
  return (
    <div>
      <h3>{heading}</h3>
      <ReportChart data={data} label={shownText(useLiveEdit(), heading)} {...chart} />
    </div>
  );
}

// A quiet button that opens what is under it, in place. `kept`: whether it is
// open, for one that goes away while its card's numbers load.
export function Disclosure({ icon, name, count = 0, kept, children }: {
  icon: ReactNode; name: ReactNode; count?: number; kept?: readonly [open: boolean, setOpen: (open: boolean) => void]; children: ReactNode;
}) {
  const own = useState(false);
  const [open, setOpen] = kept ?? own;
  const id = useId();
  return (
    <div className="report-disclosure">
      <Button type="button" variant="ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {icon}{name}{count > 0 && <span className="report-disclosure__count">{count}</span>}
        <ChevronDown size={14} aria-hidden="true" className="report-disclosure__arrow" />
      </Button>
      <div id={id} hidden={!open}>{children}</div>
    </div>
  );
}
