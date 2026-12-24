import { describe, expect, it } from "vitest";
import type { JourneyStep } from "../../shared/lead-journey";
import { journeyRate, journeyStages, median, type JourneyFact } from "../../shared/sales-reports";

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
