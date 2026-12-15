import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../shared/time";

// One business day (New York) for a whole test. Read "today" once and
// build every seeded date and the page's fixed clock from it: a test that calls
// `utcToBusinessTime(new Date())` twice can straddle midnight and seed one day
// while pinning the page to the next. Node's and the browser's own time zones
// don't matter, because every value is a New York wall time turned into an instant.
export function businessDay(now = new Date()) {
  const today = utcToBusinessTime(now).date;
  return {
    today,
    // The calendar date `days` from today ("2026-12-07").
    date: (days: number) => addLocalDays(today, days),
    // The instant of a New York wall time, today or `days` from today.
    at: (time: string, days = 0) => businessTimeToUtc(addLocalDays(today, days), time),
  };
}
