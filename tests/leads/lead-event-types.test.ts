import { describe, expect, it } from "vitest";
import { isInternalEventType, leadEventTypeOptions } from "../../shared/leads";
import type { ListValue } from "../../shared/settings";

// New lead's Event type choices come from Company settings › Setup › Lists › Event types.
// A lead is always a client event, so the Internal type is never offered.

let sortOrder = 0;
const value = (label: string, archived = false): ListValue => ({
  id: `00000000-0000-4000-8000-${String(++sortOrder).padStart(12, "0")}`,
  listKey: "event_type",
  label,
  sortOrder,
  archived,
});

describe("leadEventTypeOptions", () => {
  it("offers the list's active values in order", () => {
    expect(leadEventTypeOptions([value("Corporate"), value("Wedding"), value("Retired", true), value("Private")]))
      .toEqual(["Corporate", "Wedding", "Private"]);
  });

  it("leaves out the Internal type, whatever its case or spacing", () => {
    expect(leadEventTypeOptions([value("Corporate"), value("Internal"), value("Wedding")])).toEqual(["Corporate", "Wedding"]);
    expect(leadEventTypeOptions([value(" internal "), value("Wedding")])).toEqual(["Wedding"]);
    expect(isInternalEventType("INTERNAL")).toBe(true);
    expect(isInternalEventType("Internal dinner")).toBe(false);
  });

  it("keeps a type the lead already holds that the list lacks, as it is", () => {
    expect(leadEventTypeOptions([value("Wedding")], "Barn dance")).toEqual(["Wedding", "Barn dance"]);
    expect(leadEventTypeOptions([value("Wedding")], "Wedding")).toEqual(["Wedding"]);
    expect(leadEventTypeOptions(undefined, "")).toEqual([]);
  });
});
