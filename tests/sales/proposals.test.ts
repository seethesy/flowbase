import { describe, expect, it } from "vitest";
import {
  checkProposalFiles,
  docxExportHint,
  DOCX_TYPE,
  manualProposalTargets,
  PDF_TYPE,
  proposalStageChangeSchema,
  proposalStages,
  proposalUploadSchema,
} from "../../shared/proposals";

// Proposal stage rules and version file rules.

describe("stage transitions", () => {
  it("offers open pipeline stages and Lost, but locks terminal stages", () => {
    expect(manualProposalTargets("inquiry")).toContain("p_creation");
    expect(manualProposalTargets("inquiry")).not.toContain("pitching");
    expect(manualProposalTargets("p_sent")).toEqual(["p_creation", "negotiation", "closing", "lost"]);
    expect(manualProposalTargets("closed")).toEqual([]);
    expect(manualProposalTargets("lost")).toEqual([]);
  });

  it("never offers Closed as a manual target", () => {
    for (const from of proposalStages)
      expect(manualProposalTargets(from)).not.toContain("closed");
    expect(proposalStageChangeSchema.safeParse({ stage: "closed" }).success).toBe(true);
  });

  it("requires a reason for Lost", () => {
    const missing = proposalStageChangeSchema.safeParse({ stage: "lost" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0].message).toBe("Enter why the proposal was lost.");
    expect(
      proposalStageChangeSchema.safeParse({ stage: "lost", reason: "Budget" })
        .success,
    ).toBe(true);
    expect(
      proposalStageChangeSchema.safeParse({ stage: "p_creation" }).success,
    ).toBe(true);
  });
});

describe("version files", () => {
  const docx = { fileName: "Proposal.docx", contentType: DOCX_TYPE, size: 40_000 };
  const pdf = { fileName: "Proposal.pdf", contentType: PDF_TYPE, size: 90_000 };

  it("takes a .docx, a PDF, or one of each", () => {
    expect(proposalUploadSchema.safeParse({ docx }).success).toBe(true);
    expect(proposalUploadSchema.safeParse({ pdf }).success).toBe(true);
    expect(proposalUploadSchema.safeParse({ docx, pdf }).success).toBe(true);
    expect(
      proposalUploadSchema.safeParse({ docx, pdf: { ...docx } }).error?.issues[0]
        .message,
    ).toBe("The reference copy must be a PDF.");
  });

  // No file, or a PDF where the Word file goes.
  it("rejects an upload with no usable file with the export hint", () => {
    for (const body of [{ docx: pdf }, {}])
      expect(proposalUploadSchema.safeParse(body).error?.issues[0].message).toBe(
        docxExportHint,
      );
  });

  // In the browser, before anything uploads.
  it("checks the picked files", () => {
    const file = (name: string, type: string, size = 1000) => ({ name, type, size });
    expect(checkProposalFiles([file("Proposal.docx", DOCX_TYPE)])).toBeUndefined();
    expect(
      checkProposalFiles([
        file("Proposal.docx", DOCX_TYPE),
        file("Proposal.pdf", PDF_TYPE),
      ]),
    ).toBeUndefined();
    expect(checkProposalFiles([file("Proposal.pdf", PDF_TYPE)])).toBeUndefined();
    expect(checkProposalFiles([])).toBe(docxExportHint);
    expect(
      checkProposalFiles([
        file("A.docx", DOCX_TYPE),
        file("B.docx", DOCX_TYPE),
      ]),
    ).toBe("Pick one .docx, one PDF, or one of each for the same version.");
    expect(
      checkProposalFiles([file("A.pdf", PDF_TYPE), file("B.pdf", PDF_TYPE)]),
    ).toBe("Pick one .docx, one PDF, or one of each for the same version.");
    expect(
      checkProposalFiles([file("A.docx", DOCX_TYPE), file("photo.jpg", "image/jpeg")]),
    ).toBe(docxExportHint);
    expect(
      checkProposalFiles([file("A.docx", DOCX_TYPE, 21 * 1024 * 1024)]),
    ).toBe("Proposal files can be at most 20 MB.");
  });
});
