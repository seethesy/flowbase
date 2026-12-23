import { afterEach, describe, expect, it, vi } from "vitest";
import { beoFileName, proposalFileName, safeFileName } from "../../src/features/documents/export/file-names";

// Download names, and the PDF of a proposal version, which fetches only the stored
// file (no paid or server-side conversion).

vi.mock("../../src/features/documents/export/html-pdf", () => ({
  docxToPdf: vi.fn(async () => new Blob(["%PDF-made-in-browser"], { type: "application/pdf" })),
}));
const { proposalPdf } = await import("../../src/features/sales/proposal-pdf-view");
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

describe("a proposal version's PDF", () => {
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

  it("is the stored PDF when the version has one", async () => {
    stubFetch();
    expect(await textOf(await proposalPdf({ docx: { url: DOCX_URL }, pdf: { url: PDF_URL } } as never))).toBe("%PDF-stored");
    expect(fetched).toEqual([PDF_URL]);
    expect(docxToPdf).not.toHaveBeenCalled();
  });

  it("is made in the browser from the Word file, with no other request", async () => {
    stubFetch();
    const { signal } = new AbortController();
    expect(await textOf(await proposalPdf({ docx: { url: DOCX_URL }, pdf: null } as never, signal))).toBe("%PDF-made-in-browser");
    // It stops when the page is left.
    expect(docxToPdf).toHaveBeenCalledExactlyOnceWith(expect.anything(), { signal });
    // The only network call is the file itself.
    expect(fetched).toEqual([DOCX_URL]);
  });

  it("says so when the file can't be fetched", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 403 })));
    await expect(proposalPdf({ docx: { url: DOCX_URL }, pdf: null } as never)).rejects.toThrow("could not be downloaded");
  });

  it("says nothing of a download that was called off", async () => {
    const stop = new AbortController();
    vi.stubGlobal("fetch", vi.fn(async () => { stop.abort(); throw stop.signal.reason; }));
    await expect(proposalPdf({ docx: { url: DOCX_URL }, pdf: null } as never, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
