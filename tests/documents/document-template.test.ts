import { describe, expect, it } from "vitest";
import {
  baseBeoContent,
  baseProposalContent,
  blockKinds,
  fieldLabels,
  fillTokens,
  newBlock,
  rich,
  templateContentSchema,
  tokenKey,
} from "../../shared/document-template";

// The template model accepts only the typed blocks, the priced
// sections and the field tokens it knows.

const withBlocks = (blocks: unknown[]) => templateContentSchema.safeParse({ ...baseProposalContent(), blocks });

describe("template model", () => {
  it("accepts the base templates and a new block of every kind", () => {
    expect(templateContentSchema.safeParse(baseProposalContent()).success).toBe(true);
    expect(templateContentSchema.safeParse(baseBeoContent()).success).toBe(true);
    expect(withBlocks(blockKinds.filter((kind) => kind !== "custom").map((kind, index) => newBlock(kind, `b${index}`))).success).toBe(true);
  });

  it("rejects an unknown block kind", () => {
    expect(withBlocks([{ id: "x", kind: "poster" }]).success).toBe(false);
  });

  it("rejects an unknown priced section", () => {
    expect(withBlocks([{ id: "x", kind: "priced", section: "desserts", heading: "DESSERTS" }]).success).toBe(false);
  });

  it("rejects an unknown field token and names it", () => {
    const parsed = withBlocks([{ id: "x", kind: "locked", name: "Bad", content: rich.doc(rich.p("For {shoeSize}")) }]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message).join(" ")).toContain("Unknown field {shoeSize}");
  });

  it("rejects duplicate block ids and a second custom slot", () => {
    expect(withBlocks([newBlock("photos", "a"), newBlock("team", "a")]).success).toBe(false);
    expect(withBlocks([newBlock("custom", "a"), newBlock("custom", "b")]).success).toBe(false);
  });

  it("fills known tokens and leaves the rest", () => {
    expect(fillTokens("For {guestCount} guests on {date}", { guestCount: "45" })).toContain("For 45 guests");
  });

  it("knows the Your fields beside the salesperson's", () => {
    for (const key of ["yourName", "yourTitle", "yourEmail", "yourPhone", "salespersonTitle"]) expect(tokenKey(key)).toBe(key);
    expect(fieldLabels.yourName).toBe("Your name");
    const block = { id: "sign", kind: "locked", content: rich.doc(rich.p("{yourName}, {yourTitle} · {yourEmail} · {yourPhone}")) };
    expect(withBlocks([block]).success).toBe(true);
    expect(fillTokens("{yourName} for {salesperson}", { yourName: "Mona Manager", salesperson: "Sam Seller" })).toBe("Mona Manager for Sam Seller");
  });
});
