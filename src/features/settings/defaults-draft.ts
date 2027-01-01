import type { BusinessDefaults } from "../../../shared/settings";

// Company's Defaults and Text Messages, Setup › Inventory's Per-Guest Ratio
// Defaults and Developer's Monthly Text Limit edit one settings document through
// PUT /api/settings/defaults. Each card owns some of its fields and saves only
// those, onto the latest saved defaults, so a save never changes another card's
// values, saved meanwhile or still being edited.

export type DefaultsCard = "defaults" | "sms" | "text-limit" | "ratios";
const smsFields = ["urgentNotificationTypes"] as const satisfies readonly (keyof BusinessDefaults)[];
// The server takes it from a Software Engineer only.
const textLimitFields = ["monthlySmsCap"] as const satisfies readonly (keyof BusinessDefaults)[];
const ratioFields = ["ratioDefaults"] as const satisfies readonly (keyof BusinessDefaults)[];
const others = new Set<keyof BusinessDefaults>([...smsFields, ...textLimitFields, ...ratioFields, "pullListBufferPercent"]);

// The fields a card owns; Defaults owns every field the others don't.
export function cardFields(card: DefaultsCard, defaults: BusinessDefaults): (keyof BusinessDefaults)[] {
  if (card === "sms") return [...smsFields];
  if (card === "text-limit") return [...textLimitFields];
  if (card === "ratios") return [...ratioFields];
  return (Object.keys(defaults) as (keyof BusinessDefaults)[]).filter((key) => !others.has(key));
}

// The card's fields from `values`, over the latest saved defaults.
export function mergeCard(latest: BusinessDefaults, card: DefaultsCard, values: Partial<Record<keyof BusinessDefaults, unknown>>) {
  const merged: Record<string, unknown> = { ...latest };
  for (const key of cardFields(card, latest)) if (key in values) merged[key] = values[key];
  return merged;
}

// Whether the card's own saved fields differ between two versions: only then
// does its unsaved draft give way to what was saved.
export const cardChanged = (card: DefaultsCard, before: BusinessDefaults, after: BusinessDefaults) =>
  cardFields(card, after).some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));

// ---- The form's text draft ---------------------------------------------------------------------

export type NumberKey =
  | "rentalBufferDaysBefore"
  | "rentalBufferDaysAfter"
  | "monthlySmsCap"
  | "hideCompletedTasksAfterDays"
  | "idleCutoffMinutes"
  | "addendumReminderDays"
  | "paymentReminderDays"
  | "productionEscalationHours"
  | "balanceWarningDays";
const numberKeys: NumberKey[] = [
  "rentalBufferDaysBefore",
  "rentalBufferDaysAfter",
  "monthlySmsCap",
  "hideCompletedTasksAfterDays",
  "idleCutoffMinutes",
  "addendumReminderDays",
  "paymentReminderDays",
  "productionEscalationHours",
  "balanceWarningDays",
];

export type DefaultsDraft = Omit<BusinessDefaults, NumberKey | "cleanupTemplate" | "ratioDefaults"> &
  Record<NumberKey, string> & {
    cleanupTemplate: string;
    ratioDefaults: { category: string; quantity: string; basis: string }[];
  };

const lines = (value: string) =>
  value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
// One section per line: "Kitchen: wipe counters; empty fridge".
const templateText = (template: BusinessDefaults["cleanupTemplate"]) =>
  template.map((section) => `${section.section}: ${section.items.join("; ")}`).join("\n");
const templateOf = (value: string) =>
  lines(value).map((line) => {
    const at = line.indexOf(":");
    const name = at < 0 ? line : line.slice(0, at);
    const items = at < 0 ? "" : line.slice(at + 1);
    return {
      section: name.trim(),
      items: items
        .split(";")
        .map((item) => item.trim())
        .filter(Boolean),
    };
  });
const numberOf = (value: string) => (value.trim() === "" ? NaN : Number(value));

export const draftOf = (defaults: BusinessDefaults): DefaultsDraft => ({
  ...defaults,
  ...(Object.fromEntries(numberKeys.map((key) => [key, String(defaults[key])])) as Record<NumberKey, string>),
  cleanupTemplate: templateText(defaults.cleanupTemplate),
  ratioDefaults: defaults.ratioDefaults.map((row) => ({
    category: row.category,
    quantity: String(row.quantity),
    basis: row.basis,
  })),
});

// The draft as values for the schema to check (numbers may be NaN until then).
export const valuesOf = (draft: DefaultsDraft): Record<keyof BusinessDefaults, unknown> => ({
  ...draft,
  ...Object.fromEntries(numberKeys.map((key) => [key, numberOf(draft[key])])),
  cleanupTemplate: templateOf(draft.cleanupTemplate),
  ratioDefaults: draft.ratioDefaults.map((row) => ({ ...row, quantity: numberOf(row.quantity) })),
});
