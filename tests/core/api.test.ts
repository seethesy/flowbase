import { describe, it, expect } from "vitest";
import { clientSchema, proposalSchema, itemSchema } from "../../shared/records";
import { clients, proposals, inventory } from "../../shared/demo-fixtures";

describe("sample record schemas", () => {
  it("parses every sample record", () => {
    expect(clientSchema.array().parse(clients)).toEqual(clients);
    expect(proposalSchema.array().parse(proposals)).toEqual(proposals);
    expect(itemSchema.array().parse(inventory)).toEqual(inventory);
  });
  it("rejects invalid stages, quantities and records", () => {
    expect(
      proposalSchema.safeParse({ ...proposals[0], stage: "Approved" }).success,
    ).toBe(false);
    expect(itemSchema.safeParse({ ...inventory[0], onHand: -1 }).success).toBe(
      false,
    );
    expect(clientSchema.safeParse({ id: "only-an-id" }).success).toBe(false);
  });
});
