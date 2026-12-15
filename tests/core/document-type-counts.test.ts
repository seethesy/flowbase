import { describe, expect, it } from "vitest";
import { documentTypeCounts } from "../../shared/documents";

// Documents' type chips count proposals and BEOs made in Flowbase,
// not only uploaded files, and never count one twice.
const file = (docType: "proposal" | "beo" | "menu", extra: { proposalId?: string; recordType?: "event" | "document"; recordId?: string } = {}) => ({
  docType, proposalId: extra.proposalId ?? null, recordType: extra.recordType ?? "document", recordId: extra.recordId ?? crypto.randomUUID(),
});
const ids = (count: number) => Array.from({ length: count }, () => crypto.randomUUID());

describe("documentTypeCounts", () => {
  it("with 6 proposals and no uploaded files, Proposals counts 6", () => {
    const counts = documentTypeCounts([], { proposals: ids(6), beoEvents: ids(4) });
    expect(counts.proposal).toBe(6);
    expect(counts.beo).toBe(4);
    expect(counts.menu).toBe(0);
  });

  it("counts a proposal's uploaded file and an event's BEO file once", () => {
    const proposals = ids(2);
    const events = ids(1);
    const counts = documentTypeCounts([
      file("proposal", { proposalId: proposals[0] }),
      file("proposal"),
      file("beo", { recordType: "event", recordId: events[0] }),
      file("beo", { recordType: "event" }),
      file("menu"),
    ], { proposals, beoEvents: events });
    expect(counts).toMatchObject({ proposal: 3, beo: 2, menu: 1 });
  });

  it("counts the uploaded files alone without the lists", () => {
    const counts = documentTypeCounts([file("proposal", { proposalId: crypto.randomUUID() }), file("beo", { recordType: "event" })],
      { proposals: null, beoEvents: null });
    expect(counts).toMatchObject({ proposal: 1, beo: 1 });
  });
});
