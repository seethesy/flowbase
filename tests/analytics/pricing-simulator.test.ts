import { describe, expect, it } from "vitest";
import { actorFor, type Role } from "../../shared/access";
import { baselineQuerySchema, inputProblem, isPerGuestCost, maySimulatePricing, simulate, simulatorResults, type SimulatorInputs } from "../../shared/pricing-simulator";
import { defaultMatrix, setPolicyMatrix } from "../../shared/role-permissions";
import { sliderEnd } from "../../src/features/analytics/simulator-inputs";

// $50 a guest, 100 guests, $20 a guest to serve, $500 fixed.
const quote: SimulatorInputs = { price: 5_000, guests: 100, variable: 2_000, fixed: 50_000 };
const unknown = (inputs: SimulatorInputs) =>
  Object.fromEntries(simulatorResults.flatMap((result) => {
    const outcome = simulate(inputs)[result];
    return outcome.value === null ? [[result, outcome.needs]] : [];
  }));

describe("what the simulator works out", () => {
  it("takes the variable cost of every guest and the fixed cost from the revenue", () => {
    expect(simulate(quote)).toEqual({
      revenue: { value: 500_000 }, variableCost: { value: 200_000 }, fixedCost: { value: 50_000 },
      profit: { value: 250_000 }, margin: { value: 50 }, profitPerGuest: { value: 2_500 },
    });
  });

  it("moves with the guest count, then with the cost of each guest", () => {
    expect(simulate({ ...quote, guests: 120 }).profit).toEqual({ value: 310_000 });
    expect(simulate({ ...quote, guests: 120, variable: 2_200 }).profit).toEqual({ value: 286_000 });
  });

  it("gives a loss as a loss", () => {
    expect(simulate({ ...quote, price: 1_500 })).toMatchObject({ profit: { value: -100_000 }, profitPerGuest: { value: -1_000 } });
  });

  it("comes back to the quote from a price per guest that isn't whole cents", () => {
    const { revenue } = simulate({ ...quote, price: 1_000_000 / 30, guests: 30 });
    expect(revenue.value).toBeCloseTo(1_000_000, 6);
  });

  it("names what needs a guest count when there is none, and keeps the fixed cost", () => {
    for (const guests of [0, -5, null, 10.5]) {
      expect(unknown({ ...quote, guests }), String(guests)).toEqual({
        revenue: "guests", variableCost: "guests", profit: "guests", margin: "guests", profitPerGuest: "guests",
      });
      expect(simulate({ ...quote, guests }).fixedCost).toEqual({ value: 50_000 });
    }
  });

  it("keeps the revenue and the fixed cost when the variable cost is empty", () => {
    const inputs = { ...quote, variable: null };
    expect(unknown(inputs)).toEqual({ variableCost: "variable", profit: "variable", margin: "variable", profitPerGuest: "variable" });
    expect(simulate(inputs)).toMatchObject({ revenue: { value: 500_000 }, fixedCost: { value: 50_000 } });
  });

  it("has no margin without revenue, but still a profit", () => {
    expect(simulate({ ...quote, price: 0 })).toMatchObject({ profit: { value: -250_000 }, margin: { value: null, needs: "revenue" } });
  });
});

describe("what can be typed", () => {
  it("takes a cost of nothing, but no negative amount, part of a guest or number too big to mean anything", () => {
    expect(inputProblem("fixed", 0)).toBeNull();
    expect(inputProblem("price", -1)).toBe("negative");
    expect(inputProblem("variable", null)).toBe("empty");
    expect(inputProblem("guests", 0)).toBe("not_above_zero");
    expect(inputProblem("guests", 2.5)).toBe("not_whole");
    expect(inputProblem("price", 1e300)).toBe("too_large");
  });

  it("runs each slider to about twice the original, and further once a bigger number is typed", () => {
    expect(sliderEnd("price", 5_000, undefined)).toBe(10_000);
    expect(sliderEnd("guests", 45, undefined)).toBe(90);
    expect(sliderEnd("guests", 45, 212)).toBe(220);
    expect(sliderEnd("guests", 45, 60)).toBe(90);
    // Nothing usable to go by.
    expect(sliderEnd("guests", null, 0)).toBe(200);
    expect(sliderEnd("fixed", 0, 1e300)).toBe(100_000);
  });
});

describe("what it starts from", () => {
  it("counts Food and Drinks as costs of each guest, and every other category as fixed", () => {
    expect(["Food", "drinks ", "Staff", "Rentals", ""].map(isPerGuestCost)).toEqual([true, true, false, false, false]);
  });

  it("is one event or one proposal", () => {
    const id = "c1160000-0000-4000-8000-000000000001";
    expect(baselineQuerySchema.safeParse({ event: id }).success).toBe(true);
    for (const query of [{}, { event: "x" }, { event: id, proposal: id }, { lead: id }]) expect(baselineQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe("who may use it", () => {
  const may = (role: Role) => maySimulatePricing(actorFor("c1160000-0000-4000-8000-000000000001", role));
  it("is Admins and Sales Managers", () => {
    expect((["admin", "sales_manager", "salesperson", "kitchen_lead", "technical", "marketing"] as const).filter(may)).toEqual(["admin", "sales_manager"]);
  });

  it("isn't a Sales Manager who may not see costs", () => {
    setPolicyMatrix({ ...defaultMatrix, sales_manager: { ...defaultMatrix.sales_manager, costs: "none" } });
    try {
      expect(may("sales_manager")).toBe(false);
    } finally {
      setPolicyMatrix(null);
    }
  });
});
