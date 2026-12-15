import { afterEach, describe, expect, it, vi } from "vitest";
import { beoFileName, proposalFileName, safeFileName } from "../../src/features/documents/export/file-names";

// Download names, and proposal downloads that fetch only the stored
// file (no paid or server-side conversion).

vi.mock("../../src/features/documents/export/html-pdf", () => ({
  docxToPdf: vi.fn(async () => new Blob(["%PDF-made-in-browser"], { type: "application/pdf" })),
}));
const { proposalExport } = await import("../../src/features/documents/export/proposal-export");
const { docxToPdf } = await import("../../src/features/documents/export/html-pdf");

// The fetched file is the platform's Blob; the browser-made one is jsdom's.
const textOf = (blob: Blob) => typeof blob.text === "function" ? blob.text() : new Promise<string>((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.readAsText(blob);
});
const DOCX_URL = "https://project.storage.supabase.co/storage/v1/s3/files/proposal/p/v/proposal.docx?X-Amz-Signature=1";
const PDF_URL = "https://project.storage.supabase.co/storage/v1/s3/files/proposal/p/v/proposal.pdf?X-Amz-Signature=2";

describe("file names", () => {
  it("follows the pattern with unsafe characters removed", () => {
    expect(proposalFileName("Fall gala", 2, "docx")).toBe("Fall gala - Proposal v2.docx");
    expect(proposalFileName("Fall gala", 3, "pdf")).toBe("Fall gala - Proposal v3.pdf");
    expect(beoFileName("Fall gala", "pdf")).toBe("Fall gala - BEO.pdf");
    expect(beoFileName("Smith/Jones: \"50th\" <party>?", "docx")).toBe("SmithJones 50th party - BEO.docx");
    expect(safeFileName("  trailing dots...  ")).toBe("trailing dots");
    expect(safeFileName("\u0007")).toBe("Untitled");
  });
});

describe("proposal downloads", () => {
  const fetched: string[] = [];
  afterEach(() => {
    fetched.length = 0;
    vi.unstubAllGlobals();
    vi.mocked(docxToPdf).mockClear();
  });
  const stubFetch = () =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      fetched.push(url);
      return new Response(url.includes(".pdf") ? "%PDF-stored" : "PK-docx");
    }));

  it("Word is the stored .docx under the event's name", async () => {
    stubFetch();
    const made = await proposalExport({ eventTitle: "Fall gala", version: 2, docx: { url: DOCX_URL }, pdf: null }, "docx");
    expect(made.fileName).toBe("Fall gala - Proposal v2.docx");
    expect(await textOf(made.blob)).toBe("PK-docx");
    expect(fetched).toEqual([DOCX_URL]);
  });

  it("PDF is the stored PDF when the version has one", async () => {
    stubFetch();
    const made = await proposalExport({ eventTitle: "Fall gala", version: 2, docx: { url: DOCX_URL }, pdf: { url: PDF_URL } }, "pdf");
    expect(await textOf(made.blob)).toBe("%PDF-stored");
    expect(fetched).toEqual([PDF_URL]);
    expect(docxToPdf).not.toHaveBeenCalled();
  });

  it("a .docx-only version is made into a PDF in the browser, with no other request", async () => {
    stubFetch();
    const made = await proposalExport({ eventTitle: "Fall gala", version: 1, docx: { url: DOCX_URL }, pdf: null }, "pdf");
    expect(made.fileName).toBe("Fall gala - Proposal v1.pdf");
    expect(await textOf(made.blob)).toBe("%PDF-made-in-browser");
    expect(docxToPdf).toHaveBeenCalledTimes(1);
    // The only network call is the file itself.
    expect(fetched).toEqual([DOCX_URL]);
  });

  // A PDF-only version downloads as its PDF and has no Word file.
  it("a PDF-only version downloads its PDF and offers no Word file", async () => {
    stubFetch();
    const made = await proposalExport({ eventTitle: "Fall gala", version: 1, docx: null, pdf: { url: PDF_URL } }, "pdf");
    expect(made.fileName).toBe("Fall gala - Proposal v1.pdf");
    expect(fetched).toEqual([PDF_URL]);
    await expect(proposalExport({ eventTitle: "Fall gala", version: 1, docx: null, pdf: { url: PDF_URL } }, "docx"))
      .rejects.toThrow("PDF only");
  });

  it("says so when the file can't be fetched", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })));
    await expect(proposalExport({ eventTitle: "Fall gala", version: 1, docx: { url: DOCX_URL }, pdf: null }, "docx"))
      .rejects.toThrow("could not be downloaded");
  });
});
