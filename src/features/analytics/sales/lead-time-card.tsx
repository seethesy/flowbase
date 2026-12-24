import { useState, type ComponentProps, type ReactNode } from "react";
import { countOf, type Answer, type LeftOutReason } from "../../../../shared/analytics";
import { leadTimeBands, MIN_BOOKINGS, UNKNOWN_GROUP, type LeadTimeBand, type LeadTimeGrouping, type LeadTimes, type LeadTimesReport } from "../../../../shared/sales-reports";
import { fillCopy, Plural, T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { formatFigure } from "../../../components/reports/format";
import { GroupBy } from "../../../components/reports/group-by";
import { Disclosure, ReportCard } from "../../../components/reports/report-card";
import { reportStatus, type ReportWords } from "../../../components/reports/report-state";
import { colorSeries, type ReportData } from "../../../components/reports/series";
import { RecordBubble } from "../../../components/shared";
import { analyticsApi } from "../../../services/analytics";
import { useCardScope } from "./card-options";

const words: ReportWords = {
  none: <T id="analytics.lead-time.none">No bookings made in this period.</T>,
  counted: (count) => <Plural id="analytics.lead-time.counted" count={count} one="{count} booking" other="{count} bookings" />,
};

function useBands(): Record<LeadTimeBand, string> {
  return {
    "0_to_30": useCopy("analytics.lead-time.0-to-30", "0 to 30"),
    "31_to_60": useCopy("analytics.lead-time.31-to-60", "31 to 60"),
    "61_to_90": useCopy("analytics.lead-time.61-to-90", "61 to 90"),
    "91_to_180": useCopy("analytics.lead-time.91-to-180", "91 to 180"),
    "181_to_365": useCopy("analytics.lead-time.181-to-365", "181 to 365"),
    over_365: useCopy("analytics.lead-time.over-365", "Over 365"),
  };
}

// Its bookings, or that there are some but none with days to count.
const answerOf = ({ all, leftOut }: LeadTimesReport): Answer =>
  !all.bookings && leftOut.some(({ reason }) => reason !== "no_booking_date")
    ? { state: "not_enough_data", reason: "no_lead_times", records: 0, leftOut } : countOf(all.bookings, leftOut);

// Lead Time: Booking to Event: how long before their events the period's
// bookings were made.
export function LeadTimeCard() {
  const { asked, period, covers } = useCardScope();
  const [by, setBy] = useState<LeadTimeGrouping>("event_type");
  const leftOutOpen = useState(false);
  const query = { ...asked, by };
  const report = useResource(["analytics", "lead-times", query], () => analyticsApi.leadTimes(query));
  const groupings: Record<LeadTimeGrouping, string> = {
    event_type: useCopy("analytics.lead-time.event-type", "Event Type"),
    season: useCopy("analytics.lead-time.season", "Season of the Event"),
  };
  const bands = useBands();
  const unknown = useCopy("analytics.lead-time.unknown", "Unknown");
  const tooFew = useCopy("analytics.lead-time.too-few", "Too few for a median");
  const one = useCopy("analytics.lead-time.one-booking", "{count} booking");
  const many = useCopy("analytics.lead-time.many-bookings", "{count} bookings");
  const few = useCopy("analytics.lead-time.few-bookings", "{bookings}: too few for a median");
  const bookings = useCopy("analytics.lead-time.bookings", "Bookings");
  const median = useCopy("analytics.lead-time.median", "Median Lead Time");
  const noteOf = ({ bookings: count, medianDays }: LeadTimes) => {
    const made = fillCopy(count === 1 ? one : many, { count: formatFigure(count, "count") });
    return medianDays === null ? fillCopy(few, { bookings: made }) : made;
  };
  const valuesOf = ({ bookings: count, medianDays, bands: counts }: LeadTimes) => ({ median: medianDays, bookings: count, ...counts });
  const { all, groups = [] } = report.data ?? {};
  const data: ReportData = {
    category: groupings[by], unit: "days",
    series: colorSeries([{ key: "median", name: median }]),
    columns: [
      { key: "bookings", name: bookings, unit: "count" },
      ...leadTimeBands.map((band) => ({ key: band, name: bands[band], unit: "count" as const })),
    ],
    totals: all && valuesOf(all),
    rows: groups.map((group) => ({
      key: group.key, label: group.key === UNKNOWN_GROUP ? unknown : group.label, values: valuesOf(group), note: noteOf(group), unknown: tooFew,
    })),
  };
  const ahead: ReportData = {
    category: useCopy("analytics.lead-time.days-before", "Days Before the Event"), unit: "count",
    series: colorSeries([{ key: "bookings", name: bookings }]),
    rows: leadTimeBands.map((band) => ({ key: band, label: bands[band], values: { bookings: all?.bands[band] ?? 0 } })),
  };
  return (
    <ReportCard title={<T id="analytics.lead-time.title">Lead Time: Booking to Event</T>} period={period} basis="booking_date" filters={covers}
      status={reportStatus(report, answerOf)} data={report.data ? data : null} chart={{ form: "bar", rows: true }} words={words}
      second={{
        first: by === "season" ? <T id="analytics.lead-time.by-season">Median Lead Time By Season of the Event</T> : <T id="analytics.lead-time.by-type">Median Lead Time By Event Type</T>,
        heading: <T id="analytics.lead-time.all">All Bookings By Days Before the Event</T>, data: ahead, chart: { form: "bar", rows: true },
      }}
      controls={<GroupBy value={by} onChange={setBy} options={(Object.keys(groupings) as LeadTimeGrouping[]).map((each) => ({ value: each, label: groupings[each] }))} />}
      summary={all && <Summary all={all} />}
      calculation={<T id="analytics.lead-time.calculation" values={{ few: MIN_BOOKINGS }}>
        {"Every booking made in the period, by the calendar days from the day its lead was first Closed to the date of its event; the same day is 0. The median is the middle booking: half were made earlier and half later. Fewer than {few} bookings have no median. A booking whose event has no date, or that was made after its event, has no lead time and is left out. A canceled event's booking isn't counted. Winter is December to February."}
      </T>}>
      {report.data && report.data.leftOut.length > 0 && <LeftOut {...report.data} kept={leftOutOpen} />}
    </ReportCard>
  );
}

const Summary = ({ all: { bookings, medianDays } }: { all: LeadTimes }) => medianDays === null
  ? <Plural id="analytics.lead-time.summary-few" count={bookings} one="{count} booking is too few for a median." other="{count} bookings are too few for a median." />
  : <T id="analytics.lead-time.summary" values={{ days: formatFigure(medianDays, "days") }}>{"The median booking was made {days} before its event."}</T>;

const reasons: Partial<Record<LeftOutReason, ReactNode>> = {
  no_event_date: <T id="analytics.lead-time.no-event-date">No event date</T>,
  after_event: <T id="analytics.lead-time.after-event">Booked after the event</T>,
  no_booking_date: <T id="analytics.lead-time.no-booking-date">Booking day not known</T>,
};

// The bookings with no lead time, by why, each opening its lead or event.
function LeftOut({ leftOut, records, kept }: LeadTimesReport & Pick<ComponentProps<typeof Disclosure>, "kept">) {
  return (
    <Disclosure icon={null} kept={kept} name={<T id="analytics.lead-time.left-out">Left Out</T>} count={leftOut.reduce((all, { count }) => all + count, 0)}>
      <dl className="report-left-out">
        {leftOut.map(({ reason, count }) => {
          const listed = records.filter((record) => record.reason === reason);
          return (
            <div key={reason}>
              <dt>{reasons[reason]}</dt>
              <dd>
                {listed.map(({ id, name }) => <RecordBubble key={id} kind="lead" id={id}>{name}</RecordBubble>)}
                {count > listed.length && <span className="report-count"><T id="analytics.lead-time.more" values={{ count: count - listed.length }}>{"{count} not listed"}</T></span>}
              </dd>
            </div>
          );
        })}
      </dl>
    </Disclosure>
  );
}
