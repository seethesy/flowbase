// @vitest-environment node
import { PDFDocument, StandardFonts } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { connectRecordId, movesForward, signingRefusal, signingRefusals, statusOfEvent } from "../../shared/signatures";
import { readyToSign } from "../../src/features/sales/signature-pdf";
import { blobOf } from "../fixtures/documents/synthetic-documents";

const envelope = "3F1B2C4D-0000-4000-8000-000000000001";

describe("the envelope's status", () => {
  it.each([
    ["envelope-sent", "sent"], ["envelope-delivered", "delivered"], ["envelope-completed", "completed"],
    ["envelope-declined", "declined"], ["envelope-voided", "voided"],
    ["recipient-completed", undefined], ["constructor", undefined],
  ])("reads %s as %s", (event, status) => expect(statusOfEvent(event)).toBe(status));

  it("only moves forward, and a finished one stays", () => {
    expect(movesForward("sending", "sent")).toBe(true);
    // DocuSign sent it after all.
    expect(movesForward("failed", "sent")).toBe(true);
    expect(movesForward("sent", "completed")).toBe(true);
    expect(movesForward("delivered", "sent")).toBe(false);
    expect(movesForward("sent", "sent")).toBe(false);
    expect(movesForward("completed", "voided")).toBe(false);
    expect(movesForward("declined", "completed")).toBe(false);
  });

  it("names a message by its envelope and event", () => {
    expect(connectRecordId({ event: "envelope-sent", data: { envelopeId: envelope } })).toBe(`${envelope.toLowerCase()}:envelope-sent`);
    expect(connectRecordId({ event: "envelope-sent", data: {} })).toBeUndefined();
    expect(connectRecordId("envelope-sent")).toBeUndefined();
  });
});

describe("when a proposal can be sent", () => {
  const state = { leadLost: false, active: true, currentVersionId: "v2", requests: [] as { versionId: string; status: "sent" | "completed" | "declined" }[] };
  it.each([
    ["now", {}, null],
    ["again after it was declined", { requests: [{ versionId: "v2", status: "declined" as const }] }, null],
    ["while an older version is out", { requests: [{ versionId: "v1", status: "sent" as const }] }, null],
    ["not for a Lost lead", { leadLost: true }, signingRefusals.lost],
    ["not without a version", { currentVersionId: null }, signingRefusals.version],
    ["not when another proposal is active", { active: false }, signingRefusals.active],
    ["not while this version is out", { requests: [{ versionId: "v2", status: "sent" as const }] }, signingRefusals.out],
    ["not once this version is signed", { requests: [{ versionId: "v2", status: "completed" as const }] }, signingRefusals.signed],
  ])("%s", (_label, change, refusal) => expect(signingRefusal({ ...state, ...change })).toBe(refusal));
});

describe("where the client signs", () => {
  const pdf = async (pages: { text: string; x: number; y: number }[][]) => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const lines of pages) {
      const page = doc.addPage([612, 792]);
      for (const { text, ...at } of lines) page.drawText(text, { ...at, size: 10, font });
    }
    return { file: blobOf(await doc.save()), font };
  };
  const line = (label: string) => `${label} ${"_".repeat(32)}   Date ${"_".repeat(14)}`;
  const pageCount = async (file: Blob) => (await PDFDocument.load(await file.arrayBuffer())).getPageCount();

  it("is the document's last client signature line, never the company's", async () => {
    const { file, font } = await pdf([
      [{ text: line("Client signature"), x: 72, y: 500 }],
      [{ text: line("Client signature"), x: 72, y: 300 }, { text: line("Company signature"), x: 72, y: 240 }],
    ]);
    const ready = await readyToSign(file, pdfjs);
    expect(ready.file).toBe(file);
    const { signature, date } = ready.fields;
    expect(signature.page).toBe(2);
    expect(date.page).toBe(2);
    // On the underscores, over the line's baseline (492 points from the top).
    expect(signature.x).toBeGreaterThan(80);
    expect(signature.x).toBeLessThan(72 + font.widthOfTextAtSize("Client signature ____", 10));
    expect(signature.y).toBe(492 - 32);
    expect(date.x).toBeGreaterThan(signature.x + 150);
    expect(date.y).toBe(492 - 12);
  });

  it("is a page of its own at the end of a document without one", async () => {
    const { file } = await pdf([[{ text: "Dinner for 120", x: 72, y: 700 }]]);
    const ready = await readyToSign(file, pdfjs);
    expect(await pageCount(ready.file)).toBe(2);
    expect(ready.fields.signature.page).toBe(2);
    expect(ready.fields.date.x).toBeGreaterThan(ready.fields.signature.x);
  });

  it("says so when the PDF can't be read", async () => {
    await expect(readyToSign(blobOf(new TextEncoder().encode("not a pdf")), pdfjs)).rejects.toThrow("can't be read");
  });
});
