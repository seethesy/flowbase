import { syntheticPdf, type DocumentPart } from "../documents/synthetic-documents";

// An imported PDF proposal for the invented event in structured-sample.ts
// (Juniper Winter Gala, 45 guests, December 5, 2026), for turning a PDF into
// the proposal editor's document. Its lines add up to PDF_LINES_CENTS; the
// total it prints is the caller's. Invented values only (ADR-27).
export const PDF_LINES_CENTS = 524_422;
export const PDF_PAGE_HEADER = "Sample Kitchen Co. proposal for the winter season";

// The paragraphs no section takes, in order, as the PDF wraps them.
export const PDF_LOOSE_LINES = [
  "We are delighted to plan this invented evening with you.",
  "OUR PROMISE",
  "Every sample dish is cooked on the day, and a planner stays with you from the first",
  "call to the last dance.",
  "Parking is behind the example hall.",
  "Deposit paid: $1,000.00",
  "A made-up deposit of 25% holds the date.",
  "The final guest count is due fourteen days before the event.",
];

const lines = (...texts: string[]): DocumentPart[] => texts.map((text) => ({ kind: "paragraph", text }));

export const pdfProposalParts = (total = "$5,244.22"): DocumentPart[] => [
  { kind: "heading", text: "JUNIPER WINTER GALA" },
  ...lines("Client: Robin Example", "Phone: 202-555-0145", "Email: robin@example.com", "Location: 12 Sample Street, Washington, DC", "# of Guests: 45", "Date: Dec 5, 2026", "Duration: 7pm-11pm"),
  ...lines(PDF_LOOSE_LINES[0]),
  { kind: "heading", text: "SCHEDULE" },
  ...lines("6pm-7pm Setup and load in", "7pm-11pm Party and buffet service"),
  { kind: "heading", text: "CATERING QUOTE" },
  ...lines("$45 per guest", "Appetizers", "Mini crab cakes", "Mock spring rolls (vegan)", "Entrees", "Pretend herb chicken", "Hot cocoa bar with marshmallows $250.00"),
  { kind: "heading", text: "NON-ALCOHOLIC DRINKS" },
  ...lines("Sparkling cider", "Infused water station"),
  { kind: "heading", text: "ALCOHOL PACKAGE" },
  ...lines("House red and white wine", "Two signature cocktails"),
  { kind: "pageBreak" },
  { kind: "heading", text: "STAFFING" },
  { kind: "table", rows: [["Position", "#", "Hours", "Rate"], ["Server", "3", "5", "$35/hr"], ["Bartender", "1", "5", "$40/hr"]], widths: [200, 100, 100, 100] },
  { kind: "heading", text: "RENTAL ITEMS" },
  { kind: "table", rows: [["Item", "Details", "Price", "Qty", "Total"], ["Chiavari chairs", "gold", "$5.00", "45", "$225.00"], ["Round tables", "60 in", "$12.00", "6", "$72.00"], ["Folding chairs", "white", "$3.00", "", ""]], widths: [150, 90, 80, 80, 80] },
  { kind: "heading", text: PDF_LOOSE_LINES[1] },
  ...lines(...PDF_LOOSE_LINES.slice(2, 5)),
  { kind: "heading", text: "ESTIMATED BREAKDOWN" },
  { kind: "table", widths: [300, 200], rows: [
    ["Food", "$2,275.00"], ["Drinks", "$900.00"], ["Rentals", "$297.00"], ["Staffing", "$725.00"],
    ["Service Fee (20%)", "$839.40"], ["Discount", "-$200.00"], ["Sales Tax (6%)", "$251.82"], ["Meal Tax (4%)", "$156.00"],
    ["Total Cost", total],
  ] },
  ...lines(PDF_LOOSE_LINES[5]),
  { kind: "heading", text: "CONTRACT" },
  ...lines(PDF_LOOSE_LINES[6], PDF_LOOSE_LINES[7]),
];

export const pdfProposal = (total?: string) => syntheticPdf(pdfProposalParts(total), { furniture: PDF_PAGE_HEADER });
