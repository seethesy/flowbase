// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { importLeadInputSchema, newLeadProblem, outcomesCsv, type NewLeadDraft } from "../../shared/import-file-match";
import { beoImportInputSchema, extractBeo } from "../../shared/beo-import";
import { parseProposalPdf, readProposalPdf } from "../../src/features/sales/proposal-pdf";
import { extractProposalTemplate } from "../../src/features/sales/proposal-template-rules";
import { leadFromBeo, leadFromProposal } from "../../src/features/settings/file-imports";
import { blobOf, syntheticPdf } from "../fixtures/documents/synthetic-documents";
import { syntheticBulletedProposal } from "../fixtures/documents/synthetic-proposals";
import { syntheticSummaryTableBeo } from "../fixtures/documents/synthetic-beos";

// An unmatched proposal or BEO file defaults to Create new lead, its
// details read from the file; a row needs a title and a date. Synthetic files only.
const lead = (patch: Partial<NewLeadDraft> = {}): NewLeadDraft => ({
  title: "Sample Winter Holiday Party", client: "", phone: "", email: "", date: "2026-12-05",
  startTime: "", endTime: "", guests: "", address: "", eventType: "", ...patch,
});

describe("a new lead from a file", () => {
  it("fills a PDF-only proposal's new lead from what the file says", async () => {
    const blocks = await parseProposalPdf(blobOf(await syntheticPdf(syntheticBulletedProposal("•"))), pdfjs);
    const mapping = extractProposalTemplate(blocks, "00000000-0000-4000-8000-000000000511", { uploadedAt: "2026-11-20T12:00:00Z" });
    expect(leadFromProposal(mapping, "", blocks)).toEqual({
      title: "SAMPLE WINTER HOLIDAY PARTY", client: "Morgan Testwell", phone: "(555) 010-0147", email: "morgan@example.test",
      date: "2026-12-05", startTime: "19:00", endTime: "23:00", guests: "45", address: "250 Sample Boulevard, Testburg", eventType: "Holiday Party",
    });
    // The file name's title wins, as today.
    expect(leadFromProposal(mapping, "Testwell Holiday Party", blocks).title).toBe("Testwell Holiday Party");
  });

  it("fills a BEO's new lead from its summary, without taking its contacts as the client", async () => {
    const draft = extractBeo((await parseProposalPdf(blobOf(await syntheticPdf(syntheticSummaryTableBeo)), pdfjs)));
    expect(leadFromBeo(draft, "cedar")).toMatchObject({
      title: "Sample Cedar Anniversary", date: "2027-10-17", guests: "65", address: "88 Example Pier, Sampleport", eventType: "Buffet",
      client: "", phone: "", email: "", startTime: "15:00",
    });
  });

  it("needs a title and a date before Confirm", () => {
    expect(newLeadProblem(lead())).toBe("");
    expect(newLeadProblem(lead({ date: "" }))).toBe("The new lead needs a date.");
    expect(newLeadProblem(lead({ title: " ", date: "" }))).toBe("The new lead needs a title and a date.");
    expect(importLeadInputSchema.safeParse({ title: "Sample", date: "2026-12-05", status: "closed" }).success).toBe(true);
    expect(importLeadInputSchema.safeParse({ title: "Sample", status: "closed" }).success).toBe(false);
    expect(importLeadInputSchema.safeParse({ title: "", date: "2026-12-05", status: "closed" }).success).toBe(false);
  });

  it("tells a signed PDF by its DocuSign envelope id", async () => {
    const signed = await readProposalPdf(blobOf(await syntheticPdf([{ kind: "paragraph", text: "DocuSign Envelope ID: 0000-SAMPLE" }, { kind: "paragraph", text: "Body" }])), pdfjs);
    expect(signed).toMatchObject({ envelope: true, blocks: [{ text: "Body" }] });
    expect((await readProposalPdf(blobOf(await syntheticPdf([{ kind: "paragraph", text: "Body" }])), pdfjs)).envelope).toBe(false);
  });

  it("creates a BEO's event in Preparation with its client", () => {
    const base = { fileName: "beo.pdf", newEvent: { title: "Sample", date: "2027-10-17", startTime: "15:00" } };
    expect(beoImportInputSchema.parse(base).newEvent?.status).toBe("preparation");
    expect(beoImportInputSchema.parse({ ...base, newEvent: { ...base.newEvent, status: "preparation", client: { name: "Sample Client" } } }).newEvent)
      .toMatchObject({ status: "preparation", client: { name: "Sample Client", phone: "", email: "" } });
    // No other status: a lead's statuses aren't an event's.
    expect(beoImportInputSchema.safeParse({ ...base, newEvent: { ...base.newEvent, status: "closed" } }).success).toBe(false);
  });

  it("lists a created lead in the summary CSV", () => {
    expect(outcomesCsv([{ file: "sample.pdf", event: "Sample Party", outcome: "created_lead", detail: "" }]))
      .toBe("File,Event,Outcome,Detail\r\nsample.pdf,Sample Party,Created lead,");
  });
});
