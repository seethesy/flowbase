import { z } from "zod";
import { rateColorSchema, type RateColor, type RateScope, type ResolvedRate } from "./pay-rates";
import { PERIODS_A_YEAR } from "./pay-periods";
import { id, localDate } from "./schema-primitives";
import { cents, payTypeSchema } from "./staff-pay";

// What one person is paid for a pay period. Earnings, Staff Hours and Payroll all
// ask payFor, so their numbers can't differ. Everything is straight pay before
// taxes, in whole cents: hundredths of an hour times cents, rounded once per line.

// One row of someone's hours in the period, with the rate for its day.
export type PayRow = {
  hours: number;
  positionId: string | null;
  position: string;
  color: RateColor;
  eventId: string | null;
  eventTitle: string | null;
  approved: boolean;
  rate: Pick<ResolvedRate, "payType" | "rateCents" | "scope"> | null;
};
export type PayExceptionRow = {
  id: string;
  eventId: string | null;
  eventTitle: string | null;
  project: string | null;
  date: string;
  amountCents: number;
  note: string;
};

// hours: worked at a rate per hour. event: a set amount per event worked.
// salary: a period's share of a yearly amount. unpaid: hours that add nothing of
// their own, because a salary, an amount per event or an exception pays them.
// no_rate: hours at a position nobody has set a rate for.
export const payLineSchema = z.object({
  kind: z.enum(["hours", "event", "salary", "unpaid", "no_rate"]),
  position: z.string(),
  payType: payTypeSchema.nullable(),
  rateCents: cents.nullable(),
  color: rateColorSchema.nullable(),
  // Of an amount per event, the event.
  eventTitle: z.string().nullable(),
  hours: z.number().int(),
  approvedHours: z.number().int(),
  amountCents: z.number().int(),
  approvedCents: z.number().int(),
});
export type PayLine = z.infer<typeof payLineSchema>;
export const payExceptionLineSchema = z.object({
  id,
  eventId: id.nullable(),
  // The event's title or the project.
  title: z.string(),
  date: localDate,
  note: z.string(),
  amountCents: cents,
});
export type PayExceptionLine = z.infer<typeof payExceptionLineSchema>;
export const payResultSchema = z.object({
  lines: z.array(payLineSchema),
  exceptions: z.array(payExceptionLineSchema),
  hours: z.number().int(),
  approvedHours: z.number().int(),
  // The lines alone, and with the exceptions.
  linesCents: z.number().int(),
  totalCents: z.number().int(),
  approvedCents: z.number().int(),
  // Positions with hours and no rate.
  missingRates: z.array(z.string()),
});
export type PayResult = z.infer<typeof payResultSchema>;
// What an approved payroll keeps of it.
export type PaycheckDetail = PayResult;

export const amountOf = (hundredths: number, rateCents: number) => Math.round((hundredths * rateCents) / 100);
export const salaryForPeriod = (yearlyCents: number) => Math.round(yearlyCents / PERIODS_A_YEAR);

// What an amount per event is paid once for: the event, and the position too when
// the amount is that position's own.
export const eventPayKey = (row: { eventId: string | null; positionId: string | null; position: string; scope: RateScope }) =>
  `${row.scope === "own_position" ? row.positionId ?? row.position.toLowerCase() : "all"}:${row.eventId}`;

const kindOrder: Record<PayLine["kind"], number> = { salary: 0, hours: 1, event: 2, no_rate: 3, unpaid: 4 };

export function payFor({ rows, exceptions, replacedEvents, paidEvents, salaryCents }: {
  rows: readonly PayRow[];
  // The exceptions that fall in this period.
  exceptions: readonly PayExceptionRow[];
  // Every event an exception pays this person for, in this period or another:
  // their hours for it add nothing more.
  replacedEvents: ReadonlySet<string>;
  // The amounts per event an earlier payroll paid already (eventPayKey): hours of
  // that event left for this period add nothing more.
  paidEvents?: ReadonlySet<string>;
  // Their yearly salary on the period's last day, or null.
  salaryCents: number | null;
}): PayResult {
  const lines = new Map<string, PayLine>();
  const add = (key: string, row: PayRow, line: Pick<PayLine, "kind" | "payType" | "rateCents"> & { eventTitle?: string | null }) => {
    const found = lines.get(key) ?? {
      ...line, position: row.position, color: line.rateCents === null ? null : row.color, eventTitle: line.eventTitle ?? null,
      hours: 0, approvedHours: 0, amountCents: 0, approvedCents: 0,
    };
    found.hours += row.hours;
    if (row.approved) found.approvedHours += row.hours;
    lines.set(key, found);
  };
  for (const row of rows) {
    const place = row.positionId ?? row.position.toLowerCase();
    if (row.eventId && replacedEvents.has(row.eventId)) add(`replaced:${place}`, row, { kind: "unpaid", payType: null, rateCents: null });
    else if (!row.rate) add(`none:${place}`, row, { kind: "no_rate", payType: null, rateCents: null });
    else if (row.rate.payType === "hourly") add(`hours:${place}:${row.rate.rateCents}`, row, { kind: "hours", payType: "hourly", rateCents: row.rate.rateCents });
    else if (row.rate.payType === "per_event" && row.eventId && !paidEvents?.has(eventPayKey({ ...row, scope: row.rate.scope })))
      // One amount an event, however many rows of it that rate covers.
      add(`event:${eventPayKey({ ...row, scope: row.rate.scope })}:${row.rate.rateCents}`, row,
        { kind: "event", payType: "per_event", rateCents: row.rate.rateCents, eventTitle: row.eventTitle });
    else add(`unpaid:${row.rate.payType}:${place}`, row, { kind: "unpaid", payType: row.rate.payType, rateCents: null });
  }
  const paid = [...lines.values()].map((line): PayLine => {
    if (line.kind === "hours") return { ...line, amountCents: amountOf(line.hours, line.rateCents!), approvedCents: amountOf(line.approvedHours, line.rateCents!) };
    if (line.kind === "event") return { ...line, amountCents: line.rateCents!, approvedCents: line.approvedHours > 0 ? line.rateCents! : 0 };
    return line;
  });
  if (salaryCents !== null) {
    const amount = salaryForPeriod(salaryCents);
    paid.push({
      kind: "salary", position: "", payType: "salary", rateCents: salaryCents, color: null, eventTitle: null,
      hours: 0, approvedHours: 0, amountCents: amount, approvedCents: amount,
    });
  }
  paid.sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || (b.rateCents ?? 0) - (a.rateCents ?? 0)
    || a.position.localeCompare(b.position) || (a.eventTitle ?? "").localeCompare(b.eventTitle ?? ""));
  const sum = (of: (line: PayLine) => number) => paid.reduce((total, line) => total + of(line), 0);
  const exceptionLines = exceptions.map((each): PayExceptionLine => ({
    id: each.id, eventId: each.eventId, title: each.eventTitle ?? each.project ?? "", date: each.date, note: each.note, amountCents: each.amountCents,
  }));
  const exceptionCents = exceptionLines.reduce((total, line) => total + line.amountCents, 0);
  const linesCents = sum((line) => line.amountCents);
  return {
    lines: paid,
    exceptions: exceptionLines,
    hours: sum((line) => line.hours),
    approvedHours: sum((line) => line.approvedHours),
    linesCents,
    totalCents: linesCents + exceptionCents,
    // An exception is an Admin's own entry, so it needs no other approval.
    approvedCents: sum((line) => line.approvedCents) + exceptionCents,
    missingRates: [...new Set(paid.filter((line) => line.kind === "no_rate").map((line) => line.position))],
  };
}
