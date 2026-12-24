import { z } from "zod";
import { text, timestamp } from "./schema-primitives.ts";
import { formatBusinessDate } from "./time.ts";

// An event's guest restrictions: the allergy and dietary tags its client gave
// (labels of the Settings lists), one optional line for the kitchen, and "none
// reported" with who confirmed it. The event page edits them; the kitchen event
// menu and the BEO show the same data. No guest counts anywhere, and an event's
// notes are never read for them.
export const RESTRICTIONS_DETAIL_MAX = 300;
const MAX_TAGS = 60;

export const guestRestrictionsSchema = z.object({
  allergies: z.array(z.string()),
  dietary: z.array(z.string()),
  detail: z.string(),
  // The client reported none. Never set while there are tags.
  noneReported: z.object({ by: z.string(), at: timestamp }).nullable(),
  // Their last save; null while nobody has saved any.
  updatedAt: timestamp.nullable(),
});
export type GuestRestrictions = z.infer<typeof guestRestrictionsSchema>;

export const noGuestRestrictions: GuestRestrictions = {
  allergies: [], dietary: [], detail: "", noneReported: null, updatedAt: null,
};

const tags = z.array(text(120).min(1)).max(MAX_TAGS).transform((values) => [...new Set(values)]);
// PUT /api/events/<id>/guest-restrictions. `loadedAt` is the updatedAt the
// person's copy had, so two people never overwrite each other's tags.
export const guestRestrictionsInputSchema = z
  .object({
    allergies: tags,
    dietary: tags,
    detail: text(RESTRICTIONS_DETAIL_MAX),
    noneReported: z.boolean(),
    loadedAt: timestamp.nullable(),
  })
  .strict()
  .refine((input) => !input.noneReported || !(input.allergies.length + input.dietary.length), {
    message: "Remove the tags before you mark that the client reported no restrictions.",
  });
export type GuestRestrictionsInput = z.input<typeof guestRestrictionsInputSchema>;

export const guestRestrictionStates = ["not_reviewed", "none_reported", "restrictions"] as const;
export type GuestRestrictionState = (typeof guestRestrictionStates)[number];
export function restrictionState(value: Pick<GuestRestrictions, "allergies" | "dietary" | "noneReported">): GuestRestrictionState {
  if (value.allergies.length || value.dietary.length) return "restrictions";
  return value.noneReported ? "none_reported" : "not_reviewed";
}

// The words every screen and document uses for the block.
export const restrictionText = {
  title: "Guest Restrictions",
  allergies: "Allergies",
  dietary: "Dietary",
  none: "None",
  notReviewed: "Guest restrictions not reviewed",
  notReviewedDetail: "Nobody has entered allergies or dietary needs for this event. Check the event notes below and ask the salesperson.",
  noneReported: "No guest restrictions reported",
} as const;

// "Dec 14", in business time.
export const shortBusinessDay = (at: string) => formatBusinessDate(at).replace(/, \d{4}$/, "");
export const confirmedText = (confirmed: NonNullable<GuestRestrictions["noneReported"]>) =>
  confirmed.by ? `Confirmed by ${confirmed.by}, ${shortBusinessDay(confirmed.at)}.` : `Confirmed ${shortBusinessDay(confirmed.at)}.`;

// The compact one-line form: "Allergies: Peanuts, Milk · Dietary: Vegan".
export function restrictionsLine(value: GuestRestrictions): string {
  const state = restrictionState(value);
  if (state === "not_reviewed") return restrictionText.notReviewed;
  if (state === "none_reported") return restrictionText.noneReported;
  const column = (name: string, labels: string[]) => `${name}: ${labels.join(", ") || restrictionText.none}`;
  return `${column(restrictionText.allergies, value.allergies)} · ${column(restrictionText.dietary, value.dietary)}`;
}

// The same tags, line and state: a save that changes nothing here is not a change.
export const sameRestrictions = (a: GuestRestrictions | null | undefined, b: GuestRestrictions | null | undefined) =>
  restrictionsKey(a) === restrictionsKey(b);
const restrictionsKey = (value: GuestRestrictions | null | undefined) =>
  value ? JSON.stringify([value.allergies, value.dietary, value.detail, value.noneReported?.at ?? null]) : "";
