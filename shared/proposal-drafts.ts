import { formatLongDate } from "./time";
// Generated proposal drafts (generator): Flowbase
// fills the Admin's proposal template's [placeholders] from the record's details
// (a lead is the same record, so its contact fills in until a client
// and point of contact are attached). A draft is "Unfinished" while any
// listed detail is missing or any [placeholder] is left in the document.

// The details a draft fills, by key.
export const draftValueKeys = [
  "eventTitle",
  "clientName",
  "phone",
  "email",
  "location",
  "guestCount",
  "date",
  "duration",
  "startTime",
  "endTime",
  "time",
  // Also the event type, the budget and the salesperson, where the
  // template has a place for them. Not required for a finished draft.
  "eventType",
  "budget",
  "salesperson",
] as const;
export type DraftValueKey = (typeof draftValueKeys)[number];
export type DraftValues = Partial<Record<DraftValueKey, string>>;

// The details a draft needs before it is ready to send.
export const draftRequiredKeys = [
  "clientName",
  "phone",
  "email",
  "location",
  "date",
  "duration",
  "guestCount",
] as const satisfies readonly DraftValueKey[];
export const draftRequiredLabels: Record<(typeof draftRequiredKeys)[number], string> = {
  clientName: "client name",
  phone: "phone",
  email: "email",
  location: "location",
  date: "date",
  duration: "duration",
  guestCount: "guest count",
};

// "# of Guests", "Client Name:" → "number of guests", "client name".
export const placeholderLabel = (label: string) =>
  label.toLowerCase().replace(/#/g, " number ").replace(/[^a-z0-9]+/g, " ").trim();

// The wordings a template may use for each detail, normalized as above.
const aliases: Record<DraftValueKey, readonly string[]> = {
  eventTitle: ["event title", "event name", "event", "title"],
  clientName: ["client name", "client", "name", "customer name", "customer", "contact name", "contact"],
  phone: ["phone", "phone number", "client phone", "contact phone", "cell", "mobile", "telephone"],
  email: ["email", "e mail", "email address", "client email", "contact email"],
  location: ["location", "venue", "address", "event location", "venue address", "event address"],
  guestCount: ["number of guests", "number guests", "guests", "guest count", "number of guest", "headcount", "head count", "guest"],
  date: ["date", "event date"],
  duration: ["duration", "event duration", "length", "hours"],
  startTime: ["start time", "start", "begin time"],
  endTime: ["end time", "end", "finish time"],
  time: ["time", "times", "event time", "schedule", "schedule times", "event times"],
  eventType: ["event type", "type of event", "occasion"],
  budget: ["budget", "client budget", "event budget"],
  salesperson: ["salesperson", "sales person", "sales rep", "sales representative", "account manager", "event planner", "planner"],
};
const keyOf = new Map<string, DraftValueKey>(
  draftValueKeys.flatMap((key) => aliases[key].map((alias) => [alias, key] as const)),
);
export const placeholderKey = (label: string): DraftValueKey | undefined => keyOf.get(placeholderLabel(label));

const PLACEHOLDER = /\[([^[\]]{1,80})\]/g;

// Fills the known [placeholders] in a text that has values; the rest stay as
// they are and are reported (their labels, as written).
export function fillPlaceholders(text: string, values: DraftValues) {
  const unfilled: string[] = [];
  const filled = text.replace(PLACEHOLDER, (whole, label: string) => {
    const key = placeholderKey(label);
    const value = key ? values[key]?.trim() : "";
    if (value) return value;
    unfilled.push(label.trim());
    return whole;
  });
  return { text: filled, unfilled };
}

export const draftMissing = (values: DraftValues) => draftRequiredKeys.filter((key) => !values[key]?.trim());

// The grey "Unfinished" tag.
export const draftUnfinished = (draft: { values: DraftValues; unfilled: readonly string[] }) =>
  draftMissing(draft.values).length > 0 || draft.unfilled.length > 0;

export const sameDraftValues = (a: DraftValues, b: DraftValues) =>
  draftValueKeys.every((key) => (a[key] ?? "") === (b[key] ?? ""));

// "18:30" → "6:30 PM".
export const twelveHour = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
// Minutes → "4 hours", "4.5 hours", "1 hour".
export const durationText = (minutes: number) => {
  const hours = Math.round((minutes / 60) * 100) / 100;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
};
// "2026-11-14" → "November 14, 2026".
export const longDate = (date: string) => formatLongDate(date);
