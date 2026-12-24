import { useState } from "react";
import { countOf } from "../../../../shared/analytics";
import { UNKNOWN_GROUP, type BudgetRange, type LostGrouping, type LostReport, type LostTotals } from "../../../../shared/sales-reports";
import { seesLostBudgets } from "../../../../shared/visibility";
import { fillCopy, Plural, T, useCopy } from "../../../app/copy";
import { usePermissions } from "../../../app/permissions";
import { useResource } from "../../../app/useResource";
import { formatFigure } from "../../../components/reports/format";
import { GroupBy } from "../../../components/reports/group-by";
import { ReportCard } from "../../../components/reports/report-card";
import { reportStatus, type ReportWords } from "../../../components/reports/report-state";
import { colorSeries, type ReportData } from "../../../components/reports/series";
import { analyticsApi } from "../../../services/analytics";
import { useCardScope } from "./card-options";

const words: ReportWords = {
  none: <T id="analytics.lost.none">No leads lost in this period.</T>,
  counted: (count) => <Plural id="analytics.lost.leads" count={count} one="{count} lost lead" other="{count} lost leads" />,
};
const count = (value: number) => formatFigure(value, "count");

function useGroupings(): Record<LostGrouping, string> {
  return {
    reason: useCopy("analytics.lost.reason", "Reason"),
    competitor: useCopy("analytics.lost.competitor", "Competitor"),
    budget: useCopy("analytics.lost.budget-range", "Budget Range"),
    event_type: useCopy("analytics.lost.event-type", "Event Type"),
  };
}
function useRanges(): Record<BudgetRange, string> {
  return {
    under_2500: useCopy("analytics.lost.under-2500", "Under $2,500"),
    "2500_to_4999": useCopy("analytics.lost.2500-to-4999", "$2,500 to $4,999"),
    "5000_to_9999": useCopy("analytics.lost.5000-to-9999", "$5,000 to $9,999"),
    "10000_and_over": useCopy("analytics.lost.10000-and-over", "$10,000 and Over"),
  };
}

// Lost Business: the leads lost in the period, what they were quoted, and why,
// to whom or at what budget they went.
export function LostCard() {
  const { asked, period, covers } = useCardScope();
  const { actor } = usePermissions();
  const [by, setBy] = useState<LostGrouping>("reason");
  const query = { ...asked, by };
  const report = useResource(["analytics", "lost", query], () => analyticsApi.lost(query));
  const groupings = useGroupings();
  const ranges = useRanges();
  const unknown = useCopy("analytics.lost.unknown", "Unknown");
  const one = useCopy("analytics.lost.one-lead", "{count} lead");
  const many = useCopy("analytics.lost.many-leads", "{count} leads");
  const someUnquoted = useCopy("analytics.lost.some-unquoted", "{leads}, {unquoted} unquoted");
  const labelOf = (key: string, label: string) => (key === UNKNOWN_GROUP ? unknown : by === "budget" ? ranges[key as BudgetRange] : label);
  const noteOf = ({ leads, unquoted }: LostTotals) => {
    const lost = fillCopy(leads === 1 ? one : many, { count: count(leads) });
    return unquoted ? fillCopy(someUnquoted, { leads: lost, unquoted: count(unquoted) }) : lost;
  };
  const valuesOf = ({ leads, quotedCents, unquoted, budgetCents }: LostTotals) => ({ quoted: quotedCents, leads, unquoted, budget: budgetCents });
  // Someone who may not see budgets isn't offered them, while the report loads either.
  const budgets = report.data?.budgets ?? (actor !== null && seesLostBudgets(actor));
  const data: ReportData = {
    category: groupings[by], unit: "money",
    series: colorSeries([{ key: "quoted", name: useCopy("analytics.lost.quoted", "Quoted Value Lost") }]),
    columns: [
      { key: "leads", name: useCopy("analytics.lost.leads-column", "Lost Leads"), unit: "count" },
      { key: "unquoted", name: useCopy("analytics.lost.unquoted", "Unquoted"), unit: "count" },
      ...[{ key: "budget", name: useCopy("analytics.lost.budget", "Budget"), unit: "money" } as const].filter(() => budgets),
    ],
    totals: report.data && valuesOf(report.data.totals),
    rows: (report.data?.groups ?? []).map((group) => ({ key: group.key, label: labelOf(group.key, group.label), values: valuesOf(group), note: noteOf(group) })),
  };
  return (
    <ReportCard title={<T id="analytics.lost.title">Lost Business</T>} period={period} basis="lost_date" filters={covers}
      status={reportStatus(report, ({ totals, leftOut }) => countOf(totals.leads, leftOut))} data={report.data ? data : null}
      chart={{ form: "bar", rows: true }} words={words}
      controls={<GroupBy value={by} onChange={setBy}
        options={(Object.keys(groupings) as LostGrouping[]).filter((each) => each !== "budget" || budgets).map((each) => ({ value: each, label: groupings[each] }))} />}
      summary={report.data && <Summary totals={report.data.totals} />}
      calculation={<T id="analytics.lost.calculation">
        {"Every lead marked Lost in the period and still Lost, by the day it was last marked Lost. A lead that reopened is left out until it is lost again. Quoted Value Lost is the total of the lead's last proposal version before it was lost, once per lead. A lead with no proposal, or whose last version has no total, is unquoted: it counts, and adds nothing to the value. Budget is what was entered when the lead was lost, is never part of the quoted value, and is all that decides the budget range. Unknown holds the leads with nothing entered, a note on its own included."}
      </T>}>
      {report.data && report.data.totals.leads > 0 && <Missing {...report.data} />}
    </ReportCard>
  );
}

function Summary({ totals: { leads, quotedCents, unquoted } }: { totals: LostTotals }) {
  const values = { value: formatFigure(quotedCents, "money"), unquoted: count(unquoted) };
  return (
    <>
      <Plural id="analytics.lost.summary" count={leads} one="{count} lead was lost." other="{count} leads were lost." />{" "}
      {unquoted === leads
        ? <T id="analytics.lost.none-quoted">Nothing had been quoted.</T>
        : unquoted
          ? <T id="analytics.lost.quoted-and-not" values={values}>{"{value} had been quoted, and {unquoted} had no quote."}</T>
          : <T id="analytics.lost.all-quoted" values={values}>{"{value} had been quoted."}</T>}
    </>
  );
}

// How much of the report rests on what people entered.
const Missing = ({ unknown: { reason, competitor, budget } }: LostReport) => (
  <p className="report-count">
    {budget === null
      ? <T id="analytics.lost.missing" values={{ reason: count(reason), competitor: count(competitor) }}>
          {"Not entered on these leads: Reason on {reason}, Competitor on {competitor}."}
        </T>
      : <T id="analytics.lost.missing-with-budget" values={{ reason: count(reason), competitor: count(competitor), budget: count(budget) }}>
          {"Not entered on these leads: Reason on {reason}, Competitor on {competitor}, Budget on {budget}."}
        </T>}
  </p>
);
