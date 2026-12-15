import { describe, expect, it } from "vitest";
import type { LayoutDoc } from "../../shared/layout";
import { copyRoleCardVisibility, roleKeyFromLabel } from "../../shared/role-manager";

describe("role setup", () => {
  it("makes a stable available key from a role name", () => {
    expect(roleKeyFromLabel("Event Captain", ["staff"])).toBe("event_captain");
    expect(roleKeyFromLabel("Event Captain", ["event_captain"])).toBe("event_captain_2");
    expect(() => roleKeyFromLabel("❄", [])).toThrow();
  });

  it("copies only the based-on role's explicit card visibility", () => {
    const doc = { blocks: [
      { kind: "builtin", id: "a", visibleTo: ["staff"] },
      { kind: "builtin", id: "b", visibleTo: ["salesperson"] },
      { kind: "builtin", id: "c" },
    ] } as LayoutDoc;
    const result = copyRoleCardVisibility(doc, "staff", "event_captain");
    const visible = result.blocks.map((block) => block.kind === "text" ? undefined : block.visibleTo);
    expect(visible).toEqual([["staff", "event_captain"], ["salesperson"], undefined]);
  });
});
