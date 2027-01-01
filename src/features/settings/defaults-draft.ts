import type { BusinessDefaults } from "../../../shared/settings";

// Company Settings' cards for Defaults, Text Messages, Event Cards, Per-Guest
// Ratio Defaults and the Pull List Buffer, and Developer's Monthly Text Limit,
// edit one settings document through PUT /api/settings/defaults. Each card owns
// some of its fields and saves only those, onto the latest saved defaults, so a
// save never changes another card's values, saved meanwhile or still being
// edited. The usage limits (freeTierLimits) are Developer › Connections ›
// Usage's, which merges them the same way.

const fieldsOf = {
  tasks: ["defaultTaskManagers", "hideCompletedTasksAfterDays"],
  rentals: ["rentalBufferDaysBefore", "rentalBufferDaysAfter"],
  "time-tracking": ["idleCutoffMinutes", "timeIntervalMinutes"],
  reminders: ["addendumReminderDays", "paymentReminderDays", "productionEscalationHours", "balanceWarningDays"],
  readiness: ["readinessStartDays"],
  beo: ["cleanupTemplate"],
  "payment-terms": ["paymentTerms"],
  sms: ["urgentNotificationTypes"],
  // The server takes it from a Software Engineer only.
  "text-limit": ["monthlySmsCap"],
  "event-cards": ["hiddenEventCards"],
  ratios: ["ratioDefaults"],
  "pull-list-buffer": ["pullListBufferPercent"],
} as const satisfies Record<string, readonly (keyof BusinessDefaults)[]>;
export type DefaultsCard = keyof typeof fieldsOf;
export const defaultsCards = Object.keys(fieldsOf) as DefaultsCard[];

// The fields a card owns.
export const cardFields = (card: DefaultsCard): readonly (keyof BusinessDefaults)[] => fieldsOf[card];

// The card's fields from `values`, over the latest saved defaults.
export function mergeCard(latest: BusinessDefaults, card: DefaultsCard, values: Partial<Record<keyof BusinessDefaults, unknown>>) {
  const merged: Record<string, unknown> = { ...latest };
  for (const key of cardFields(card)) if (key in values) merged[key] = values[key];
  return merged;
}

// Whether the card's own saved fields differ between two versions: only then
// does its unsaved draft give way to what was saved.
export const cardChanged = (card: DefaultsCard, before: BusinessDefaults, after: BusinessDefaults) =>
  cardFields(card).some((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]));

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
  | "balanceWarningDays"
  | "pullListBufferPercent";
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
  "pullListBufferPercent",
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
