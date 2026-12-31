import { useState } from "react";
import { Send } from "lucide-react";
import type { WaitingEvent } from "../../../../shared/compensation";
import { hoursText, hoursTotals, rateTotals, type HoursRow, type PeriodView } from "../../../../shared/work-hours";
import { T } from "../../../app/copy";
import { LayoutItem } from "../../../app/live-edit/layout-row";
import { Block, PageGrid } from "../../../app/live-edit/page-grid";
import { useResource } from "../../../app/useResource";
import { Button, confirmDialog, ErrorText, LoadingSkeleton, PageHeader } from "../../../components/shared";
import { approvalsApi, hoursApi } from "../../../services/compensation";
import { ApiRequestError } from "../../../services/core";
import { ApproveCard } from "./approve-card";
import { ConfirmCard } from "./confirm-card";
import { dayText, PayTile, RowRate } from "./parts";
import { DuePill, NoScheduleCard, PeriodPicker, usePeriodParam } from "./period-picker";
import { TimeCard } from "./time-card";
import "./compensation.css";

// Compensation › Hours: the hours a person worked, one pay period at a time. Events
// that wait for their hours come first, then the hours they approve for others.
export function HoursPage() {
  const [period, setPeriod] = usePeriodParam();
  const hours = useResource(["hours", period ?? "now"], () => hoursApi.mine(period), { keepPrevious: true });
  const approvals = useResource(["hours-approvals"], approvalsApi.list);
  const reload = () => { hours.reload(); approvals.reload(); };
  const { data } = hours;
  const view = data?.view;
  const team = (approvals.data?.groups ?? []).filter((group) => group.captain);
  const rest = (approvals.data?.groups ?? []).filter((group) => !group.captain);
  return <>
    <PageHeader pageKey="compensation.hours" eyebrow={<T id="compensation.eyebrow">Compensation</T>} title={<T id="compensation.hours.title">Hours</T>}
      titleAside={<PeriodPicker view={view} onChange={setPeriod}>{view && !view.approved && <DuePill view={view} />}</PeriodPicker>}>
      {view && !view.approved && <LayoutItem id="compensation.submit-hours" name="Submit Hours">
        <SubmitHours view={view} rows={data.rows} onSubmitted={reload} />
      </LayoutItem>}
    </PageHeader>
    <ErrorText message={hours.error ?? approvals.error} />
    <PageGrid pageKey="compensation.hours">
      {data && data.cards.length > 0 && <Block id="confirm" name="Confirm Your Event Hours" h={8}><ConfirmCard hours={data} onChanged={reload} /></Block>}
      {data && team.length > 0 && <Block id="approve-team" name="Approve Your Team's Hours" h={12}>
        <ApproveCard team groups={team} positions={data.positions} onChanged={reload} />
      </Block>}
      {data && rest.length > 0 && <Block id="approve" name="Approve Hours" h={12}>
        <ApproveCard team={false} groups={rest} positions={data.positions} onChanged={reload} />
      </Block>}
      {data && view && <Block id="totals" name="Totals" h={4}><HoursTiles view={view} rows={data.rows} /></Block>}
      <Block id="time" name="Time" h={20}>
        {!data ? <LoadingSkeleton /> : view ? <TimeCard hours={{ ...data, view }} onChanged={reload} /> : <NoScheduleCard title={<T id="compensation.time.title">Time</T>} />}
      </Block>
    </PageGrid>
  </>;
}

// The period's hours, and those at each pay rate.
function HoursTiles({ view, rows }: { view: PeriodView; rows: readonly HoursRow[] }) {
  return <div className="pay-tiles" data-testid="hours-totals">
    <PayTile label={<T id="compensation.total-hours">Total Hours</T>}>{hoursText(hoursTotals(view.period, rows).hours)}</PayTile>
    {rateTotals(rows).map((total) => <PayTile key={`${total.rate?.payType}:${total.rate?.rateCents}:${total.rate?.color}`} label={<span title={total.positions.join(", ")}><RowRate rate={total.rate} /></span>}>
      {hoursText(total.hours)}
    </PayTile>)}
  </div>;
}

// The events the server says still wait, from its refusal.
const waitingOf = (error: unknown): WaitingEvent[] | null =>
  error instanceof ApiRequestError && error.code === "EVENTS_TO_CONFIRM" ? (error.body as { waiting?: WaitingEvent[] }).waiting ?? [] : null;

function SubmitHours({ view, rows, onSubmitted }: { view: PeriodView; rows: readonly HoursRow[]; onSubmitted: () => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const left = rows.filter((row) => row.status === "not_submitted" || row.status === "sent_back").length;
  const send = async (anyway = false): Promise<void> => {
    setSaving(true); setError("");
    try { await hoursApi.submit(view.period.start, anyway); onSubmitted(); }
    catch (e) {
      const waiting = waitingOf(e);
      if (!waiting) return setError((e as Error).message);
      const sure = await confirmDialog({
        title: <T id="compensation.submit.waiting-title">Send the rest of your hours?</T>,
        body: <><T id="compensation.submit.waiting-body">You haven't confirmed your hours for:</T>
          <ul className="pay-list">{waiting.map((event) => <li key={event.cardId}>{event.eventTitle}, {dayText(event.date)}</li>)}</ul></>,
        confirmLabel: <T id="compensation.submit.anyway">Send the Rest</T>,
      });
      if (sure) await send(true);
    } finally { setSaving(false); }
  };
  return <>
    <ErrorText message={error} />
    <Button variant="outline" data-guide="compensation.submit-hours" disabled={saving || !left} onClick={() => void send()}>
      <Send size={16} aria-hidden="true" /><T id="compensation.submit-hours">Submit Hours</T>
    </Button>
  </>;
}
