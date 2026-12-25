import { describe, expect, it } from "vitest";
import { documentTypeCounts } from "../../shared/documents";

// Documents' type chips count proposals and BEOs made in Flowbase,
// not only uploaded files, and never count one twice.
const file = (docType: "proposal" | "beo" | "menu", { proposalId = null, madeBeo = false }: { proposalId?: string | null; madeBeo?: boolean } = {}) =>
  ({ docType, proposalId, madeBeo });

describe("documentTypeCounts", () => {
  it("with 6 proposals and no uploaded files, Proposals counts 6", () => {
    const counts = documentTypeCounts([], { proposals: 6, beos: 4 });
    expect(counts.proposal).toBe(6);
    expect(counts.beo).toBe(4);
    expect(counts.menu).toBe(0);
  });

  it("counts a proposal's uploaded file and an event's BEO file once", () => {
    const counts = documentTypeCounts([
      file("proposal", { proposalId: crypto.randomUUID() }),
      file("proposal"),
      file("beo", { madeBeo: true }),
      file("beo"),
      file("menu"),
    ], { proposals: 2, beos: 1 });
    expect(counts).toMatchObject({ proposal: 3, beo: 2, menu: 1 });
  });

  it("counts the uploaded files alone without the numbers", () => {
    const counts = documentTypeCounts([file("proposal", { proposalId: crypto.randomUUID() }), file("beo", { madeBeo: true })],
      { proposals: null, beos: null });
    expect(counts).toMatchObject({ proposal: 1, beo: 1 });
  });
});
