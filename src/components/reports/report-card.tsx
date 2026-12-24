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
import { Funnel } from "./funnel";
import { hasNumber, isCounted, LeftOutLine, RecordCount, ReportState, useSettled, type ReportStatus, type ReportWords } from "./report-state";
import { ReportTable } from "./report-table";
import { isFlat, type ReportData, type RowPick } from "./series";
import "./reports.css";

// Charts load when the first one is drawn: their library is too big for every page.
const ReportChart = lazy(() => import("./charts"));

// Which date puts a record where it is on the report.
export type ReportBasis = DateBasis | "event_month" | "due_date";
export const reportBases: Record<ReportBasis, ReactNode> = {
  event_date: <T id="shared.report-card.by-event-date">By event date</T>,
  booking_date: <T id="shared.report-card.by-booking-date">By booking date</T>,
  event_month: <T id="shared.report-card.by-event-month">By event month</T>,
  due_date: <T id="shared.report-card.by-due-date">By due date</T>,
};
const noFilters: readonly ReportFilter[] = [];

// The one card every business report is. It says what it covers, states its main
// number in a sentence, draws its chart or the same numbers as a table, counts
// its records, and explains itself. With no number to show it says why instead
// (ReportState). Give it one `data`: the chart and the table both read it.
export function ReportCard({
  title,
  period,
  filters = [],
  basis,
  status: given,
  data,
  chart,
  summary,
  words,
  calculation,
  more,
  controls,
  pick,
  children,
  ignores = noFilters,
}: {
  // A <T>: its words also name the chart and the table to a screen reader.
  title: ReactNode;
  // What the numbers cover, in words: "April 2026", and the filters it follows.
  period: string;
  filters?: readonly ReactNode[];
  basis: ReportBasis;
  status: ReportStatus;
  // Null until the report has loaded.
  data: ReportData | null;
  chart: ChartForm | { form: "funnel" };
  // The main number in plain words, written from the data: "Revenue is $12,000,
  // up $2,000 (20%) on the same period last year." Left out only where the page
  // states it above the card.
  summary?: ReactNode;
  words: ReportWords;
  // The definition, in plain words.
  calculation: ReactNode;
  // Filters only this report has, behind More Filters, and how many are set.
  more?: { controls: ReactNode; set: number };
  // What the report lets the person choose, above the chart and always in view.
  controls?: ReactNode;
  // Opens what is behind a row, from the chart and the table alike.
  pick?: RowPick;
  // What the report says under its chart or table, or under why it has none.
  children?: ReactNode;
  // The page's filters this report can't use.
  ignores?: readonly ReportFilter[];
}) {
  const status = useSettled(given);
  const [view, setView] = useState<"chart" | "table">("chart");
  const name = shownText(useLiveEdit(), title);
  const showAs = useCopy("shared.report-card.show-as", "Show as");
  const views = [
    { value: "chart", label: useCopy("shared.report-card.chart", "Chart") },
    { value: "table", label: useCopy("shared.report-card.table", "Table") },
  ] as const;
  useIgnoredFilters(title, ignores);
  // A true zero is its number; only values that cancel out have something to draw.
  const drawn = hasNumber(status) && data && !(status.state === "zero" && isFlat(data)) ? data : null;
  return (
    <Section title={title} action={drawn && (
      <LayoutItem id="shared.report-card.view" name="Chart or table">
        <span className="report-view"><SegmentedControl quiet label={showAs} value={view} options={views} onChange={setView} /></span>
      </LayoutItem>
    )}>
      <div className="report">
        <p className="report-covers">{joined([period, ...filters, reportBases[basis]])}</p>
        {more && (
          <Disclosure icon={<SlidersHorizontal size={14} aria-hidden="true" />} name={<T id="shared.report-card.more-filters">More Filters</T>} count={more.set}>
            <div className="report-more">{more.controls}</div>
          </Disclosure>
        )}
        {controls && <div className="report-controls">{controls}</div>}
        {hasNumber(status) && summary && <p className="report-summary">{summary}</p>}
        {drawn ? (
          view === "table" ? <ReportTable data={drawn} form={chart.form} label={name} pick={pick} />
            : chart.form === "funnel" ? <Funnel data={drawn} label={name} />
              : <Suspense fallback={<CardPlaceholder variant="chart" />}><ReportChart data={drawn} label={name} pick={pick} {...chart} /></Suspense>
        ) : hasNumber(status) && data ? <p className="report-number">{formatFigure(status.value, data.unit)}</p>
          : <ReportState status={status} words={words} />}
        {isCounted(status) && children}
        <RecordCount status={status} words={words} />
        {status.state !== "not_allowed" && (
          <Disclosure icon={<CircleHelp size={14} aria-hidden="true" />} name={<T id="shared.report-card.how">How Is This Calculated</T>}>
            <div className="report-how">
              <p>{calculation}</p>
              {isCounted(status) && (
                <ul>
                  <li><T id="shared.report-card.counted" values={{ records: words.counted(status.records) }}>{"Counted: {records}."}</T></li>
                  {status.leftOut.map((left) => <li key={left.reason}><LeftOutLine {...left} /></li>)}
                  <li><T id="shared.report-card.no-internal">Internal events are never counted.</T></li>
                </ul>
              )}
            </div>
          </Disclosure>
        )}
      </div>
    </Section>
  );
}

// A quiet button that opens what is under it, in place.
function Disclosure({ icon, name, count = 0, children }: { icon: ReactNode; name: ReactNode; count?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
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
