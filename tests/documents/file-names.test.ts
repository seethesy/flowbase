import { describe, expect, it } from "vitest";
import { contentDisposition, downloadFileName, generatedFileName } from "../../shared/file-names";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The names stored files are saved and opened under.
describe("downloadFileName", () => {
  it("keeps a stored name whose extension matches its type", () => {
    expect(downloadFileName("Luana_Holiday_Party_125.pdf", PDF)).toBe("Luana_Holiday_Party_125.pdf");
    expect(downloadFileName("photo.JPEG", "image/jpeg")).toBe("photo.JPEG");
  });

  it("makes the extension match the type", () => {
    expect(downloadFileName("Gala proposal", PDF)).toBe("Gala proposal.pdf");
    expect(downloadFileName("menu.docx", PDF)).toBe("menu.pdf");
    expect(downloadFileName("Proposal v2.1", DOCX)).toBe("Proposal v2.1.docx");
  });

  it("replaces characters file systems refuse", () => {
    expect(downloadFileName('a/b:c*"d"?.pdf', PDF)).toBe("a_b_c__d__.pdf");
    expect(downloadFileName("  spaced   out . ", PDF)).toBe("spaced out.pdf");
    expect(downloadFileName("", PDF)).toBe("file.pdf");
  });

  it("names generated files after their event", () => {
    expect(generatedFileName("Luana Holiday Party", "Proposal v3", PDF)).toBe("Luana Holiday Party - Proposal v3.pdf");
    expect(generatedFileName("Luana Holiday Party", "Proposal v3", DOCX)).toBe("Luana Holiday Party - Proposal v3.docx");
  });
});

describe("contentDisposition", () => {
  it("gives an ASCII fallback and the exact UTF-8 name", () => {
    expect(contentDisposition("download", "Café \"Noël\".pdf"))
      .toBe(`attachment; filename="Caf_ _No_l_.pdf"; filename*=UTF-8''Caf%C3%A9%20%22No%C3%ABl%22.pdf`);
    expect(contentDisposition("view", "Plain name.pdf"))
      .toBe(`inline; filename="Plain name.pdf"; filename*=UTF-8''Plain%20name.pdf`);
  });
});
