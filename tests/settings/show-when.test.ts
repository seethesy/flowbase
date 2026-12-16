import { describe, expect, it } from "vitest";
import type { Actor } from "../../shared/access";
import { fieldDef } from "../../shared/fields";
import { emptyLayout, layoutDocSchema, layoutProblems, type LayoutDoc } from "../../shared/layout";
import { conditionKind, conditionMet, conditionsMet, conditionsText, opsByKind, pipelineOrder, type Condition } from "../../shared/show-when";

// A card or box shows only when the page record meets its conditions.

const event = (values: Record<string, unknown>) => ({ id: "e1", title: "Synthetic gala", ...values });
const met = (row: Record<string, unknown>, condition: Condition, today?: string) => conditionMet("events", row, condition, { today });
const docWith = (block: Record<string, unknown>): LayoutDoc =>
  layoutDocSchema.parse({ ...emptyLayout(), blocks: [{ kind: "builtin", id: "payments", x: 0, y: 0, w: 1, h: 1, ...block }] });

describe("event status", () => {
  const atOrAfterPreparation: Condition = { field: "status", op: "at_or_after", value: "preparation" };
  it("orders the statuses Pending, Preparation, Finished, with Canceled apart", () => {
    expect(pipelineOrder(fieldDef("events", "status")!)).toEqual(["pending", "preparation", "finished"]);
    expect(conditionKind(fieldDef("events", "status")!)).toBe("pipeline");
  });
  it("hides Payments on a Pending event, shows it in Preparation and still at Finished", () => {
    expect(met(event({ status: "pending" }), atOrAfterPreparation)).toBe(false);
    expect(met(event({ status: "preparation" }), atOrAfterPreparation)).toBe(true);
    expect(met(event({ status: "finished" }), atOrAfterPreparation)).toBe(true);
  });
  it("leaves Canceled out of at or after and before", () => {
    expect(met(event({ status: "canceled" }), atOrAfterPreparation)).toBe(false);
    expect(met(event({ status: "canceled" }), { field: "status", op: "before", value: "preparation" })).toBe(false);
    expect(met(event({ status: "pending" }), { field: "status", op: "before", value: "preparation" })).toBe(true);
  });
  it("is and is not", () => {
    expect(met(event({ status: "pending" }), { field: "status", op: "is", value: "pending" })).toBe(true);
    expect(met(event({ status: "pending" }), { field: "status", op: "is_not", value: "pending" })).toBe(false);
  });
  // A rule saved while events carried the lead's statuses keeps its meaning.
  it("reads a saved rule's lead status as the event status it became", () => {
    const atOrAfterClosing: Condition = { field: "status", op: "at_or_after", value: "closing" };
    expect(met(event({ status: "pending" }), atOrAfterClosing)).toBe(true);
    expect(met(event({ status: "canceled" }), atOrAfterClosing)).toBe(false);
    expect(met(event({ status: "pending" }), { field: "status", op: "at_or_after", value: "closed" })).toBe(false);
    expect(met(event({ status: "preparation" }), { field: "status", op: "is", value: "closed" })).toBe(true);
    expect(met(event({ status: "canceled" }), { field: "status", op: "any_of", value: ["lost", "closing"] })).toBe(true);
    // Every event is past the statuses before Closing.
    expect(met(event({ status: "pending" }), { field: "status", op: "at_or_after", value: "p_sent" })).toBe(true);
    expect(met(event({ status: "pending" }), { field: "status", op: "before", value: "negotiation" })).toBe(false);
    expect(met(event({ status: "pending" }), { field: "status", op: "is", value: "inquiry" })).toBe(false);
  });
});

describe("other field types", () => {
  it("choice: is any of", () => {
    expect(conditionKind(fieldDef("events", "paymentMethod")!)).toBe("choice");
    const condition: Condition = { field: "paymentMethod", op: "any_of", value: ["check", "card"] };
    expect(met(event({ paymentMethod: "card" }), condition)).toBe(true);
    expect(met(event({ paymentMethod: null }), condition)).toBe(false);
  });
  it("numbers compare, and money is entered in dollars", () => {
    expect(met(event({ guestCount: 150 }), { field: "guestCount", op: "gt", value: 100 })).toBe(true);
    expect(met(event({ guestCount: 100 }), { field: "guestCount", op: "gt", value: 100 })).toBe(false);
    expect(met(event({ guestCount: 100 }), { field: "guestCount", op: "gte", value: 100 })).toBe(true);
    expect(met(event({ guestCount: null }), { field: "guestCount", op: "lt", value: 100 })).toBe(false);
    const minimum: Condition = { field: "minimumOrderCents", op: "gte", value: 250 };
    expect(conditionMet("vendors", { minimumOrderCents: 250_00 }, minimum)).toBe(true);
    expect(conditionMet("vendors", { minimumOrderCents: 249_99 }, minimum)).toBe(false);
  });
  it("dates: before, after, within the next N days, set and empty", () => {
    expect(met(event({ date: "2026-12-10" }), { field: "date", op: "before", value: "2026-12-11" })).toBe(true);
    expect(met(event({ date: "2026-12-10" }), { field: "date", op: "after", value: "2026-12-10" })).toBe(false);
    expect(met(event({ date: "2026-12-10" }), { field: "date", op: "within_days", value: 7 }, "2026-12-05")).toBe(true);
    expect(met(event({ date: "2026-12-20" }), { field: "date", op: "within_days", value: 7 }, "2026-12-05")).toBe(false);
    expect(met(event({ date: "2026-12-01" }), { field: "date", op: "within_days", value: 7 }, "2026-12-05")).toBe(false);
    expect(met(event({ date: null }), { field: "date", op: "is_empty" })).toBe(true);
    expect(met(event({ date: "2026-12-10" }), { field: "date", op: "is_set" })).toBe(true);
  });
  it("text contains, case-insensitively", () => {
    expect(met(event({ title: "Winter Gala" }), { field: "title", op: "contains", value: "gala" })).toBe(true);
    expect(met(event({ title: "" }), { field: "title", op: "is_empty" })).toBe(true);
  });
  it("offers the operators for each kind", () => {
    expect(opsByKind.pipeline).toEqual(["is", "is_not", "at_or_after", "before"]);
    expect(opsByKind["yes-no"]).toEqual(["is_yes", "is_no"]);
    expect(opsByKind.text).toEqual(["contains", "is_empty", "is_set"]);
  });
});

describe("combining and reading rules", () => {
  it("needs every condition to hold", () => {
    const rule: Condition[] = [
      { field: "status", op: "at_or_after", value: "preparation" },
      { field: "guestCount", op: "gt", value: 100 },
    ];
    expect(conditionsMet("events", event({ status: "finished", guestCount: 150 }), rule)).toBe(true);
    expect(conditionsMet("events", event({ status: "finished", guestCount: 80 }), rule)).toBe(false);
    expect(conditionsMet("events", event({ status: "pending", guestCount: 150 }), rule)).toBe(false);
    expect(conditionsMet("events", event({}), [])).toBe(true);
    expect(conditionsText("events", rule)).toBe("Status is at or after Preparation and Guests > 100");
  });
  it("counts a field the viewer can't read as empty", () => {
    const partTime: Actor = { userId: "74000000-0000-4000-8000-000000000002", role: "part_time_staff" };
    const staff = { id: "s1", notes: "Synthetic note" };
    expect(conditionMet("staff", staff, { field: "notes", op: "is_set" }, { actor: null })).toBe(true);
    expect(conditionMet("staff", staff, { field: "notes", op: "is_set" }, { actor: partTime })).toBe(false);
    expect(conditionMet("staff", staff, { field: "notes", op: "is_empty" }, { actor: partTime })).toBe(true);
  });
  it("yes/no", () => {
    expect(met(event({ dateTbd: true }), { field: "dateTbd", op: "is_yes" })).toBe(true);
    expect(met(event({ dateTbd: null }), { field: "dateTbd", op: "is_no" })).toBe(false);
  });
});

describe("saving", () => {
  it("accepts a valid rule on a record page and keeps it through parsing", () => {
    const doc = docWith({ showWhen: [{ field: "status", op: "at_or_after", value: "preparation" }] });
    expect(layoutProblems("events.detail", doc)).toEqual([]);
    expect(doc.blocks[0].showWhen).toEqual([{ field: "status", op: "at_or_after", value: "preparation" }]);
    // A rule saved with a status events no longer carry still saves.
    expect(layoutProblems("events.detail", docWith({ showWhen: [{ field: "status", op: "at_or_after", value: "closing" }] }))).toEqual([]);
  });
  it("refuses an unknown field or an operator that doesn't fit, naming the path", () => {
    expect(layoutProblems("events.detail", docWith({ showWhen: [{ field: "nope", op: "is", value: "x" }] }))).toEqual([
      { path: "blocks.0.showWhen.0.field", message: 'Unknown field "nope".' },
    ]);
    expect(layoutProblems("events.detail", docWith({ showWhen: [{ field: "guestCount", op: "contains", value: "1" }] }))[0].path).toBe(
      "blocks.0.showWhen.0.op",
    );
    expect(layoutProblems("events.detail", docWith({ showWhen: [{ field: "status", op: "is", value: "maybe" }] }))[0].path).toBe(
      "blocks.0.showWhen.0.value",
    );
  });
  it("refuses conditions on a page without a record", () => {
    expect(layoutProblems("dashboard.home", docWith({ showWhen: [{ field: "status", op: "is_set" }] }))[0]).toEqual({
      path: "blocks.0.showWhen",
      message: "Conditions only work on a record's page.",
    });
  });
});
