import { addLocalDays } from "../../../shared/time";

// The This week and Next week cards above the events table (buttons
// that narrowed the table before). This week is today through today
// + 7 days, Next week today + 8 through today + 14, as New York dates.
export type WeekRange = "this-week" | "next-week";
export const weekRanges: readonly WeekRange[] = ["this-week", "next-week"];

export function weekRange(which: WeekRange, today: string) {
  return which === "this-week"
    ? { from: today, to: addLocalDays(today, 7) }
    : { from: addLocalDays(today, 8), to: addLocalDays(today, 14) };
}
