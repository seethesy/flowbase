import type { DocumentPart } from "./synthetic-documents";

// A proposal in the bulleted header layout most of the business's
// signed proposals use (`➢ Label: value`, then SCHEDULE, CATERING QUOTE, drinks,
// a rentals catalog table, staffing and an estimated breakdown), with invented
// names, contacts and amounts only (ADR-27). `bullet` swaps the ➢ for a PDF
// fixture (the standard PDF fonts can't draw ➢).
const rentalCatalog = (): string[][] => {
  const names = ["Folding chairs", "Chiavari chairs", "Round tables", "Banquet tables", "Cocktail tables", "Linen tablecloths",
    "Linen napkins", "Chafing dishes", "Serving utensils", "Charger plates", "Dinner plates", "Salad plates", "Dessert plates",
    "Flatware sets", "Wine glasses", "Water goblets", "Champagne flutes", "Coffee urns", "Beverage dispensers", "Ice bins",
    "Bar backdrop", "Market lights", "Uplights", "Dance floor", "Lounge set", "Cake stand"];
  const ordered: Record<string, string> = { "Chiavari chairs": "45", "Round tables": "6", "Linen napkins": "45", "Chafing dishes": "4" };
  return [["Item", "Price", "Qty"], ...names.map((name, index) => [name, `$${(index + 2) * 3}.00`, ordered[name] ?? ""])];
};

export const syntheticBulletedProposal = (bullet = "➢"): DocumentPart[] => [
  { kind: "heading", text: "SAMPLE WINTER HOLIDAY PARTY" },
  ...[
    "Client: Morgan Testwell",
    "Phone: 555-010-0147",
    "Email: morgan@example.test",
    "Venue/Location: 250 Sample Boulevard, Testburg",
    "# of Guests: 45",
    "Date: Dec 5, 2026",
    "Duration: 7pm-11pm",
  ].map((text) => ({ kind: "paragraph" as const, text: `${bullet} ${text}` })),
  { kind: "heading", text: "SCHEDULE" },
  { kind: "paragraph", text: "6pm-7pm Setup and load in" },
  { kind: "paragraph", text: "7pm-11pm Party and buffet service" },
  { kind: "paragraph", text: "11pm-12am Breakdown" },
  { kind: "heading", text: "CATERING QUOTE" },
  { kind: "paragraph", text: "$45 per guest" },
  { kind: "paragraph", text: "Appetizers" },
  ...["Invented bruschetta", "Sample meatballs", "Mock spring rolls"].map((text) => ({ kind: "paragraph" as const, text })),
  { kind: "paragraph", text: "Dinner" },
  ...["Pretend herb chicken", "Example pasta primavera", "Sample roasted vegetables"].map((text) => ({ kind: "paragraph" as const, text })),
  { kind: "paragraph", text: "Dessert" },
  ...["Invented cookie platter", "Mock fruit tart"].map((text) => ({ kind: "paragraph" as const, text })),
  { kind: "heading", text: "NON-ALCOHOLIC DRINKS" },
  { kind: "paragraph", text: "Sparkling cider" },
  { kind: "paragraph", text: "Infused water station" },
  { kind: "heading", text: "ALCOHOL PACKAGE" },
  { kind: "paragraph", text: "House red and white wine" },
  { kind: "paragraph", text: "Two signature cocktails" },
  { kind: "paragraph", text: "Domestic beer" },
  { kind: "heading", text: "RENTAL ITEMS" },
  { kind: "table", rows: rentalCatalog(), widths: [260, 120, 120] },
  { kind: "heading", text: "STAFFING" },
  { kind: "table", rows: [["Position", "#", "Hours", "Rate"], ["Server", "3", "5", "$35/hr"], ["Bartender", "1", "5", "$40/hr"]], widths: [200, 100, 100, 100] },
  { kind: "heading", text: "ESTIMATED BREAKDOWN" },
  { kind: "table", widths: [300, 200], rows: [
    ["Food", "$2,025.00"],
    ["Drinks", "$900.00"],
    ["Rentals", "$3,300.00"],
    ["Staffing", "$725.00"],
    ["Service Fee (20%)", "$1,390.00"],
    ["Discount", "-$200.00"],
    ["Sales Tax (6%)", "$430.20"],
    ["Meal Tax (4%)", "$200.10"],
    ["Total Cost", "$8,770.30"],
  ] },
  { kind: "paragraph", text: "Deposit paid: $2,000.00" },
];

// The "Prepared For" layout as a short document, for the Word/PDF parity check.
export const syntheticPreparedForProposal: DocumentPart[] = [
  { kind: "paragraph", text: "Prepared For: Avery Sample & Jordan Example" },
  { kind: "paragraph", text: "Contacts: (555) 010-0100 couple@example.test" },
  { kind: "paragraph", text: "Date of Event: 09/12/2026" },
  { kind: "paragraph", text: "Event Location: 400 Sample Avenue, Testville" },
  { kind: "paragraph", text: "# of Guests: 80 guests" },
  { kind: "paragraph", text: "Event Duration: 5pm-11pm" },
  { kind: "heading", text: "MENU" },
  { kind: "paragraph", text: "Herb Roasted Chicken Skewers" },
  { kind: "paragraph", text: "Garden Noodle Cups" },
  { kind: "heading", text: "RENTALS" },
  { kind: "table", rows: [["Rental Item", "Details:", "Cost per Unit/Set:", "Quantity:", "Total:"], ["Folding Chairs", "white", "$5.00", "80", "$400.00"], ["Round Tables", "guest tables", "$15.00", "10", "$150.00"]] },
];
