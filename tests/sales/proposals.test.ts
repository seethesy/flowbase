import { describe, expect, it } from "vitest";
import {
  checkProposalFiles,
  docxExportHint,
  DOCX_TYPE,
  lostLeadRefusal,
  PDF_TYPE,
  proposalUploadSchema,
  takesNewVersions,
} from "../../shared/proposals";
import { eventTransitionSchema } from "../../shared/core-records";
import { leadStatusChangeSchema } from "../../shared/leads";
import { pipelineStatuses } from "../../shared/pipeline";

// What a proposal takes from its lead's status, and version file rules.

describe("a proposal's lead's status", () => {
  it("lets a proposal take new versions until its lead is Lost", () => {
    expect(pipelineStatuses.filter((status) => !takesNewVersions(status))).toEqual(["lost"]);
    expect(lostLeadRefusal).toBe("This proposal's lead is Lost, so it takes no new versions.");
  });

  it("needs a reason for Lost, and takes what P Sent and Closed record with the move", () => {
    expect(leadStatusChangeSchema.safeParse({ status: "lost" }).error?.issues[0].message).toBe("Enter why it was lost.");
    const sent = { sentAt: "2026-11-02T17:00:00.000Z", method: "email" };
    expect(leadStatusChangeSchema.parse({ status: "p_sent", sent }).sent).toEqual(sent);
    expect(leadStatusChangeSchema.parse({ status: "p_sent" }).sent).toBeUndefined();
    expect(eventTransitionSchema.safeParse({ status: "preparation", contract: { clientSigner: "" } }).success).toBe(false);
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
