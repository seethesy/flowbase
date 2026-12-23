import { describe, expect, it } from "vitest";
import { glanceFields, glanceFieldsSchema } from "../../shared/glance";

describe("At a glance", () => {
  it("starts the Event page with its six facts", () => {
    expect(glanceFields("events")).toEqual(["client", "date", "venue", "lead", "proposal", "beo"]);
  });
  it("preserves a saved selection and order, including an empty selection", () => {
    expect(glanceFields("events", ["venue", "date"])).toEqual(["venue", "date"]);
    expect(glanceFields("events", [])).toEqual([]);
  });
  it("refuses seven fields and duplicate fields", () => {
    expect(glanceFieldsSchema.safeParse(["a", "b", "c", "d", "e", "f", "g"]).success).toBe(false);
    expect(glanceFieldsSchema.safeParse(["date", "date"]).success).toBe(false);
    expect(glanceFieldsSchema.safeParse(["date", "client", "venue", "guestCount", "staff", "readiness"]).success).toBe(true);
  });
});
