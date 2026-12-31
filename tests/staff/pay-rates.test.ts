import { describe, expect, it } from "vitest";
import { defaultRateColor, positionNamed, rateColors, resolveRate, salaryFor, type CompanyRate, type OwnRate } from "../../shared/pay-rates";

const server = "00000000-0000-4000-8000-000000000001";
const bartender = "00000000-0000-4000-8000-000000000002";
const dana = { userId: "10000000-0000-4000-8000-000000000001", name: "Dana Reyes" };
const own = (rate: Partial<OwnRate>): OwnRate => ({
  id: "20000000-0000-4000-8000-000000000001", userId: dana.userId, staffName: "", positionId: null, unplaced: false,
  payType: "hourly", rateCents: 2200, from: "2026-01-01", to: null, ...rate,
});
const company = (rate: Partial<CompanyRate>): CompanyRate => ({ positionId: server, rateCents: 2000, from: "2026-01-01", to: null, ...rate });
const cents = (rates: { own?: OwnRate[]; company?: CompanyRate[] }, position: string | null, date = "2026-06-10", person: { userId: string | null; name: string } = dana) =>
  resolveRate({ own: rates.own ?? [], company: rates.company ?? [] }, person, position, date)?.rateCents ?? null;

describe("the rate for an hour worked", () => {
  it("is the company's until the person has one of their own for the position", () => {
    expect(cents({ company: [company({})] }, server)).toBe(2000);
    expect(cents({ company: [company({})], own: [own({ positionId: server })] }, server)).toBe(2200);
  });

  it("is the person's rate for All Positions before the company's, and after their own for the position", () => {
    const rates = { company: [company({}), company({ positionId: bartender, rateCents: 2700 })], own: [own({ rateCents: 2400 }), own({ positionId: server, rateCents: 2200 })] };
    expect(cents(rates, bartender)).toBe(2400);
    expect(cents(rates, server)).toBe(2200);
    expect(resolveRate(rates, dana, bartender, "2026-06-10")?.scope).toBe("own_all");
  });

  it("changes on the day the new rate is set, not before", () => {
    const rates = { company: [company({ to: "2026-06-10" }), company({ rateCents: 2500, from: "2026-06-10" })] };
    expect(cents(rates, server, "2026-06-09")).toBe(2000);
    expect(cents(rates, server, "2026-06-10")).toBe(2500);
  });

  it("goes back to the company's once the person's own rate is removed", () => {
    const rates = { company: [company({})], own: [own({ positionId: server, to: "2026-06-10" })] };
    expect(cents(rates, server, "2026-06-09")).toBe(2200);
    expect(cents(rates, server, "2026-06-10")).toBe(2000);
  });

  it("is the first rate set later for a day before any rate", () => {
    const rates = { company: [company({ from: "2026-06-12", to: "2026-06-20" }), company({ rateCents: 2500, from: "2026-06-20" })] };
    expect(cents(rates, server, "2026-06-10")).toBe(2000);
  });

  it("is none without a rate for the position", () => {
    expect(cents({ company: [company({})] }, bartender)).toBeNull();
    expect(cents({ company: [company({})] }, null)).toBeNull();
  });

  it("ignores someone else's rate, one without an amount and one whose position nobody has picked", () => {
    const rates = { company: [company({})], own: [
      own({ userId: "10000000-0000-4000-8000-000000000009" }), own({ rateCents: null }), own({ unplaced: true }),
    ] };
    expect(cents(rates, server)).toBe(2000);
  });

  it("finds a rate kept by name, whatever its case", () => {
    const rates = { own: [own({ userId: null, staffName: "Dana Reyes" })] };
    expect(cents(rates, server, "2026-06-10", { userId: null, name: "dana reyes " })).toBe(2200);
    expect(cents(rates, server)).toBe(2200);
    expect(cents(rates, server, "2026-06-10", { userId: null, name: "Sam Ito" })).toBeNull();
  });
});

describe("a salary", () => {
  const salary = own({ payType: "salary", rateCents: 5_200_000, from: "2026-06-10" });
  it("counts in the periods that end once it was set, and earlier only for someone who logged hours", () => {
    expect(salaryFor([salary], dana, "2026-06-14", false)).toBe(5_200_000);
    expect(salaryFor([salary], dana, "2026-06-09", false)).toBeNull();
    expect(salaryFor([salary], dana, "2026-06-09", true)).toBe(5_200_000);
  });

  it("stops in the period after it is removed, and is nothing to someone paid by the hour", () => {
    const gone = own({ ...salary, to: "2026-07-01" });
    expect(salaryFor([gone], dana, "2026-06-28", false)).toBe(5_200_000);
    expect(salaryFor([gone], dana, "2026-07-12", false)).toBeNull();
    expect(salaryFor([own({})], dana, "2026-06-14", true)).toBeNull();
  });
});

describe("positions by name", () => {
  const positions = [
    { id: server, name: "Floor Server", archived: false, formerNames: ["Server"] },
    { id: bartender, name: "Bartender", archived: true, formerNames: [] },
  ];
  it("finds a renamed position by its earlier name", () => {
    expect(positionNamed(positions, "server")?.id).toBe(server);
    expect(positionNamed(positions, "Floor Server")?.id).toBe(server);
    expect(positionNamed(positions, "Pilot")).toBeNull();
    expect(positionNamed(positions, "  ")).toBeNull();
  });
  it("prefers the position that has the name now", () => {
    const again = { id: "00000000-0000-4000-8000-000000000003", name: "Server", archived: false, formerNames: [] };
    expect(positionNamed([...positions, again], "Server")?.id).toBe(again.id);
    expect(positionNamed([...positions, { ...again, name: "bartender" }], "Bartender")?.id).toBe(again.id);
  });
});

it("gives a position without a picked color always the same one", () => {
  expect(rateColors).toContain(defaultRateColor(server));
  expect(defaultRateColor(server)).toBe(defaultRateColor(server));
});
