import { z } from "zod";
import { id, localDate, text } from "./schema-primitives";

// Pay types, amounts and pay exceptions. Pay lives in its own tables, never on
// users, so it never rides along on other queries. Admin and Software Engineer
// read and edit it by default (the Staff Pay area).

export const payTypes = ["hourly", "per_event", "salary"] as const;
export const payTypeSchema = z.enum(payTypes);
export type PayType = z.infer<typeof payTypeSchema>;
export const payTypeLabels: Record<PayType, string> = {
  hourly: "Hourly",
  per_event: "Per Event",
  salary: "Salary",
};
// The unit a rate is quoted in, from the pay type.
export const rateUnits = { hourly: "hour", per_event: "event", salary: "year" } as const satisfies Record<PayType, string>;
export type RateUnit = (typeof rateUnits)[PayType];
export const rateUnitValues = ["hour", "event", "year"] as const;
const unitSuffix: Record<RateUnit, string> = { hour: "/ hr", event: "/ event", year: "/ yr" };

export const cents = z.number().int().min(0).max(100_000_000);

// "$28.00 / hr" or "$28.00 / hr (bartender)".
export const dollars = (value: number) =>
  `$${(value / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export function rateLabel(rateCents: number | null, unit: RateUnit | null, label = "") {
  if (rateCents === null || !unit) return "";
  return `${dollars(rateCents)} ${unitSuffix[unit]}${label ? ` (${label})` : ""}`;
}

// Pay for one event or one project beside the person's normal rate. One for an
// event replaces their pay for it; one for a project is added in the period of
// its day.
export const payExceptionSchema = z.object({
  id,
  // null: kept by a name that matches no one in the directory.
  userId: id.nullable(),
  staffFullName: z.string(),
  eventId: id.nullable(),
  eventTitle: z.string().nullable(),
  project: z.string().nullable(),
  // The event's day, or the one picked for a project.
  date: localDate,
  amountCents: cents,
  note: z.string(),
  // An approved payroll paid it, so it can't change.
  paid: z.boolean(),
});
export type PayException = z.infer<typeof payExceptionSchema>;

const oneTarget = (value: { eventId?: string | null; project?: string | null }) =>
  Boolean(value.eventId) !== Boolean(value.project?.trim());
export const payExceptionInputSchema = z
  .object({
    userId: id.nullable().default(null),
    // Of someone without an id.
    staffFullName: text(200).default(""),
    eventId: id.nullable().default(null),
    project: text(200).nullable().default(null),
    // The day of a project; today when none is given.
    payDate: localDate.nullable().default(null),
    amountCents: cents,
    note: text(1000).default(""),
  })
  .strict()
  .refine((value) => value.userId !== null || value.staffFullName !== "", { message: "Choose a person.", path: ["userId"] })
  .refine(oneTarget, "Choose an event or name a project.");
export type PayExceptionInput = z.input<typeof payExceptionInputSchema>;
export const payExceptionUpdateSchema = z
  .object({
    eventId: id.nullable().optional(),
    project: text(200).nullable().optional(),
    payDate: localDate.optional(),
    amountCents: cents.optional(),
    note: text(1000).optional(),
  })
  .strict();
export type PayExceptionUpdate = z.infer<typeof payExceptionUpdateSchema>;
