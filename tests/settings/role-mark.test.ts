import { describe, expect, it } from "vitest";
import { hiddenFromText, roleMark } from "../../src/app/live-edit/viewer-role";

// How edit mode marks a card limited to some roles.
const roles = ["admin", "sales_manager", "salesperson", "staff"];

describe("roleMark", () => {
  it("marks nothing on a card everyone sees", () => {
    expect(roleMark(undefined, roles, true)).toBeNull();
    expect(roleMark(roles, roles, true)).toBeNull();
  });
  it("labels a card hidden only from roles other than the person editing", () => {
    expect(roleMark(["admin", "sales_manager", "salesperson"], roles, true)).toEqual({ kind: "labeled", hiddenFrom: ["staff"] });
  });
  it("dims a card the person editing wouldn't see, whoever else does", () => {
    expect(roleMark(["staff"], roles, false)).toEqual({ kind: "dimmed", hiddenFrom: ["admin", "sales_manager", "salesperson"] });
    // Not limited to roles, but the person's role can't read what it lists.
    expect(roleMark(undefined, roles, false)).toEqual({ kind: "dimmed", hiddenFrom: [] });
  });
  it("dims a card hidden from every role", () => {
    expect(roleMark([], roles, false)).toEqual({ kind: "dimmed", hiddenFrom: roles });
    expect(roleMark([], roles, true)?.kind).toBe("dimmed");
  });
  it("names up to two roles and counts more", () => {
    expect(hiddenFromText(["Part Time Staff"])).toBe("Hidden From Part Time Staff");
    expect(hiddenFromText(["Part Time Staff", "Kitchen Lead"])).toBe("Hidden From Part Time Staff and Kitchen Lead");
    expect(hiddenFromText(["A", "B", "C"])).toBe("Hidden From 3 roles");
  });
});
