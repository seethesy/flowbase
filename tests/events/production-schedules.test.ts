import { describe, expect, it } from "vitest";
import { matchesProductionTemplate, taskTemplateInputSchema, templateDueAt, templateItemAssignees } from "../../shared/tasks";

describe("automatic task template matching", () => {
  const offering = "a0000000-0000-4000-8000-000000000001";
  const rule = (autoAdd: "off" | "all" | "types", autoEventTypes: string[] = []) =>
    ({ autoAdd, autoEventTypes, matchCatalogId: null, matchLineKind: null });

  it("applies the Large Balloon Arch template to its mapped offering and calculates the due date", () => {
    const template = { ...rule("all"), matchCatalogId: offering, matchLineKind: "service" as const };
    expect(matchesProductionTemplate(template, "Wedding", [{ catalogId: offering, kind: "service" }])).toBe(true);
    expect(matchesProductionTemplate(template, "Wedding", [{ catalogId: null, kind: "service" }])).toBe(false);
    expect(templateDueAt(new Date("2026-11-20T20:00:00.000Z"), { offsetDays: -2, time: "09:00" }).toISOString())
      .toBe("2026-11-18T14:00:00.000Z");
  });

  it("keeps an Off template for adding by hand only, whatever its other matches", () => {
    expect(matchesProductionTemplate(rule("off"), "Wedding", [])).toBe(false);
    expect(matchesProductionTemplate({ ...rule("off"), matchLineKind: "menu" }, "Wedding", [{ catalogId: null, kind: "menu" }])).toBe(false);
  });

  it("adds an All events template to client events and never to internal ones", () => {
    expect(matchesProductionTemplate(rule("all"), "Corporate", [])).toBe(true);
    expect(matchesProductionTemplate(rule("all"), "", [])).toBe(true);
    expect(matchesProductionTemplate(rule("all"), "Internal", [])).toBe(false);
    expect(matchesProductionTemplate(rule("all"), " internal ", [])).toBe(false);
  });

  it("adds a These event types template to the types it lists, Internal included, in any case", () => {
    const weddings = rule("types", ["Wedding", "Shower"]);
    expect(matchesProductionTemplate(weddings, "wedding", [])).toBe(true);
    expect(matchesProductionTemplate(weddings, "Shower", [])).toBe(true);
    expect(matchesProductionTemplate(weddings, "Corporate", [])).toBe(false);
    expect(matchesProductionTemplate(rule("types", ["Internal"]), "Internal", [])).toBe(true);
    expect(matchesProductionTemplate(rule("types", ["Internal"]), "Wedding", [])).toBe(false);
  });

  it("narrows either choice by the proposal line type", () => {
    const menus = { ...rule("types", ["Wedding"]), matchLineKind: "menu" as const };
    expect(matchesProductionTemplate(menus, "Wedding", [{ catalogId: null, kind: "menu" }])).toBe(true);
    expect(matchesProductionTemplate(menus, "Wedding", [{ catalogId: null, kind: "rental" }])).toBe(false);
  });
});

describe("template item assignees", () => {
  const ann = "b0000000-0000-4000-8000-000000000001";
  const bo = "b0000000-0000-4000-8000-000000000002";
  const everyone = () => true;

  it("gives the task to nobody, a named person, or every salesperson on the event", () => {
    expect(templateItemAssignees({ assignTo: "nobody", assigneeId: null }, [ann], everyone)).toEqual([]);
    expect(templateItemAssignees({ assignTo: "person", assigneeId: bo }, [ann], everyone)).toEqual([bo]);
    expect(templateItemAssignees({ assignTo: "salespeople", assigneeId: null }, [ann, bo], everyone)).toEqual([ann, bo]);
  });

  it("gives it to nobody when the event has no salespeople or the person is no longer active", () => {
    expect(templateItemAssignees({ assignTo: "salespeople", assigneeId: null }, [], everyone)).toEqual([]);
    expect(templateItemAssignees({ assignTo: "person", assigneeId: bo }, [], (id) => id !== bo)).toEqual([]);
    expect(templateItemAssignees({ assignTo: "salespeople", assigneeId: null }, [ann, bo], (id) => id === ann)).toEqual([ann]);
  });
});

describe("task template input", () => {
  const item = { title: "Confirm rentals", offsetDays: -3 };

  it("starts Off with every item for nobody", () => {
    const parsed = taskTemplateInputSchema.parse({ name: "Prep", items: [item] });
    expect(parsed).toMatchObject({ autoAdd: "off", autoEventTypes: [] });
    expect(parsed.items[0]).toMatchObject({ assignTo: "nobody", assigneeId: null });
  });

  it("needs a type for These event types and a person for a named assignee", () => {
    expect(taskTemplateInputSchema.safeParse({ name: "Prep", autoAdd: "types", items: [item] }).success).toBe(false);
    expect(taskTemplateInputSchema.safeParse({ name: "Prep", items: [{ ...item, assignTo: "person" }] }).success).toBe(false);
  });
});
