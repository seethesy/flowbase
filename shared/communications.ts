import { z } from "zod";
import { localTime } from "./core-records";
import { id, localDate, text, timestamp } from "./schema-primitives";
import { addLocalDays, businessToday, isBusinessTime, utcToBusinessTime } from "./time";

// Client communication log: every call, email, text, meeting and note
// with a lead, client or event. A next follow-up creates a task for the
// record's salesperson through the task engine.
export const communicationKinds = ["call", "email", "text", "meeting", "note"] as const;
export const communicationKindSchema = z.enum(communicationKinds);
export type CommunicationKind = z.infer<typeof communicationKindSchema>;
export const communicationKindLabels: Record<CommunicationKind, string> = {
  call: "Call",
  email: "Email",
  text: "Text",
  meeting: "Meeting",
  note: "Note",
};

export const communicationRecordKinds = ["lead", "client", "event"] as const;
export type CommunicationRecordKind = (typeof communicationRecordKinds)[number];

// When a follow-up sent with a date but no time is due (New York time).
export const followUpDueTime = "17:00";

// The minutes between the times a follow-up suggests, and what its starting
// time is rounded to.
export const followUpInterval = 15;

// Where the log's Next Follow-Up starts: tomorrow, at the current New York time
// rounded to the nearest 15 minutes. It stays on tomorrow's date late at night,
// and moves an hour on from a time the clocks skip that day.
export function followUpStart(now: Date): { date: string; time: string } {
  const date = addLocalDays(businessToday(now), 1);
  const [hours, minutes] = utcToBusinessTime(now).time.split(":").map(Number);
  const rounded = Math.min(
    Math.round((hours * 60 + minutes) / followUpInterval) * followUpInterval,
    24 * 60 - followUpInterval,
  );
  const clock = (total: number) =>
    `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  const time = clock(rounded);
  return { date, time: isBusinessTime(date, time) ? time : clock(rounded + 60) };
}

// What a log entry attaches to: exactly one of the three.
export const communicationTargetSchema = z
  .object({
    leadId: id.optional(),
    clientId: id.optional(),
    eventId: id.optional(),
  })
  .refine(
    (target) =>
      [target.leadId, target.clientId, target.eventId].filter(Boolean).length === 1,
    "Choose one lead, client or event.",
  );

export const communicationInputSchema = z
  .object({
    leadId: id.optional(),
    clientId: id.optional(),
    eventId: id.optional(),
    kind: communicationKindSchema,
    // Defaults to now.
    occurredAt: timestamp.optional(),
    summary: text(5000).min(1, "Enter a summary."),
    // A New York date and time; the date creates the follow-up task.
    followUpDate: localDate.nullable().default(null),
    followUpTime: localTime.default(followUpDueTime),
  })
  .refine(
    (input) =>
      [input.leadId, input.clientId, input.eventId].filter(Boolean).length === 1,
    "Choose one lead, client or event.",
  )
  .refine((input) => !input.followUpDate || isBusinessTime(input.followUpDate, input.followUpTime), {
    message: "The clocks skip that time on that day. Choose another time.",
    path: ["followUpTime"],
  });
export type CommunicationInput = z.input<typeof communicationInputSchema>;

// An entry's follow-up as its task stands now: still to do with when it is due
// (dueHasTime false for a due date alone) and who has it, or done with when and
// by whom. taskId is null once a finished task is deleted.
export const communicationFollowUpSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("due"),
    taskId: id.nullable(),
    dueAt: timestamp.nullable(),
    dueHasTime: z.boolean(),
    people: z.array(z.string()),
  }),
  z.object({
    state: z.literal("done"),
    taskId: id.nullable(),
    doneAt: timestamp.nullable(),
    doneBy: z.string(),
  }),
]);
export type CommunicationFollowUp = z.infer<typeof communicationFollowUpSchema>;

// Whether a follow-up's time has passed with its task still open.
export const followUpOverdue = (followUp: CommunicationFollowUp, now: Date): boolean =>
  followUp.state === "due" && followUp.dueAt !== null && new Date(followUp.dueAt) < now;

export const communicationSchema = z.object({
  id,
  leadId: id.nullable(),
  clientId: id.nullable(),
  eventId: id.nullable(),
  // On an event's log: the entry was logged on the lead the event was made
  // from.
  fromLead: z.boolean().default(false),
  kind: communicationKindSchema,
  occurredAt: timestamp,
  summary: z.string(),
  // Who logged it.
  loggedById: id.nullable(),
  loggedByName: z.string(),
  followUpDate: localDate.nullable(),
  followUpTaskId: id.nullable(),
  // Whether the follow-up task is still open.
  followUpOpen: z.boolean(),
  // Null for an entry with no follow-up, or whose open task was deleted.
  followUp: communicationFollowUpSchema.nullable().default(null),
  createdAt: timestamp,
});
export type Communication = z.infer<typeof communicationSchema>;
