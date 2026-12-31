import type { ReactNode } from "react";
import { CircleHelp, CircleSlash, Inbox, Lock } from "lucide-react";
import { notAllowed, type Answer, type LeftOut, type MissingReason } from "../../../shared/analytics";
import { Plural, T } from "../../app/copy";
import { CardPlaceholder, useLoadingHold } from "../shared/loading";
import { EmptyState } from "../shared/empty-state";
import { ErrorText } from "../shared/error-text";
import { FactDot } from "../shared/facts";
import { Button } from "../ui/button";

// What a report has to show: an answer (shared/analytics.ts), or that it is
// still coming or couldn't be loaded.
export type ReportStatus = Answer | { state: "loading" } | { state: "failed"; message: string; retry: () => void };

type Load<T> = { data?: T; error?: string; errorStatus?: number; reload: () => void };
// A report's status from its request (useResource): `pick` takes the answer the
// report is about from what came back.
export function reportStatus<T>(load: Load<T>, pick: (data: T) => Answer): ReportStatus {
  if (load.errorStatus === 403) return notAllowed;
  if (load.data !== undefined) return pick(load.data);
  return load.error ? { state: "failed", message: load.error, retry: load.reload } : { state: "loading" };
}

// The words a report brings for its own states.
export type ReportWords = {
  // No records: "No finished events in this period."
  none: ReactNode;
  // Not enough data: why, where the shared reason doesn't say it.
  reason?: ReactNode;
  // Not collected: what the app doesn't record.
  missing?: ReactNode;
  // The records behind the figure: "12 finished events".
  counted: (count: number) => ReactNode;
};

const reasons: Record<MissingReason, ReactNode> = {
  no_complete_costs: <T id="shared.report-state.no-complete-costs">No finished event in this period has its costs marked complete.</T>,
  no_costs: <T id="shared.report-state.no-costs">None of these events has a cost entered yet.</T>,
  no_totals: <T id="shared.report-state.no-totals">None of these records has a total yet.</T>,
  no_comparable_units: <T id="shared.report-state.no-comparable-units">None of these prices is in a unit that can be compared.</T>,
  no_lead_times: <T id="shared.report-state.no-lead-times">None of these bookings has an event date on or after the day it was booked.</T>,
  zero_base: <T id="shared.report-state.zero-base">It would be a percentage of zero.</T>,
  no_base: <T id="shared.report-state.no-base">There is nothing earlier to compare with.</T>,
};

// The status to draw: a placeholder that has shown stays a moment, never flashing.
export function useSettled(status: ReportStatus): ReportStatus {
  return useLoadingHold(status.state === "loading") ? { state: "loading" } : status;
}

// Whether a status has a number to show (a true zero is one).
export const hasNumber = (status: ReportStatus): status is Extract<Answer, { value: number }> => status.state === "value" || status.state === "zero";

// A report with no number to show, each case in its own words: never a zero, an
// empty chart or a blank card. Null when there is a number.
export function ReportState({ status, words, compact = false }: { status: ReportStatus; words: ReportWords; compact?: boolean }) {
  switch (status.state) {
    case "loading":
      return <CardPlaceholder variant={compact ? "stat" : "chart"} />;
    case "failed":
      return (
        <div className="report-failed">
          <ErrorText message={status.message} />
          <Button type="button" variant="outline" onClick={status.retry}><T id="shared.report-state.retry">Retry</T></Button>
        </div>
      );
    case "no_records":
      return <EmptyState compact={compact} icon={Inbox} title={words.none} />;
    case "not_enough_data":
      return <EmptyState compact={compact} icon={CircleHelp} title={<><T id="shared.report-state.not-enough-data">Not enough data to calculate.</T> {words.reason ?? reasons[status.reason]}</>} />;
    case "not_collected":
      return <EmptyState compact={compact} icon={CircleSlash} title={<><T id="shared.report-state.not-collected">Not collected.</T> {words.missing}</>} />;
    case "not_allowed":
      return <EmptyState compact={compact} icon={Lock} title={<T id="shared.report-state.not-allowed">You don't have access to this report.</T>} />;
    case "value":
    case "zero":
    default:
      return null;
  }
}

// The small line under every answer: how many records are behind it, and how
// many were left out, after the date they are counted by where that isn't said
// above. A report the app has nothing recorded for has no count.
export const isCounted = (status: ReportStatus): status is Exclude<Answer, { state: "not_collected" | "not_allowed" }> =>
  hasNumber(status) || status.state === "no_records" || status.state === "not_enough_data";
export function RecordCount({ status, words, basis }: { status: ReportStatus; words: ReportWords; basis?: ReactNode }) {
  if (!isCounted(status)) return null;
  const out = status.leftOut.reduce((all, { count }) => all + count, 0);
  return (
    <p className="report-count">
      {basis && <>{basis}<FactDot /></>}
      <T id="shared.report-state.based-on" values={{ records: words.counted(status.records) }}>{"Based on {records}."}</T>
      {out > 0 && <> <Plural id="shared.report-state.left-out" count={out} one="{count} left out." other="{count} left out." /></>}
    </p>
  );
}

// Why records were left out, a line to a reason.
export function LeftOutLine({ reason, count }: LeftOut) {
  if (reason === "costs_incomplete")
    return <Plural id="shared.report-state.costs-incomplete" count={count} one="{count} event left out: its costs are not marked complete." other="{count} events left out: their costs are not marked complete." />;
  if (reason === "no_costs")
    return <Plural id="shared.report-state.no-costs-left-out" count={count} one="{count} event left out: it has no costs entered yet." other="{count} events left out: they have no costs entered yet." />;
  if (reason === "no_booking_date")
    return <Plural id="shared.report-state.no-booking-date" count={count} one="{count} lead left out: the day it was booked isn't known." other="{count} leads left out: the days they were booked aren't known." />;
  if (reason === "past_record")
    return <Plural id="shared.report-state.past-record" count={count} one="{count} lead left out: it was imported from past records, so the day it arrived isn't known." other="{count} leads left out: they were imported from past records, so the days they arrived aren't known." />;
  if (reason === "no_reply_time")
    return <Plural id="shared.report-state.no-reply-time" count={count} one="{count} lead left out: when it was first answered isn't known." other="{count} leads left out: when they were first answered isn't known." />;
  if (reason === "no_lost_date")
    return <Plural id="shared.report-state.no-lost-date" count={count} one="{count} lead left out: it was imported already lost, so the day it was lost isn't known." other="{count} leads left out: they were imported already lost, so the days they were lost aren't known." />;
  if (reason === "no_event_date")
    return <Plural id="shared.report-state.no-event-date" count={count} one="{count} booking left out: its event has no date yet." other="{count} bookings left out: their events have no date yet." />;
  if (reason === "after_event")
    return <Plural id="shared.report-state.after-event" count={count} one="{count} booking left out: it was booked after the event." other="{count} bookings left out: they were booked after the event." />;
  if (reason === "no_total")
    return <Plural id="shared.report-state.no-total" count={count} one="{count} record left out: it has no total yet." other="{count} records left out: they have no total yet." />;
  if (reason === "no_client")
    return <Plural id="shared.report-state.no-client" count={count} one="{count} event left out: it has no client." other="{count} events left out: they have no client." />;
  if (reason === "unit_not_comparable")
    return <Plural id="shared.report-state.unit-not-comparable" count={count} one="{count} price left out: its unit can't be compared." other="{count} prices left out: their units can't be compared." />;
  return <Plural id="shared.report-state.no-date" count={count} one="{count} event left out: it has no date yet." other="{count} events left out: they have no date yet." />;
}
