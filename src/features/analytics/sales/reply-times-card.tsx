import { useState } from "react";
import { countOf } from "../../../../shared/analytics";
import { addOutcomes, bookedRate, MIN_DECIDED, quickAndRest, type ReplyGroup, type ReplyTime } from "../../../../shared/sales-reports";
import { fillCopy, Plural, T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { formatFigure } from "../../../components/reports/format";
import { ReportCard } from "../../../components/reports/report-card";
import { reportStatus, type ReportWords } from "../../../components/reports/report-state";
import { colorSeries, type ReportData } from "../../../components/reports/series";
import { analyticsApi } from "../../../services/analytics";
import { LeadSourceFilter, useCardScope } from "./card-options";

const words: ReportWords = {
  none: <T id="analytics.reply-times.none">No leads received in this period.</T>,
  counted: (count) => <Plural id="analytics.reply-times.leads" count={count} one="{count} lead" other="{count} leads" />,
};

function useGroupNames(): Record<ReplyGroup, string> {
  return {
    under_1_hour: useCopy("analytics.reply-times.under-1-hour", "Under 1 Hour"),
    "1_to_4_hours": useCopy("analytics.reply-times.1-to-4-hours", "1 to 4 Hours"),
    "4_to_8_hours": useCopy("analytics.reply-times.4-to-8-hours", "4 to 8 Hours"),
    "1_to_2_days": useCopy("analytics.reply-times.1-to-2-days", "1 to 2 Working Days"),
    over_2_days: useCopy("analytics.reply-times.over-2-days", "Over 2 Working Days"),
    not_answered: useCopy("analytics.reply-times.not-answered", "Not Answered"),
  };
}

// Booked Rate by First Reply Time: of the leads received in the period that are
// booked or lost by now, how many were booked, by how long they waited for a
// first response.
export function ReplyTimesCard() {
  const { asked, period, covers } = useCardScope();
  const [sources, setSources] = useState<string[]>([]);
  const query = { ...asked, sources };
  const report = useResource(["analytics", "reply-times", query], () => analyticsApi.replyTimes(query));
  const names = useGroupNames();
  const noted = useCopy("analytics.reply-times.of-decided", "of {decided} decided, {open} open");
  const few = useCopy("analytics.reply-times.few", "{decided} decided, {open} open: too few to compare");
  const unknown = useCopy("analytics.reply-times.too-few", "Too few to compare");
  const groups = report.data?.groups ?? [];
  const all = addOutcomes(groups);
  const valuesOf = ({ booked, lost, open }: Omit<ReplyTime, "group">) => ({ rate: bookedRate({ booked, lost, open }), booked, lost, open });
  const data: ReportData = {
    category: useCopy("analytics.reply-times.first-reply", "First Reply"), unit: "percent",
    series: colorSeries([{ key: "rate", name: useCopy("analytics.reply-times.rate", "Booked Rate") }]),
    columns: [
      { key: "booked", name: useCopy("analytics.reply-times.booked", "Booked"), unit: "count" },
      { key: "lost", name: useCopy("analytics.reply-times.lost", "Lost"), unit: "count" },
      { key: "open", name: useCopy("analytics.reply-times.open", "Still Open"), unit: "count" },
    ],
    totals: valuesOf(all),
    rows: groups.map((group) => {
      const values = valuesOf(group);
      return {
        key: group.group, label: names[group.group], values, unknown,
        note: fillCopy(values.rate === null ? few : noted, { decided: group.booked + group.lost, open: group.open }),
      };
    }),
  };
  return (
    <ReportCard title={<T id="analytics.reply-times.title">Booked Rate by First Reply Time</T>} period={period} basis="received_date"
      filters={[...covers, sources.join(", ")]}
      status={reportStatus(report, ({ leads, leftOut }) => countOf(leads, leftOut))} data={report.data ? data : null}
      chart={{ form: "bar", rows: true }} summary={<Summary groups={groups} />} words={words}
      more={{ set: Number(sources.length > 0), controls: <LeadSourceFilter found={report.data?.sources ?? []} value={sources} onChange={setSources} /> }}
      calculation={<T id="analytics.reply-times.calculation" values={{ few: MIN_DECIDED }}>
        {"Every lead received in the period, by the working time (Monday to Friday, 9 AM to 5 PM) from its arrival to its first move out of Inquiry; a working day is 8 hours. The rate is the booked leads out of the decided ones, booked or lost. Leads still open are counted beside it and are in no rate, and a group with fewer than {few} decided leads has none. It shows what went together, not why: leads answered sooner can differ from the rest in other ways."}
      </T>} />
  );
}

// What the numbers say of quick replies: whether they went with more bookings,
// never that they made them.
function Summary({ groups }: { groups: readonly ReplyTime[] }) {
  const all = addOutcomes(groups);
  const { quick, rest } = quickAndRest(groups);
  if (quick === null || rest === null) {
    const rate = bookedRate(all);
    return rate === null
      ? <T id="analytics.reply-times.none-to-compare">Too few of these leads are booked or lost yet to compare reply times.</T>
      : <T id="analytics.reply-times.overall" values={{ rate: formatFigure(rate, "percent"), booked: all.booked, decided: all.booked + all.lost }}>
          {"{rate} of decided leads were booked ({booked} of {decided}). Too few are decided to compare replies within an hour with the rest."}
        </T>;
  }
  const values = { quick: formatFigure(quick, "percent"), rest: formatFigure(rest, "percent") };
  if (values.quick === values.rest)
    return <T id="analytics.reply-times.same" values={values}>{"Leads answered within an hour were booked as often as the others: {quick} of those decided."}</T>;
  return quick > rest
    ? <T id="analytics.reply-times.more" values={values}>{"Leads answered within an hour were booked more often: {quick} of those decided, and {rest} of the others."}</T>
    : <T id="analytics.reply-times.less" values={values}>{"Leads answered within an hour were booked less often: {quick} of those decided, and {rest} of the others."}</T>;
}
