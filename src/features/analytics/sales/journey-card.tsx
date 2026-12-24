import { useState } from "react";
import { countOf } from "../../../../shared/analytics";
import type { JourneyStep } from "../../../../shared/lead-journey";
import { journeyRate, shareOf, type JourneyStage } from "../../../../shared/sales-reports";
import { Plural, T, useCopy } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { StepDetail } from "../../../components/reports/funnel";
import { formatFigure, formatHours } from "../../../components/reports/format";
import { ReportCard } from "../../../components/reports/report-card";
import { reportStatus, type ReportWords } from "../../../components/reports/report-state";
import { colorSeries, type ReportData } from "../../../components/reports/series";
import { analyticsApi } from "../../../services/analytics";
import { LeadSourceFilter, SalespersonFilter, useCardScope, useSalespeople } from "./card-options";

const words: ReportWords = {
  none: <T id="analytics.journey.none">No leads received in this period.</T>,
  counted: (count) => <Plural id="analytics.journey.leads" count={count} one="{count} lead" other="{count} leads" />,
};
const percent = (share: number | null) => (share === null ? "—" : formatFigure(share, "percent"));
const count = (value: number | null) => (value === null ? "—" : formatFigure(value, "count"));
// The first step is timed in working hours, as reply times are; the rest by the clock.
const time = (hours: number, step: string) => formatHours(hours, step === "first_response");

function useStepNames(): Record<JourneyStep, string> {
  return {
    inquiry: useCopy("analytics.journey.inquiry", "Inquiry"),
    first_response: useCopy("analytics.journey.first-response", "First Response"),
    proposal_sent: useCopy("analytics.journey.proposal-sent", "Proposal Sent"),
    closing: useCopy("analytics.journey.closing", "Closing"),
    closed: useCopy("analytics.journey.closed", "Closed"),
  };
}

// From Inquiry to Booked: how far the leads received in the period came, and
// where the rest stopped.
export function JourneyCard() {
  const { asked, period, covers, own } = useCardScope();
  const [sources, setSources] = useState<string[]>([]);
  const [salespeople, setSalespeople] = useState<string[]>([]);
  const people = useSalespeople(own);
  const query = { ...asked, sources, salespeople };
  const report = useResource(["analytics", "journey", query], () => analyticsApi.journey(query));
  const names = useStepNames();
  const stages = report.data?.stages ?? [];
  const data: ReportData = {
    category: useCopy("analytics.journey.stage", "Stage"), unit: "count",
    series: colorSeries([{ key: "leads", name: useCopy("analytics.journey.leads-column", "Leads") }]),
    columns: [
      { key: "open", name: useCopy("analytics.journey.open", "Still Open"), unit: "count" },
      { key: "lost", name: useCopy("analytics.journey.lost", "Lost"), unit: "count" },
      { key: "time", name: useCopy("analytics.journey.time-column", "Median Time From the Step Before"), unit: "count", write: (hours, row) => time(hours, row.key) },
    ],
    rows: stages.map((stage) => ({ key: stage.step, label: names[stage.step], values: { leads: stage.leads, open: stage.open, lost: stage.lost, time: stage.medianHours } })),
  };
  return (
    <ReportCard title={<T id="analytics.journey.title">From Inquiry to Booked</T>} period={period} basis="received_date"
      filters={[...covers, sources.join(", "), people.filter(({ id }) => salespeople.includes(id)).map(({ name }) => name).join(", ")]}
      status={reportStatus(report, ({ leads, leftOut }) => countOf(leads, leftOut))} data={report.data ? data : null}
      chart={{ form: "funnel", detail: (row) => <Between before={stages[row - 1]} now={stages[row]} names={names} /> }}
      summary={<Rates stages={stages} />} words={words}
      more={{
        set: Number(sources.length > 0) + Number(salespeople.length > 0),
        controls: <>
          <LeadSourceFilter found={report.data?.sources ?? []} value={sources} onChange={setSources} />
          {!own && <SalespersonFilter people={people} value={salespeople} onChange={setSalespeople} />}
        </>,
      }}
      calculation={<T id="analytics.journey.calculation">
        {"Every lead received in the period counts once at each stage it reached, however often it was reopened or moved back, and even if it was lost later. First Response is a lead's first move out of Inquiry; Closed is a booking. A lead that skipped a stage counts as having passed it, and adds no time to or from it. A lead that went no further is lost if it is marked Lost now, and still open if not. The time to First Response is in working hours (Monday to Friday, 9 AM to 5 PM); the others are by the clock."}
      </T>} />
  );
}

// The two rates the report is about.
function Rates({ stages }: { stages: readonly JourneyStage[] }) {
  const at = (step: JourneyStep) => stages.find((stage) => stage.step === step)?.leads ?? 0;
  const [leads, sent, closed] = [at("inquiry"), at("proposal_sent"), at("closed")].map((value) => count(value));
  const afterProposal = journeyRate(stages, "proposal_sent", "closed");
  return (
    <>
      <T id="analytics.journey.overall" values={{ rate: percent(journeyRate(stages, "inquiry", "closed")), closed, leads }}>
        {"Inquiry to Closed: {rate} ({closed} of {leads})."}
      </T>{" "}
      {afterProposal === null
        ? <T id="analytics.journey.no-proposal">No proposal was sent.</T>
        : <T id="analytics.journey.after-proposal" values={{ rate: percent(afterProposal), closed, sent }}>
            {"Proposal Sent to Closed: {rate} ({closed} of {sent})."}
          </T>}
    </>
  );
}

// What became of the leads at one stage: they went on, are still open or were
// lost. The three add up to them all.
function Between({ before, now, names }: { before: JourneyStage | undefined; now: JourneyStage | undefined; names: Record<JourneyStep, string> }) {
  if (!before || !now) return null;
  const share = (part: number | null) =>
    <T id="analytics.journey.share" values={{ share: percent(shareOf(part ?? 0, before.leads)), leads: count(before.leads) }}>{"{share} of {leads}"}</T>;
  return (
    <StepDetail title={<T id="analytics.journey.between" values={{ from: names[before.step], to: names[now.step] }}>{"{from} to {to}"}</T>}
      facts={[
        { key: "moved", name: <T id="analytics.journey.moved-on">Moved On</T>, value: count(now.leads), note: share(now.leads) },
        { key: "open", name: <T id="analytics.journey.open">Still Open</T>, value: count(before.open), note: <T id="analytics.journey.not-lost">Not counted as lost</T> },
        { key: "lost", name: <T id="analytics.journey.lost">Lost</T>, value: count(before.lost), note: share(before.lost) },
        {
          key: "time", name: <T id="analytics.journey.time">Median Time</T>,
          value: now.medianHours === null ? "—" : time(now.medianHours, now.step),
          note: now.medianHours === null ? <T id="analytics.journey.no-time">No lead moved straight between the two</T> : <T id="analytics.journey.between-stages">Between the two stages</T>,
        },
      ]} />
  );
}
