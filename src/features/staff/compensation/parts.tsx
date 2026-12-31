import type { ReactNode } from "react";
import { payTypeLabels } from "../../../../shared/staff-pay";
import { formatBusinessTime, formatBusinessWeekdayDate, withoutYear } from "../../../../shared/time";
import {
  changedFrom, hoursStatusLabels, type HoursPosition, type PlainHoursRow, type ShownRate, type ShownStatus,
} from "../../../../shared/work-hours";
import { LabelT, T } from "../../../app/copy";
import { RecordBubble } from "../../../components/shared";
import type { DropdownOption } from "../../../components/ui/Dropdown";
import { RateChip, rateChipClass } from "./rate-chip";
import "./compensation.css";

// The small pieces Hours, Earnings, Staff Hours and Payroll share.

export const dayText = (date: string) => withoutYear(formatBusinessWeekdayDate(date));
export const timeText = (time: string) => formatBusinessTime(time) || "–";
export const spanText = (times: { start: string; end: string }) => `${timeText(times.start)} – ${timeText(times.end)}`;

const tones: Record<ShownStatus, string> = {
  to_confirm: "warning", not_submitted: "neutral", submitted: "info", sent_back: "error", approved: "success",
};
// `waits`: hours not sent yet stand out, on the pages that wait for them.
export function HoursStatusPill({ status, waits = false }: { status: ShownStatus; waits?: boolean }) {
  return <span className={`status-pill status-pill--${waits && status === "not_submitted" ? "warning" : tones[status]}`}>
    <LabelT id="labels.hours-status" value={status}>{hoursStatusLabels[status]}</LabelT>
  </span>;
}

// A row's rate: its amount per hour, or how the person is paid when an hour has none.
export function RowRate({ rate }: { rate: ShownRate | null }) {
  return rate && rate.rateCents === null
    ? <span className={rateChipClass("none")}>{payTypeLabels[rate.payType]}</span>
    : <RateChip cents={rate?.rateCents ?? null} color={rate?.color ?? null} />;
}

export const None = () => <span className="pay-quiet">–</span>;
export function EventOf({ row }: { row: { eventId: string | null; eventTitle: string | null } }) {
  return row.eventId ? <RecordBubble kind="event" id={row.eventId}>{row.eventTitle}</RecordBubble> : <None />;
}
export function PersonOf({ person }: { person: { userId: string | null; name: string } }) {
  return person.userId ? <RecordBubble kind="person" id={person.userId}>{person.name}</RecordBubble> : <span>{person.name}</span>;
}

export const NextDay = () => <small className="pay-next-day"><T id="compensation.next-day">Next Day</T></small>;
export const OverPill = () => <span className="status-pill status-pill--warning"><T id="compensation.over-40">Over 40</T></span>;

// What someone else did to a row, under its status.
export function ChangeNote({ row }: { row: Pick<PlainHoursRow, "change" | "note" | "status"> }) {
  const { change } = row;
  if (row.status === "sent_back") return <small className="pay-note">{change && `${change.by}: `}{row.note}</small>;
  if (change?.kind === "added") return <small className="pay-note"><T id="compensation.added-by" values={{ name: change.by }}>{"{name} added this"}</T></small>;
  if (change?.kind !== "changed") return null;
  return <small className="pay-note"><T id="compensation.changed-by" values={{ name: change.by, what: changedFrom(change) }}>{"{name} changed {what}"}</T></small>;
}

export function PayTile({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <section className="panel pay-tile"><h2 className="pay-tile__label">{label}</h2><strong className="pay-tile__value">{children}</strong></section>;
}

export const positionChoices = (positions: readonly HoursPosition[]): DropdownOption[] =>
  positions.map(({ id, name }) => ({ value: id, label: name, text: name }));
