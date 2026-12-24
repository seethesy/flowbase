import { describe, expect, it } from "vitest";
import type { JourneyStep } from "../../shared/lead-journey";
import {
  addOutcomes, bookedRate, budgetRangeOf, journeyRate, journeyStages, leadTimeBandOf, leadTimes, lostGroupings, lostGroups, lostTotals, lostUnknown, median, quickAndRest,
  replyGroupOf, replyTimes, UNKNOWN_GROUP, type BookingTime, type JourneyFact, type LostFact, type Outcome, type ReplyGroup,
} from "../../shared/sales-reports";

const HOUR = 3_600_000;
let n = 0;
// A lead that moved from step to step, a move to each: `at` is the hours after it
// arrived. A move given for several steps passed the ones before the last.
type Move = { to: JourneyStep[]; at: number; moved?: boolean };
const lead = (moves: Move[], more: Partial<JourneyFact> = {}): JourneyFact => ({
  lost: false, passed: "inquiry", arrivedAt: 0, replyHours: moves.length ? 3 : null,
  steps: Object.fromEntries(moves.flatMap(({ to, at, moved = true }) => {
    n += 1;
    return to.map((step) => [step, { at: at * HOUR, move: `move-${n}`, moved }]);
  })),
  ...more,
});
const many = (count: number, make: () => JourneyFact) => Array.from({ length: count }, make);
const stage = (leads: JourneyFact[], step: JourneyStep) => journeyStages(leads).find((each) => each.step === step)!;

const answered = { to: ["first_response"], at: 5 } satisfies Move;
const sent = { to: ["proposal_sent"], at: 29 } satisfies Move;
const closing = { to: ["closing"], at: 77 } satisfies Move;
const closed = { to: ["closed"], at: 101 } satisfies Move;

describe("the median", () => {
  it("is the middle value, or the mean of the middle two, and nothing for none", () => {
    expect(median([9, 1, 4])).toBe(4);
    expect(median([1, 4, 5, 90])).toBe(4.5);
    expect(median([])).toBeNull();
  });
});

describe("from inquiry to booked", () => {
  it("counts who reached each stage, and gives the two rates", () => {
    const leads = [
      ...many(6, () => lead([answered, sent, closing, closed])),
      ...many(4, () => lead([answered, sent, closing])),
      lead([answered, sent]), lead([answered, sent], { lost: true }),
      ...many(5, () => lead([answered])),
      ...many(2, () => lead([], { lost: true })), lead([]),
    ];
    const stages = journeyStages(leads);
    expect(stages.map(({ step, leads: count, open, lost }) => [step, count, open, lost])).toEqual([
      ["inquiry", 20, 1, 2],
      ["first_response", 17, 5, 0],
      ["proposal_sent", 12, 1, 1],
      // Still in Closing is open, not lost.
      ["closing", 10, 4, 0],
      ["closed", 6, null, null],
    ]);
    expect(journeyRate(stages, "inquiry", "closed")).toBe(30);
    expect(journeyRate(stages, "proposal_sent", "closed")).toBe(50);
    // Those who went on, are open and were lost add up to the leads at each stage.
    stages.slice(0, -1).forEach((each, index) => expect(stages[index + 1].leads + each.open! + each.lost!).toBe(each.leads));
  });

  it("gives the median time between stages: working hours to the first response, the clock's after it", () => {
    const leads = [lead([answered, sent, closing, closed], { replyHours: 2 }), lead([answered, { ...sent, at: 35 }], { replyHours: 6 })];
    expect(journeyStages(leads).map(({ medianHours }) => medianHours)).toEqual([null, 4, 27, 48, 24]);
  });

  it("counts a skipped stage as passed and gives it no time, on either side", () => {
    const straight = lead([{ to: ["first_response", "proposal_sent"], at: 40 }, closing]);
    expect(stage([straight], "first_response")).toMatchObject({ leads: 1, medianHours: null });
    expect(stage([straight], "proposal_sent")).toMatchObject({ leads: 1, medianHours: null });
    // The stages it did move between are timed.
    expect(stage([straight], "closing")).toMatchObject({ leads: 1, medianHours: 37 });
    // The other lead's time stands alone.
    expect(stage([straight, lead([answered, sent])], "first_response").medianHours).toBe(3);
  });

  it("invents no time for a stage a record never moved to", () => {
    const imported = lead([{ to: ["proposal_sent", "closing"], at: 0, moved: false }, closed]);
    expect(journeyStages([imported]).map(({ leads: count, medianHours }) => [count, medianHours]))
      .toEqual([[1, null], [1, null], [1, null], [1, null], [1, null]]);
    // A status past a stage passes it, even with no history of the move.
    expect(journeyStages([lead([], { passed: "proposal_sent" })]).map(({ leads: count, open }) => [count, open]))
      .toEqual([[1, 0], [1, 0], [1, 1], [0, 0], [0, null]]);
  });

  it("counts a lead that closed and was lost later at Closed, and as lost nowhere before it", () => {
    const stages = journeyStages([lead([answered, sent, closing, closed], { lost: true })]);
    expect(stages.map(({ leads: count, lost }) => [count, lost])).toEqual([[1, 0], [1, 0], [1, 0], [1, 0], [1, null]]);
  });

  it("has no rate of nothing", () => {
    expect(journeyRate(journeyStages([lead([])]), "proposal_sent", "closed")).toBeNull();
  });
});

describe("booked rate by first reply time", () => {
  const leads = (replyHours: number | null, outcomes: Partial<Record<Outcome, number>>) =>
    Object.entries(outcomes).flatMap(([outcome, count]) => Array.from({ length: count }, () => ({ replyHours, outcome: outcome as Outcome })));
  const groupOf = (all: ReturnType<typeof leads>, group: ReplyGroup) => replyTimes(all).find((each) => each.group === group)!;

  it.each([
    [0, "under_1_hour"], [0.9, "under_1_hour"], [1, "1_to_4_hours"],
    // Friday 4 PM to Monday 10 AM.
    [2, "1_to_4_hours"],
    [4, "4_to_8_hours"], [7.9, "4_to_8_hours"], [8, "1_to_2_days"], [16, "1_to_2_days"], [16.1, "over_2_days"], [null, "not_answered"],
  ] as const)("puts %s working hours in %s", (hours, group) => {
    expect(replyGroupOf(hours)).toBe(group);
  });

  it("rates the decided leads, and counts the open ones beside them", () => {
    const group = groupOf(leads(0.5, { booked: 6, lost: 4, open: 2 }), "under_1_hour");
    expect(group).toEqual({ group: "under_1_hour", booked: 6, lost: 4, open: 2 });
    expect(bookedRate(group)).toBe(60);
  });

  it("keeps a lead never answered in its own group only", () => {
    const groups = replyTimes(leads(null, { lost: 1, open: 1 }));
    expect(groups).toHaveLength(6);
    expect(groups.filter(({ booked, lost, open }) => booked + lost + open > 0)).toEqual([{ group: "not_answered", booked: 0, lost: 1, open: 1 }]);
  });

  it("has no rate for fewer than five decided leads, however many are open", () => {
    expect(bookedRate(groupOf(leads(2, { booked: 2, lost: 1, open: 9 }), "1_to_4_hours"))).toBeNull();
    expect(bookedRate(groupOf(leads(2, { booked: 5 }), "1_to_4_hours"))).toBe(100);
  });

  it("compares the leads answered within an hour with all the others", () => {
    const groups = replyTimes([...leads(0.5, { booked: 4, lost: 1 }), ...leads(3, { booked: 2, lost: 1 }), ...leads(null, { lost: 2 })]);
    expect(quickAndRest(groups)).toEqual({ quick: 80, rest: 40 });
    expect(addOutcomes(groups)).toEqual({ booked: 6, lost: 4, open: 0 });
    expect(quickAndRest(replyTimes(leads(0.5, { booked: 9 })))).toEqual({ quick: 100, rest: null });
  });
});

describe("lost business", () => {
  const loss = (values: Partial<LostFact> = {}): LostFact =>
    ({ reason: "", competitor: "", budgetCents: null, eventType: "Wedding", quotedCents: null, ...values });

  it.each([
    [0, "under_2500"], [2_499_99, "under_2500"], [2_500_00, "2500_to_4999"], [4_999_99, "2500_to_4999"],
    [5_000_00, "5000_to_9999"], [9_999_99, "5000_to_9999"], [10_000_00, "10000_and_over"],
  ] as const)("puts a budget of %s cents in %s", (cents, range) => {
    expect(budgetRangeOf(cents)).toBe(range);
  });

  it("counts a lead with no quote, and adds its budget to no quoted value", () => {
    const lost = [loss({ budgetCents: 5_000_00 })];
    expect(lostTotals(lost)).toEqual({ leads: 1, quotedCents: 0, unquoted: 1, budgetCents: 5_000_00 });
    // Every range has its place, and only the lead's has it.
    expect(lostGroups(lost, "budget").map(({ key, leads, quotedCents }) => [key, leads, quotedCents])).toEqual([
      ["under_2500", 0, 0], ["2500_to_4999", 0, 0], ["5000_to_9999", 1, 0], ["10000_and_over", 0, 0],
    ]);
  });

  it("keeps what nobody entered in Unknown, last whatever it adds up to", () => {
    const lost = [
      loss({ quotedCents: 90_000_00 }), loss({ quotedCents: 1_000_00 }),
      loss({ competitor: "Example Catering", reason: "Price", budgetCents: 100, quotedCents: 4_500_00 }),
    ];
    for (const by of ["reason", "competitor", "budget"] as const)
      expect(lostGroups(lost, by).at(-1), by).toMatchObject({ key: UNKNOWN_GROUP, leads: 2, quotedCents: 91_000_00 });
    expect(lostUnknown(lost)).toEqual({ reason: 2, competitor: 2, budget: 2 });
    expect(lostGroups([loss({ eventType: " " })], "event_type")).toEqual([expect.objectContaining({ key: UNKNOWN_GROUP, leads: 1 })]);
  });

  it("puts names that differ only in capitals together, the group that lost the most first", () => {
    const lost = [
      loss({ competitor: "Example Catering", quotedCents: 1_000_00 }), loss({ competitor: "example catering ", quotedCents: 2_000_00 }),
      loss({ competitor: "Sample Kitchen", quotedCents: 5_000_00 }), loss({ competitor: "Another Table" }),
    ];
    expect(lostGroups(lost, "competitor").map(({ label, leads, quotedCents, unquoted }) => [label, leads, quotedCents, unquoted]))
      .toEqual([["Sample Kitchen", 1, 5_000_00, 0], ["Example Catering", 2, 3_000_00, 0], ["Another Table", 1, 0, 1]]);
  });

  it("adds up to the same totals however it is grouped", () => {
    const lost = [loss({ quotedCents: 4_500_00, reason: "Price", budgetCents: 0 }), loss({ eventType: "Corporate", budgetCents: 12_000_00 }), loss()];
    for (const by of lostGroupings) {
      const groups = lostGroups(lost, by);
      const sum = (key: "leads" | "quotedCents" | "unquoted") => groups.reduce((all, group) => all + group[key], 0);
      expect([sum("leads"), sum("quotedCents"), sum("unquoted")], by).toEqual([3, 4_500_00, 2]);
    }
    expect(lostTotals([])).toEqual({ leads: 0, quotedCents: 0, unquoted: 0, budgetCents: null });
  });
});

describe("lead time from booking to event", () => {
  const booking = (bookedOn: string | null, eventOn: string | null, eventType = "Wedding"): BookingTime => ({ bookedOn, eventOn, eventType });

  it("counts whole calendar days, a booking on the day itself included, and takes the middle one", () => {
    const { all, leftOut } = leadTimes([booking("2026-04-10", "2026-04-10"), booking("2026-04-10", "2026-04-20"), booking("2026-04-10", "2026-06-29")], "event_type");
    expect(all).toMatchObject({ bookings: 3, medianDays: 10, bands: { "0_to_30": 2, "61_to_90": 1, over_365: 0 } });
    expect(leftOut).toEqual([]);
    // A day is a day where the clocks change.
    expect(leadTimes([1, 2, 3].map(() => booking("2026-03-07", "2026-03-09")), "event_type").all.medianDays).toBe(2);
  });

  it.each([
    [0, "0_to_30"], [30, "0_to_30"], [31, "31_to_60"], [60, "31_to_60"], [61, "61_to_90"], [90, "61_to_90"],
    [91, "91_to_180"], [180, "91_to_180"], [181, "181_to_365"], [365, "181_to_365"], [366, "over_365"],
  ] as const)("puts %s days in %s", (days, band) => {
    expect(leadTimeBandOf(days)).toBe(band);
  });

  it("leaves a booking with no event date, or made after its event, out of every number, and says why", () => {
    const known = [booking("2026-04-10", "2026-04-20"), booking("2026-04-10", "2026-04-20"), booking("2026-04-10", "2026-04-20")];
    const report = leadTimes([...known, booking("2026-04-10", null), booking("2026-04-10", "2026-04-09"), booking("2026-04-10", "2026-01-01"), booking(null, "2026-05-01")], "event_type");
    expect(report.all).toEqual(leadTimes(known, "event_type").all);
    expect(report.groups).toEqual(leadTimes(known, "event_type").groups);
    expect(report.leftOut).toEqual([{ reason: "no_booking_date", count: 1 }, { reason: "no_event_date", count: 1 }, { reason: "after_event", count: 2 }]);
  });

  it("puts a December and a January event of one winter together, and the seasons in time order", () => {
    const { groups } = leadTimes([
      booking("2026-04-10", "2027-01-16"), booking("2026-04-10", "2026-12-05"), booking("2026-04-10", "2027-02-28"),
      booking("2026-04-10", "2026-01-03"), booking("2026-04-10", "2026-06-06"), booking("2026-04-10", "2027-12-04"),
    ], "season");
    expect(groups.map(({ label, bookings }) => [label, bookings])).toEqual([["Summer 2026", 1], ["Winter 2027", 3], ["Winter 2028", 1]]);
  });

  it("counts a group of two and gives it no median", () => {
    const corporate = ["2026-04-20", "2026-05-20"].map((day) => booking("2026-04-10", day, "Corporate"));
    const weddings = ["2026-04-20", "2026-05-20", "2026-06-20", "2027-06-20"].map((day, index) => booking("2026-04-10", day, index ? "wedding" : "Wedding "));
    const { all, groups } = leadTimes([...corporate, ...weddings, booking("2026-04-10", "2026-05-01", "")], "event_type");
    expect(groups.map(({ label, bookings, medianDays }) => [label, bookings, medianDays])).toEqual([["Wedding", 4, 55.5], ["Corporate", 2, null], ["", 1, null]]);
    expect(all).toMatchObject({ bookings: 7 });
    expect(leadTimes(corporate, "event_type").all).toMatchObject({ bookings: 2, medianDays: null });
  });
});
