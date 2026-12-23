import { z } from "zod";
import { addLocalDays, businessTimeToUtc, businessToday, formatBusinessInstant, formatBusinessWeekdayDate } from "./time";

// A person's finished tasks, on their staff page's Completed Tasks card: how
// many this week (from Monday), this month and ever, by New York days, and the
// newest few.

export const completedPeriods = ["week", "month", "all"] as const;
export type CompletedPeriod = (typeof completedPeriods)[number];
export const COMPLETED_SHOWN = 5;

export const completedTasksSchema = z.object({
  counts: z.object({ week: z.number().int(), month: z.number().int(), all: z.number().int() }),
  // When this week and this month began.
  since: z.object({ week: z.string(), month: z.string() }),
  // The newest first. A shorter period's newest are the start of the same list.
  recent: z.array(z.object({
    id: z.string(),
    title: z.string(),
    completedAt: z.string().nullable(),
    // The record it belongs to, when it has one the viewer can open.
    record: z.object({ kind: z.enum(["event", "lead", "client"]), id: z.string(), title: z.string() }).nullable(),
  })),
});
export type CompletedTasks = z.infer<typeof completedTasksSchema>;

export function periodStarts(now = new Date()): { week: Date; month: Date } {
  const today = businessToday(now);
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return {
    week: businessTimeToUtc(addLocalDays(today, -((weekday + 6) % 7)), "00:00"),
    month: businessTimeToUtc(`${today.slice(0, 7)}-01`, "00:00"),
  };
}

export const recentIn = (tasks: CompletedTasks, period: CompletedPeriod) =>
  period === "all" ? tasks.recent
    : tasks.recent.filter((task) => task.completedAt !== null && Date.parse(task.completedAt) >= Date.parse(tasks.since[period]));

// "Today, 9:40 AM", else the day: "Mon, Dec 21", with the year once it isn't this one.
export function completedOn(value: string, now = new Date()): string {
  const today = businessToday(now);
  const day = businessToday(new Date(value));
  if (day === today) return `Today, ${formatBusinessInstant(value)}`;
  const date = formatBusinessWeekdayDate(day);
  return day.slice(0, 4) === today.slice(0, 4) ? date.replace(/, \d{4}$/, "") : date;
}
