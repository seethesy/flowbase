import { describe, expect, it } from "vitest";
import { eventPayKey, payFor, type PayExceptionRow, type PayRow } from "../../shared/pay-run";

const hourly = (rateCents: number): PayRow["rate"] => ({ payType: "hourly", rateCents, scope: "company" });
const row = (position: string, hours: number, of: Partial<PayRow> = {}): PayRow => ({
  hours, positionId: `id-${position}`, position, color: "green", eventId: null, eventTitle: null, approved: true, rate: hourly(2000), ...of,
});
const gala = { eventId: "gala", eventTitle: "Harbor Gala" };
const exception = (of: Partial<PayExceptionRow> = {}): PayExceptionRow =>
  ({ id: "exception", eventId: null, eventTitle: null, project: "Deck Build", date: "2026-11-05", amountCents: 30_000, note: "", ...of });
const pay = (of: Partial<Parameters<typeof payFor>[0]>) => payFor({ rows: [], exceptions: [], replacedEvents: new Set(), salaryCents: null, ...of });

describe("pay for a period", () => {
  it("is a line per rate and position, and their sum", () => {
    const result = pay({ rows: [
      row("Kitchen Prep", 1050, { rate: hourly(1500) }), row("Server", 1850), row("Bartender", 1775, { rate: hourly(2700) }),
    ] });
    expect(result.lines.map((line) => [line.position, line.hours, line.amountCents]))
      .toEqual([["Bartender", 1775, 47_925], ["Server", 1850, 37_000], ["Kitchen Prep", 1050, 15_750]]);
    expect([result.hours, result.totalCents, result.approvedCents]).toEqual([4675, 100_675, 100_675]);
  });

  it("rounds each line once, so the total is the sum of the amounts shown", () => {
    const result = pay({ rows: [row("Server", 617, { rate: hourly(1555) }), row("Server", 333, { rate: hourly(1555) }), row("Driver", 333, { rate: hourly(1333) })] });
    expect(result.lines.map((line) => line.amountCents)).toEqual([Math.round((950 * 1555) / 100), Math.round((333 * 1333) / 100)]);
    expect(result.totalCents).toBe(result.lines.reduce((sum, line) => sum + line.amountCents, 0));
  });

  it("counts hours not approved yet in the total only", () => {
    const result = pay({ rows: [row("Server", 900, gala), row("Server", 100, { approved: false })] });
    expect([result.totalCents, result.approvedCents]).toEqual([20_000, 18_000]);
  });

  it("keeps two rates of one position on two lines", () => {
    expect(pay({ rows: [row("Server", 100), row("Server", 100, { rate: hourly(2500) })] }).lines.map((line) => line.rateCents)).toEqual([2500, 2000]);
  });

  it("gives an amount per event once for each event, and nothing for hours without one", () => {
    const rate: PayRow["rate"] = { payType: "per_event", rateCents: 25_000, scope: "own_all" };
    const result = pay({ rows: [
      row("Server", 500, { ...gala, rate }), row("Bartender", 200, { ...gala, rate }),
      row("Server", 400, { eventId: "wedding", eventTitle: "Wedding", rate, approved: false }), row("Server", 300, { rate }),
    ] });
    expect(result.lines.map((line) => [line.kind, line.eventTitle, line.hours, line.amountCents, line.approvedCents])).toEqual([
      ["event", "Harbor Gala", 700, 25_000, 25_000], ["event", "Wedding", 400, 25_000, 0], ["unpaid", null, 300, 0, 0],
    ]);
  });

  it("adds nothing more for an event whose amount an earlier period paid, unless the amount is another position's own", () => {
    const paidEvents = new Set([eventPayKey({ eventId: "gala", positionId: "id-Server", position: "Server", scope: "own_position" })]);
    const rate: PayRow["rate"] = { payType: "per_event", rateCents: 25_000, scope: "own_position" };
    const result = pay({ paidEvents, rows: [row("Server", 100, { ...gala, rate }), row("Bartender", 200, { ...gala, rate })] });
    expect(result.lines.map((line) => [line.kind, line.position, line.amountCents])).toEqual([["event", "Bartender", 25_000], ["unpaid", "Server", 0]]);
  });

  it("divides a salary by 26, whatever the hours, which show without a rate", () => {
    const salary: PayRow["rate"] = { payType: "salary", rateCents: 5_200_000, scope: "own_all" };
    const result = pay({ salaryCents: 5_200_000, rows: [row("Chef", 4500, { rate: salary })] });
    expect(result.lines.map((line) => [line.kind, line.hours, line.amountCents])).toEqual([["salary", 0, 200_000], ["unpaid", 4500, 0]]);
    expect([result.totalCents, result.approvedCents, result.hours]).toEqual([200_000, 200_000, 4500]);
    expect(pay({ salaryCents: 5_200_000 }).totalCents).toBe(200_000);
  });

  it("puts an event's exception in place of its hours, and adds a project's", () => {
    const result = pay({
      rows: [row("Server", 900, gala), row("Server", 100)],
      exceptions: [exception({ ...gala, project: null }), exception({ id: "project", amountCents: 5000 })],
      replacedEvents: new Set(["gala"]),
    });
    expect(result.linesCents).toBe(2000);
    expect(result.exceptions.map((line) => [line.title, line.amountCents])).toEqual([["Harbor Gala", 30_000], ["Deck Build", 5000]]);
    expect([result.totalCents, result.hours]).toEqual([37_000, 1000]);
    expect(result.lines.find((line) => line.kind === "unpaid")).toMatchObject({ hours: 900, amountCents: 0 });
  });

  it("adds nothing for an event an exception paid in another period", () => {
    expect(pay({ rows: [row("Server", 900, gala)], replacedEvents: new Set(["gala"]) }).totalCents).toBe(0);
  });

  it("names each position without a rate once", () => {
    const result = pay({ rows: [row("Pilot", 100, { rate: null }), row("Pilot", 200, { rate: null }), row("Server", 100)] });
    expect(result.missingRates).toEqual(["Pilot"]);
    expect(result.totalCents).toBe(2000);
    // An exception pays for the event, so its position needs no rate.
    expect(pay({ rows: [row("Pilot", 100, { ...gala, rate: null })], replacedEvents: new Set(["gala"]) }).missingRates).toEqual([]);
  });
});
