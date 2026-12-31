import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposalVersion } from "../../shared/proposals";
import { structuredDocumentSchema, type StructuredContext } from "../../shared/structured-document";
import { queryClient } from "../../src/app/queryClient";
import * as proposalPdf from "../../src/features/sales/proposal-pdf";
import { StructuredEditor } from "../../src/features/sales/structured-editor/structured-editor";
import * as download from "../../src/features/documents/export/download";
import { proposalsApi } from "../../src/services/proposals";
import { blobOf, syntheticScanPdf } from "../fixtures/documents/synthetic-documents";
import { pdfProposal } from "../fixtures/proposals/synthetic-pdf-proposal";
import { SAMPLE_TEMPLATE, SAMPLE_VALUES } from "../fixtures/proposals/structured-sample";

// Edit on a proposal whose version is a PDF: the editor opens on what was
// read from it. The page's own PDF view is pdf.js in a browser (Playwright).
vi.mock("../../src/features/sales/proposal-pdf", { spy: true });
vi.mock("../../src/features/sales/proposal-pdf-view", () => ({
  useProposalPdf: () => ({ pdf: null, error: "", loading: false }),
  ProposalPdfView: ({ label }: { label: string }) => <div aria-label={label} role="img" />,
}));

const readLines = (await vi.importActual<typeof proposalPdf>("../../src/features/sales/proposal-pdf")).readProposalPdfLines;
const ids = { proposal: "5a5a0000-0000-4000-8000-000000000010", version: "5a5a0000-0000-4000-8000-000000000012" };
const context: StructuredContext = {
  proposalId: ids.proposal, proposalTitle: "Juniper Winter Gala", leadId: null, eventId: null, eventTitle: "Juniper Winter Gala",
  versionId: null, versionNumber: null, template: SAMPLE_TEMPLATE, values: SAMPLE_VALUES, guestCount: 45, company: "", salesperson: null, you: null, pictures: {},
  document: structuredDocumentSchema.parse({ templateId: SAMPLE_TEMPLATE.templateId, templateVersionId: SAMPLE_TEMPLATE.id, templateVersion: 1, values: SAMPLE_VALUES }),
};
const version = { id: ids.version, number: 1, current: true, structured: false, docx: null, pdf: { fileName: "Juniper.pdf", url: "https://files.example/juniper.pdf" } } as ProposalVersion;

async function open(bytes: Uint8Array) {
  vi.spyOn(download, "fetchFile").mockResolvedValue(blobOf(bytes));
  const router = createMemoryRouter([{ path: "/", element: <StructuredEditor proposalId={ids.proposal} fresh={false} userId="user-1" pdf={version} /> }]);
  render(<QueryClientProvider client={queryClient}><RouterProvider router={router} /></QueryClientProvider>);
  await waitFor(() => expect((screen.getByRole("button", { name: "Save As New Version" }) as HTMLButtonElement).disabled).toBe(false), { timeout: 5000 });
}
const totals = () => screen.queryByText(/^The PDF's total is/)?.textContent;

beforeEach(() => {
  localStorage.clear();
  vi.mocked(proposalPdf.readProposalPdfLines).mockImplementation((file) => readLines(file, pdfjs));
  vi.spyOn(proposalsApi, "newStructured").mockResolvedValue(context);
  vi.spyOn(proposalsApi, "structuredCatalog").mockResolvedValue({ menuItems: [], rentals: [], drinkPackages: [], barItems: [], drinkMenuItems: [], staff: [] });
  vi.spyOn(proposalsApi, "editLock").mockResolvedValue({ mine: true, holder: null, since: null } as never);
  vi.spyOn(proposalsApi, "releaseEditLock").mockResolvedValue(undefined as never);
  vi.spyOn(proposalsApi, "startUpload");
});
afterEach(() => { vi.restoreAllMocks(); queryClient.clear(); });

describe("the proposal editor on an imported PDF", () => {
  it("opens on what was read, says so, and saves nothing by itself", async () => {
    await open(await pdfProposal());
    expect(screen.getByText(/^Imported from Juniper\.pdf\./).textContent).toMatch(/\d+ lines were placed in the sections below\. 9 paragraphs could not be placed and are in Imported Content\. Check the prices before you send it\.$/);
    expect(within(screen.getByRole("list", { name: "Menu Items" })).getAllByRole("listitem")).toHaveLength(3);
    expect(within(screen.getByRole("region", { name: "CATERING QUOTE" })).getByText("Read From the PDF")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "THE TEAM" })).queryByText("Read From the PDF")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Text of Imported Content" }).textContent).toContain("Parking is behind the example hall.");
    expect(screen.getByRole("navigation", { name: "Proposal and Version" }).textContent).toContain("Imported from a PDF");
    expect(totals()).toBeUndefined();
    // The original opens beside it, and hides again.
    fireEvent.click(screen.getByRole("button", { name: "View Original" }));
    expect(screen.getByRole("complementary", { name: "Original PDF" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide Original" }));
    expect(screen.queryByRole("complementary", { name: "Original PDF" })).toBeNull();
    expect(proposalsApi.startUpload).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("names both totals while they differ, until the notice is dismissed", async () => {
    await open(await pdfProposal("$6,000.00"));
    expect(totals()).toBe("The PDF's total is $6,000.00, and this proposal comes to $5,244.22. Check the prices against the PDF.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(totals()).toBeUndefined();
  });

  it("drops the totals notice once a price changes, not when anything else does", async () => {
    await open(await pdfProposal("$6,000.00"));
    fireEvent.click(screen.getByRole("button", { name: "Remove Mini crab cakes" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Description for Schedule Row 1" }), { target: { value: "Load in" } });
    expect(totals()).toContain("$6,000.00");
    fireEvent.click(screen.getByRole("button", { name: "Unlock Prices in Catering quote" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Price Per Guest" }), { target: { value: "50" } });
    expect(totals()).toBeUndefined();
  });

  it("opens an empty document with a note and the PDF beside it when the PDF has no text", async () => {
    await open(await syntheticScanPdf());
    expect(screen.getByText("Nothing could be read from Juniper.pdf, so this proposal starts empty.")).toBeTruthy();
    expect(screen.getByRole("complementary", { name: "Original PDF" })).toBeTruthy();
    expect(screen.getByText("No menu items yet.")).toBeTruthy();
    expect(screen.queryByText("Read From the PDF")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Text of Imported Content" })).toBeNull();
  });
});
