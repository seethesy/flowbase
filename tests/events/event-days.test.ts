import { expect, it } from "vitest";
import { utcToBusinessTime } from "../../shared/time";
import { movedByDays } from "../../worker/records/events/event-days";
import { instants } from "../../worker/records/events/events";

// A staffing day or timeline entry moved with its event, in New York clock time.
const at = (instant: Date) => Object.values(utcToBusinessTime(instant)).join(" ");
const moved = (date: string, startTime: string, endTime: string, days: number) => {
  const { startsAt, endsAt } = instants({ date, startTime, endTime });
  const row = movedByDays({ startsAt, endsAt: endsAt! }, days);
  return [at(row.startsAt), at(row.endsAt), (row.endsAt.getTime() - row.startsAt.getTime()) / 3_600_000];
};

it("keeps the clock times, later or earlier, over a month's or a year's end", () => {
  expect(moved("2026-12-30", "08:00", "12:30", 3)).toEqual(["2027-01-02 08:00", "2027-01-02 12:30", 4.5]);
  expect(moved("2027-01-02", "08:00", "12:30", -3)).toEqual(["2026-12-30 08:00", "2026-12-30 12:30", 4.5]);
});

it("keeps the clock times across a daylight saving change, both ways", () => {
  expect(moved("2027-03-12", "16:00", "23:00", 3)).toEqual(["2027-03-15 16:00", "2027-03-15 23:00", 7]);
  expect(moved("2027-11-08", "16:00", "23:00", -3)).toEqual(["2027-11-05 16:00", "2027-11-05 23:00", 7]);
});

it("an entry from 10 PM to 1 AM still ends the next day, also on the night the clocks change", () => {
  expect(moved("2027-03-10", "22:00", "01:00", 5)).toEqual(["2027-03-15 22:00", "2027-03-16 01:00", 3]);
  // 10 PM to 4 AM is an hour shorter when the clocks go forward in between, and an hour longer when they go back.
  expect(moved("2027-03-10", "22:00", "04:00", 3)).toEqual(["2027-03-13 22:00", "2027-03-14 04:00", 5]);
  expect(moved("2027-11-03", "22:00", "04:00", 3)).toEqual(["2027-11-06 22:00", "2027-11-07 04:00", 7]);
});

it("a time the clocks skip that night is an hour on, and the end stays after the start", () => {
  expect(moved("2027-03-12", "22:00", "02:30", 1)).toEqual(["2027-03-13 22:00", "2027-03-14 03:30", 4.5]);
  expect(moved("2027-03-13", "02:30", "03:00", 1)).toEqual(["2027-03-14 03:30", "2027-03-14 04:00", 0.5]);
});
