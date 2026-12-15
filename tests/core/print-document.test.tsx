import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRINT_PDF_ERROR, printPdf, usePdfPrint, usePrintDocument } from "../../src/components/print/print-document";

// Every Print button opens the browser's print dialog over the page.
// A PDF prints from a hidden frame loaded with a same-origin blob: URL (a link
// is fetched first) and never falls back to a new tab; a printout the app
// draws goes in a portal on <body> while printing. Invented values only.

const frame = () => document.querySelector<HTMLIFrameElement>("iframe.print-pdf-frame");
// jsdom doesn't load PDFs: the test gives the frame a window and fires its load.
const loadFrame = async (print: () => void) => {
  await waitFor(() => expect(frame()).not.toBeNull());
  const made = frame()!;
  Object.defineProperty(made, "contentWindow", { configurable: true, value: { focus: vi.fn(), print } });
  made.onload?.(new Event("load"));
  return made;
};

describe("printPdf", () => {
  let open: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    open = vi.spyOn(window, "open").mockReturnValue(null);
    URL.createObjectURL = vi.fn(() => "blob:http://localhost/synthetic");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("fetches a signed link and prints it from a blob: URL in a hidden frame, never a new tab", async () => {
    const pdf = new Blob(["%PDF-1.4 synthetic"], { type: "application/pdf" });
    const fetched = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(pdf, { status: 200 }));
    const print = vi.fn();
    const done = printPdf("https://storage.example.test/signed/beo.pdf?token=synthetic");
    const made = await loadFrame(print);
    await done;
    expect(fetched).toHaveBeenCalledWith("https://storage.example.test/signed/beo.pdf?token=synthetic");
    expect(made.src).toBe("blob:http://localhost/synthetic");
    expect(print).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it("prints a PDF it is given as a file without fetching", async () => {
    const fetched = vi.spyOn(globalThis, "fetch");
    const print = vi.fn();
    const done = printPdf(new Blob(["%PDF-1.4 synthetic"]));
    await loadFrame(print);
    await done;
    expect(fetched).not.toHaveBeenCalled();
    expect(print).toHaveBeenCalledTimes(1);
    // The frame reads it as a PDF even when the file had no type.
    expect((vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob).type).toBe("application/pdf");
  });

  it("rejects, removes the frame and opens nothing when the frame can't print", async () => {
    const done = printPdf(new Blob(["%PDF-1.4 synthetic"], { type: "application/pdf" }));
    await loadFrame(() => { throw new DOMException("Blocked a frame", "SecurityError"); });
    await expect(done).rejects.toThrow();
    expect(frame()).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });

  it("rejects when the link can't be downloaded", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("gone", { status: 404 }));
    await expect(printPdf("https://storage.example.test/missing.pdf")).rejects.toThrow();
    expect(frame()).toBeNull();
    expect(open).not.toHaveBeenCalled();
  });
});

function PdfButton({ source }: { source: string }) {
  const pdf = usePdfPrint();
  return (
    <>
      <button type="button" disabled={pdf.busy} onClick={() => void pdf.print(source)}>Print</button>
      <p role="alert">{pdf.error}</p>
    </>
  );
}

describe("usePdfPrint", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  it("is busy while the PDF is fetched, ignores a second press, and shows an error in the page", async () => {
    let answer!: (response: Response) => void;
    const fetched = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    render(<PdfButton source="https://storage.example.test/synthetic.pdf" />);
    const button = screen.getByRole("button", { name: "Print" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(fetched).toHaveBeenCalledTimes(1);
    await act(async () => answer(new Response("missing", { status: 404 })));
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.getByRole("alert")).toHaveTextContent(PRINT_PDF_ERROR);
  });
});

function DrawnPrint() {
  const printer = usePrintDocument();
  return (
    <>
      <button type="button" onClick={printer.print}>Print</button>
      {printer.portal(() => <p>Synthetic printout</p>, "synthetic-print")}
    </>
  );
}

describe("usePrintDocument", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.className = "";
  });

  it("draws the printout on <body>, opens the dialog, and puts the page back when it closes", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    render(<DrawnPrint />);
    expect(document.querySelector(".print-portal")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    const portal = document.querySelector("body > .print-portal.synthetic-print");
    expect(portal).toHaveTextContent("Synthetic printout");
    expect(document.body).toHaveClass("printing-document");
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(open).not.toHaveBeenCalled();
    // Printed or cancelled: the printout goes and the page is as it was.
    act(() => { window.dispatchEvent(new Event("afterprint")); });
    expect(document.querySelector(".print-portal")).toBeNull();
    expect(document.body).not.toHaveClass("printing-document");
    expect(scroll).toHaveBeenCalled();
  });
});
