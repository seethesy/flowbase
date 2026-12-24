import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Answer, FigureKey } from "../../../shared/analytics";
import { conversionValue, type Conversion, type LeadOutcome, type PartnerRecord, type PartnersReport as Report, type SourceRow, type VenueRow } from "../../../shared/analytics-partners";
import { describeRange } from "../../../shared/report-periods";
import { formatBusinessDate } from "../../../shared/time";
import { Plural, T, useCopy } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { formatFigure } from "../../components/reports/format";
import { RecordTable, type RecordColumn } from "../../components/reports/record-table";
import { ReportCard } from "../../components/reports/report-card";
import { reportStatus } from "../../components/reports/report-state";
import { Dialog } from "../../components/shared/dialog";
import { Button } from "../../components/ui/button";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { clientReportsApi } from "../../services/analytics-clients";
import { countedNote, figureOf, ROWS_SHOWN } from "./client-value";
import { useEventTypes, useReportFilters } from "./filters";

const byEventDate = <T id="analytics.partners.by-event-date">by event date</T>;
const byBookingDate = <T id="analytics.partners.by-booking-date">by booking date</T>;
const byReceived = <T id="analytics.partners.by-received">by date received</T>;
const unattributed = <T id="analytics.partners.unattributed">Unattributed</T>;
const nameOf = (row: VenueRow): ReactNode => row.name || unattributed;

type Whole = { figures: Partial<Record<FigureKey, Answer>> };
// A row with no booking has none: that is known, so it is a 0.
const amountOf = (row: Whole, key: FigureKey) =>
  (key === "bookings" && row.figures.bookings?.state === "no_records" && !row.figures.bookings.leftOut.length ? 0 : figureOf(row, key));
const figure = <Row extends VenueRow>(key: FigureKey, unit: "money" | "percent" | "count", name: ReactNode, basis: ReactNode, all: Whole): RecordColumn<Row> => ({
  key, unit, name, basis, read: (row) => amountOf(row, key), total: amountOf(all, key),
  ...(key === "bookings" ? {} : { note: (row: Row) => countedNote(row.figures[key]), totalNote: countedNote(all.figures[key]) }),
});
// Revenue, then Profit and Margin for whoever may see costs.
const money = <Row extends VenueRow>(all: Whole, costs: boolean): RecordColumn<Row>[] => [
  figure<Row>("revenue", "money", <T id="analytics.partners.revenue">Revenue</T>, byEventDate, all),
  ...(costs ? [
    figure<Row>("profit", "money", <T id="analytics.partners.profit">Profit</T>, byEventDate, all),
    figure<Row>("margin", "percent", <T id="analytics.partners.margin">Margin</T>, byEventDate, all),
  ] : []),
];
const bookings = <Row extends VenueRow>(all: Whole) => figure<Row>("bookings", "count", <T id="analytics.partners.bookings">Bookings</T>, byBookingDate, all);
const conversionName = <T id="analytics.partners.conversion">Conversion</T>;

const venueColumns = ({ total }: Report["venues"], costs: boolean): RecordColumn<VenueRow>[] => [
  { key: "events", name: <T id="analytics.partners.events">Events</T>, basis: byEventDate, unit: "count", read: (row) => row.events, total: total.events },
  bookings(total),
  { key: "conversion", name: conversionName, unit: "percent", read: () => null, says: <T id="analytics.partners.not-collected">Not collected</T> },
  ...money<VenueRow>(total, costs),
];

const openNote = ({ open }: Conversion) => (open > 0 ? <T id="analytics.partners.open" values={{ count: open }}>{"{count} open"}</T> : null);
const decidedNote = ({ booked, decided }: Conversion) => (decided > 0 ? <T id="analytics.partners.of-decided" values={{ booked, decided }}>{"{booked} of {decided}"}</T> : null);
const sourceColumns = ({ total }: Report["referrals"], costs: boolean): RecordColumn<SourceRow>[] => [
  { key: "leads", name: <T id="analytics.partners.leads">Leads</T>, basis: byReceived, unit: "count", read: (row) => row.leads, total: total.leads, note: openNote, totalNote: openNote(total) },
  { key: "conversion", name: conversionName, basis: byReceived, unit: "percent", read: conversionValue, total: conversionValue(total), note: decidedNote, totalNote: decidedNote(total) },
  bookings(total),
  ...money<SourceRow>(total, costs),
];

// The period's events, bookings and leads by venue, or by the source they came
// from. One control switches between the two; they are never added together.
export function PartnersReport() {
  const { range, types } = useReportFilters();
  const { named } = useEventTypes();
  const [view, setView] = useState<"venues" | "referrals">("venues");
  const [opened, setOpened] = useState<{ view: typeof view; row: VenueRow | SourceRow } | null>(null);
  const load = useResource(["analytics", "partners", range.from, range.to, ...types], () => clientReportsApi.partners({ ...range, types }));
  const showLabel = useCopy("analytics.partners.show", "Show by");
  const views = [
    { value: "venues", label: useCopy("analytics.partners.venues", "Venues") },
    { value: "referrals", label: useCopy("analytics.partners.referrals", "Referrals") },
  ] as const;
  const label = useCopy("analytics.partners.title", "Venues and Referral Partners");
  const { data } = load;
  const venues = view === "venues";
  const all = data?.[view].total;
  const revenue = all && figureOf(all, "revenue");
  const shared = { label, totals: true, sort: { by: "revenue", down: true }, last: (row: VenueRow) => row.key === "", name: nameOf, pageSize: ROWS_SHOWN } as const;
  return (
    <>
      <ReportCard
        title={<T id="analytics.partners.title">Venues and Referral Partners</T>}
        period={describeRange(range)}
        filters={named(types)}
        status={reportStatus(load, (report) => report[view].answer)}
        action={<span className="report-view"><SegmentedControl quiet label={showLabel} value={view} options={views} onChange={setView} /></span>}
        summary={revenue === null || revenue === undefined
          ? <T id="analytics.partners.summary-no-revenue">No finished event in this period has a total yet.</T>
          : venues ? <T id="analytics.partners.summary-venues" values={{ revenue: formatFigure(revenue, "money") }}>{"Finished events brought in {revenue}, by where they took place."}</T>
            : <T id="analytics.partners.summary-referrals" values={{ revenue: formatFigure(revenue, "money") }}>{"Finished events brought in {revenue}, by the lead source they came from."}</T>}
        table={data && (
          <div className="report-records">
            {venues
              ? <RecordTable key="venues" {...shared} category={<T id="analytics.partners.venue">Venue</T>} rows={data.venues.rows} columns={venueColumns(data.venues, data.costs)}
                  onOpen={(row) => setOpened({ view, row })} />
              : <RecordTable key="referrals" {...shared} category={<T id="analytics.partners.source">Lead Source</T>} rows={data.referrals.rows} columns={sourceColumns(data.referrals, data.costs)}
                  onOpen={(row) => setOpened({ view, row })} />}
            <p className="report-covers">
              {venues
                ? <T id="analytics.partners.no-venue-conversion">Conversion by venue is not collected: a venue is recorded on booked events only, so lost leads have no venue and a rate would count wins alone.</T>
                : <T id="analytics.partners.same-events">These are the same events as in Venues, by where the business came from. The two views are never added together.</T>}
            </p>
          </div>
        )}
        words={{
          none: venues ? <T id="analytics.partners.none-venues">No finished events or bookings in this period.</T> : <T id="analytics.partners.none-referrals">No leads, bookings or finished events in this period.</T>,
          counted: (count) => (venues
            ? <Plural id="analytics.partners.counted-events" count={count} one="{count} finished event" other="{count} finished events" />
            : <Plural id="analytics.partners.counted-leads" count={count} one="{count} lead received" other="{count} leads received" />),
        }}
        calculation={<>
          <T id="analytics.partners.how">Events and Revenue are the period's finished events, by event date. Bookings are the leads that became booked in the period, by the day they were first booked.</T>
          {data?.costs && <>{" "}<T id="analytics.partners.how-profit">Profit is revenue less cost, for finished events whose costs are marked complete, and Margin is that profit as a percentage of the same events' revenue.</T></>}
          {" "}{venues
            ? <T id="analytics.partners.how-venues">An event with no venue is under Unattributed.</T>
            : <T id="analytics.partners.how-referrals">Leads are the ones that came in during the period, whenever they were decided. Conversion is the share of them that were booked, out of those booked or lost: open leads are not in it. A lead with no source, and an event with no lead, is under Unattributed.</T>}
        </>}
      />
      <Dialog open={opened !== null} onClose={() => setOpened(null)} size="md" title={opened ? nameOf(opened.row) : ""} description={describeRange(range)}
        actions={<Button variant="outline" onClick={() => setOpened(null)}><T id="analytics.partners.close">Close</T></Button>}>
        {opened && <Records row={opened.row} />}
      </Dialog>
    </>
  );
}

const outcomes: Record<LeadOutcome, ReactNode> = {
  booked: <T id="analytics.partners.outcome-booked">Booked</T>,
  lost: <T id="analytics.partners.outcome-lost">Lost</T>,
  open: <T id="analytics.partners.outcome-open">Open</T>,
  canceled: <T id="analytics.partners.outcome-canceled">Canceled</T>,
};

// The events and leads behind a row's numbers, each opening its own page.
function Records({ row }: { row: VenueRow | SourceRow }) {
  return (
    <div className="report-lists">
      {"receivedLeads" in row && <List title={<T id="analytics.partners.list-leads">Leads Received</T>} records={row.receivedLeads} aside={(record) => outcomes[record.outcome]} />}
      <List title={<T id="analytics.partners.list-bookings">Bookings</T>} records={row.bookings} />
      <List title={<T id="analytics.partners.list-events">Finished Events</T>} records={row.finishedEvents} />
    </div>
  );
}

function List<Item extends PartnerRecord>({ title, records, aside }: { title: ReactNode; records: readonly Item[]; aside?: (record: Item) => ReactNode }) {
  const { can } = usePermissions();
  if (!records.length) return null;
  const name = (record: Item) => record.name || <T id="analytics.partners.untitled">Untitled</T>;
  return (
    <section>
      <h3>{title} <span className="muted">{records.length}</span></h3>
      <ul>
        {records.map((record) => (
          <li key={record.id}>
            {can(record.kind === "event" ? "events.read" : "leads.read") ? <Link to={`/${record.kind}s/${record.id}`}>{name(record)}</Link> : <span>{name(record)}</span>}
            <small>{formatBusinessDate(record.date)}{aside && <> · {aside(record)}</>}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}
