import { formatCents } from "../../../../shared/payments";
import type { PayExceptionLine, PayLine, PayResult } from "../../../../shared/pay-run";
import { payTypeLabels, rateLabel, rateUnits } from "../../../../shared/staff-pay";
import { hoursText } from "../../../../shared/work-hours";
import { T } from "../../../app/copy";
import { RecordBubble } from "../../../components/shared";
import { None } from "./parts";
import { RateChip, rateChipClass } from "./rate-chip";

// The lines a person's pay for a period is made of, in Earnings and in Payroll:
// one per pay rate and position, then one per pay exception.
export type ShownLine = { key: string; line: PayLine; exception: null } | { key: string; line: null; exception: PayExceptionLine };
export const shownLines = (pay: Pick<PayResult, "lines" | "exceptions">, withExceptions = true): ShownLine[] => [
  ...pay.lines.map((line, index): ShownLine => ({ key: `${line.kind}-${index}`, line, exception: null })),
  ...(withExceptions ? pay.exceptions.map((exception): ShownLine => ({ key: exception.id, line: null, exception })) : []),
];

// `times`: the hours after the rate, as a phone shows them: "$15.00 × 10.50".
export function LineRate({ shown: { line, exception }, times = false }: { shown: ShownLine; times?: boolean }) {
  if (exception) return <span className={rateChipClass("none")}><T id="compensation.pay-exception">Pay Exception</T></span>;
  if (line.kind === "no_rate") return <RateChip cents={null} color={null} />;
  if (line.kind === "hours") return <RateChip cents={line.rateCents} color={line.color} suffix={times ? ` × ${hoursText(line.hours)}` : undefined} />;
  if (line.rateCents !== null) return <span className={rateChipClass(line.color ?? "none")}>{rateLabel(line.rateCents, rateUnits[line.payType ?? "hourly"])}</span>;
  // Hours that add nothing of their own: a salary, an event's amount or an exception pays them.
  return line.payType ? <span className={rateChipClass("none")}>{payTypeLabels[line.payType]}</span> : <None />;
}
export function LineName({ shown: { line, exception } }: { shown: ShownLine }) {
  if (exception) return <span>{exception.eventId ? <RecordBubble kind="event" id={exception.eventId}>{exception.title}</RecordBubble> : exception.title}
    {exception.note && <small className="pay-note">{exception.note}</small>}</span>;
  if (line.kind === "salary") return <T id="compensation.salary">Salary</T>;
  return <span>{line.position}{line.eventTitle && <small className="pay-note">{line.eventTitle}</small>}
    {line.kind === "unpaid" && line.payType === null && <small className="pay-note"><T id="compensation.paid-by-exception">Paid by a pay exception</T></small>}</span>;
}
export const lineHours = ({ line }: ShownLine) => (line && line.kind !== "salary" ? hoursText(line.hours) : null);
export const LineHours = ({ shown }: { shown: ShownLine }) => <>{lineHours(shown) ?? <None />}</>;
export const LineAmount = ({ shown: { line, exception } }: { shown: ShownLine }) => (line && (line.kind === "unpaid" || line.kind === "no_rate")
  ? <None /> : <>{formatCents((line ?? exception)!.amountCents)}</>);
