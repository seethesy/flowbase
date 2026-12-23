import { describe, expect, it } from "vitest";
import {
  clientEventType,
  internalArchiveText,
  internalArchiveTotal,
  isInternalEventType,
} from "../../shared/core-records";
import { fallbackSettings, isBuiltInListValue } from "../../shared/settings";

// An internal event is one whose type is the built-in Internal. The sales
// records that archive when the type changes to Internal are named first.
describe("the Internal event type", () => {
  it("is Internal in any case or spacing, and nothing else", () => {
    expect(isInternalEventType("Internal")).toBe(true);
    expect(isInternalEventType(" INTERNAL ")).toBe(true);
    expect(isInternalEventType("Internal dinner")).toBe(false);
    expect(isInternalEventType("")).toBe(false);
  });

  it("reads as no type on a client-only record", () => {
    expect(clientEventType("internal")).toBe("");
    expect(clientEventType("Wedding")).toBe("Wedding");
  });

  it("is the one built-in list value, last in the default Event types", () => {
    expect(isBuiltInListValue({ listKey: "event_type", label: "Internal" })).toBe(true);
    expect(isBuiltInListValue({ listKey: "service_type", label: "Internal" })).toBe(false);
    expect(isBuiltInListValue({ listKey: "event_type", label: "Wedding" })).toBe(false);
    const types = fallbackSettings.lists.event_type;
    expect(types.at(-1)).toMatchObject({ label: "Internal", builtIn: true });
    expect(types.filter((value) => value.builtIn)).toHaveLength(1);
  });
});

describe("internal archive confirm text", () => {
  it("names each kind with its count", () => {
    const none = { proposals: 0, invoices: 0, paymentScheduleItems: 0, payments: 0 };
    expect(internalArchiveTotal(none)).toBe(0);
    expect(internalArchiveText({ ...none, proposals: 1, payments: 1 })).toBe("1 proposal and 1 payment");
    expect(internalArchiveText({ proposals: 2, invoices: 1, paymentScheduleItems: 3, payments: 0 }))
      .toBe("2 proposals, 1 invoice and 3 scheduled payments");
  });
});
