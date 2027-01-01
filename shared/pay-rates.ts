import { z } from "zod";
import { id, localDate } from "./schema-primitives";
import { cents, payTypeSchema, rateLabel, rateUnits, type PayType } from "./staff-pay";

// What an hour of work pays. The company sets a rate for each position of the
// staff position list; a person can have rates of their own where theirs
// differs. A rate counts from the day it is set until the day the next one is,
// so every rate is a stretch of days and hours keep the rate of their own day.
// The screens, the server and the tests all ask resolveRate.

// The colors a position's rate can have. They mark that rate wherever it shows.
export const rateColors = ["green", "purple", "orange", "yellow", "blue", "teal"] as const;
export const rateColorSchema = z.enum(rateColors);
export type RateColor = z.infer<typeof rateColorSchema>;
export const rateColorLabels: Record<RateColor, string> = {
  green: "Green",
  purple: "Purple",
  orange: "Orange",
  yellow: "Yellow",
  blue: "Blue",
  teal: "Teal",
};
// The color of a position nobody has picked one for: always the same one for
// the same position, whatever the order of the list.
export const defaultRateColor = (positionId: string): RateColor =>
  rateColors[(Number.parseInt(positionId.slice(0, 8), 16) || 0) % rateColors.length];

// The days a rate counts: from `from` until the day before `to` (null: still).
type Stretch = { from: string; to: string | null };
export type CompanyRate = Stretch & { positionId: string; rateCents: number };
// Someone's own rate. positionId null: All Positions. unplaced: a rate whose
// position nobody has picked yet, which counts for nothing until someone does.
export type OwnRate = Stretch & {
  id: string;
  userId: string | null;
  staffName: string;
  positionId: string | null;
  unplaced: boolean;
  payType: PayType;
  rateCents: number | null;
};

export const rateScopes = ["own_position", "own_all", "company"] as const;
export type RateScope = (typeof rateScopes)[number];
export type ResolvedRate = { payType: PayType; rateCents: number; scope: RateScope; rateId: string | null };

// Someone with hours: an account or a person of the directory by id, or a name
// typed on a schedule, which has no id.
export type PayPerson = { userId: string | null; name: string };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
// A rate or a row kept by name alone is that person's when the names match.
export const isSamePerson = (row: PayPerson, person: PayPerson) =>
  row.userId ? row.userId === person.userId : sameName(row.name, person.name);
// One key per person, for grouping rows.
export const personKey = (person: PayPerson) => person.userId ?? `name:${person.name.trim().toLowerCase()}`;

const covers = (rate: Stretch, date: string) => rate.from <= date && (rate.to === null || date < rate.to);
const byStart = (a: Stretch, b: Stretch) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);

// The rate for a day at a position: the person's own rate for that position,
// then their own rate for All Positions, then the company's rate for the
// position. A day before any of those rates was set takes the first one set
// after it, in the same order, so hours can be logged before their rate is.
export function resolveRate(
  rates: { own: readonly OwnRate[]; company: readonly CompanyRate[] },
  person: PayPerson,
  positionId: string | null,
  date: string,
): ResolvedRate | null {
  const own = rates.own.filter((rate) => !rate.unplaced && rate.rateCents !== null
    && isSamePerson({ userId: rate.userId, name: rate.staffName }, person));
  const tiers: { scope: RateScope; rates: (Stretch & { payType: PayType; rateCents: number; id: string | null })[] }[] = [
    { scope: "own_position", rates: positionId === null ? [] : own.filter((rate) => rate.positionId === positionId).map((rate) => ({ ...rate, rateCents: rate.rateCents! })) },
    { scope: "own_all", rates: own.filter((rate) => rate.positionId === null).map((rate) => ({ ...rate, rateCents: rate.rateCents! })) },
    { scope: "company", rates: positionId === null ? [] : rates.company.filter((rate) => rate.positionId === positionId).map((rate) => ({ ...rate, payType: "hourly" as const, id: null })) },
  ];
  const pick = (match: (rate: Stretch) => boolean): ResolvedRate | null => {
    for (const tier of tiers) {
      const [found] = tier.rates.filter(match).sort(byStart);
      if (found) return { payType: found.payType, rateCents: found.rateCents, scope: tier.scope, rateId: found.id };
    }
    return null;
  };
  return pick((rate) => covers(rate, date)) ?? pick((rate) => rate.from > date);
}

// Someone's yearly salary for a period, on its last day. Pay by the year needs no
// hours, so it counts only in periods that end once it was set; `worked` lets
// hours logged before then have it, as they have any other rate.
export function salaryFor(own: readonly OwnRate[], person: PayPerson, lastDay: string, worked: boolean): number | null {
  const rate = resolveRate({ own, company: [] }, person, null, lastDay);
  if (rate?.payType !== "salary") return null;
  return worked || own.some((each) => each.id === rate.rateId && each.from <= lastDay) ? rate.rateCents : null;
}

// The position a name on a schedule or a row means. A position keeps its rate
// when it is renamed, so its earlier names still find it; a name in use now wins
// over an archived position's and over an earlier name.
export type NamedPosition = { id: string; name: string; archived: boolean; formerNames: readonly string[] };
export function positionNamed<P extends NamedPosition>(positions: readonly P[], name: string): P | null {
  if (!name.trim()) return null;
  const named = positions.filter((position) => sameName(position.name, name));
  return named.find((position) => !position.archived) ?? named[0]
    ?? positions.find((position) => position.formerNames.some((former) => sameName(former, name))) ?? null;
}

// Company Settings › Setup › Compensation: Position Pay Rates and Staff Pay Rates, with
// the rates that count today.
export const positionPaySchema = z.object({
  id,
  name: z.string(),
  // null: No Rate.
  rateCents: cents.nullable(),
  color: rateColorSchema,
  approvesHours: z.boolean(),
});
export type PositionPay = z.infer<typeof positionPaySchema>;
export const positionPayUpdateSchema = z
  .object({ rateCents: cents.nullable(), color: rateColorSchema, approvesHours: z.boolean() })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change.");
export type PositionPayUpdate = z.infer<typeof positionPayUpdateSchema>;

export const staffRateSchema = z.object({
  id,
  userId: id.nullable(),
  staffName: z.string(),
  payType: payTypeSchema,
  // null: All Positions, or none picked yet when `unplacedLabel` says so.
  positionId: id.nullable(),
  positionName: z.string().nullable(),
  // The position's name as it was typed, until someone picks the position it means.
  unplacedLabel: z.string().nullable(),
  // null: a pay type without an amount yet.
  rateCents: cents.nullable(),
  from: localDate,
});
export type StaffRate = z.infer<typeof staffRateSchema>;

export const SALARY_ALL_POSITIONS = "A salary covers every position. Choose All Positions.";
const salaryCoversAll = (value: { payType?: PayType; positionId?: string | null }) =>
  value.payType !== "salary" || !value.positionId;
export const staffRateInputSchema = z
  .object({ userId: id, payType: payTypeSchema, positionId: id.nullable(), rateCents: cents })
  .strict()
  .refine(salaryCoversAll, { message: SALARY_ALL_POSITIONS, path: ["positionId"] });
export type StaffRateInput = z.infer<typeof staffRateInputSchema>;
export const staffRateUpdateSchema = z
  .object({ payType: payTypeSchema, positionId: id.nullable(), rateCents: cents })
  .partial()
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Nothing to change.");
export type StaffRateUpdate = z.infer<typeof staffRateUpdateSchema>;

// The directory's Rate for someone: "$24.00 / hr, $29.00 / hr (Bartender)".
export const ownRatesText = (rates: readonly Pick<StaffRate, "payType" | "rateCents" | "positionId" | "positionName" | "unplacedLabel">[]) =>
  [...rates].sort((a, b) => Number(a.positionId !== null || a.unplacedLabel !== null) - Number(b.positionId !== null || b.unplacedLabel !== null))
    .map((rate) => rateLabel(rate.rateCents, rateUnits[rate.payType], rate.positionName ?? rate.unplacedLabel ?? ""))
    .filter(Boolean).join(", ");

// GET /api/pay-settings/rates
export const payRatesSchema = z.object({
  positions: z.array(positionPaySchema),
  staff: z.array(staffRateSchema),
});
export type PayRates = z.infer<typeof payRatesSchema>;

