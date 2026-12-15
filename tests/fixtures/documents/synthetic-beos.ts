import type { DocumentPart } from "./synthetic-documents";

// BEOs in the layouts the business's real BEO PDFs use, with invented
// names, numbers and addresses only (ADR-27): the event summary as a label |
// value table, POC and contact lines, food setup, a buffet menu, bar, a timeline
// with one untimed line, staffing and prep.
export const syntheticSummaryTableBeo: DocumentPart[] = [
  { kind: "heading", text: "BANQUET EVENT ORDER" },
  { kind: "table", widths: [150, 350], rows: [
    ["EVENT", "Sample Cedar Anniversary"],
    ["DATE", "10/17/2027"],
    ["VENUE", "88 Example Pier, Sampleport"],
    ["GUEST COUNT", "65"],
    ["SERVICE STYLE", "Buffet"],
  ] },
  { kind: "paragraph", text: "MAIN POC: Jordan Sample 555-010-0199" },
  { kind: "paragraph", text: "CONTACT: Riley Example riley@example.test" },
  { kind: "paragraph", text: "ARRIVAL: 3pm at the loading dock" },
  { kind: "heading", text: "FOOD SETUP:" },
  { kind: "paragraph", text: "Two buffet lines, chafers on risers" },
  { kind: "paragraph", text: "Dessert table by the window" },
  { kind: "heading", text: "BUFFET" },
  { kind: "paragraph", text: "Invented herb chicken" },
  { kind: "paragraph", text: "Mock roasted vegetables" },
  { kind: "paragraph", text: "Sample garden salad" },
  { kind: "heading", text: "BAR" },
  { kind: "paragraph", text: "Sample lemonade dispensers" },
  { kind: "paragraph", text: "Invented spritz station" },
  { kind: "heading", text: "TIMELINE:" },
  { kind: "paragraph", text: "3pm Arrive and load in" },
  { kind: "paragraph", text: "4:30pm Buffet set" },
  { kind: "paragraph", text: "5pm Guests arrive" },
  { kind: "paragraph", text: "6pm Dinner service" },
  { kind: "paragraph", text: "9pm Breakdown" },
  { kind: "paragraph", text: "Keep the side door clear for the band" },
  { kind: "heading", text: "STAFFING" },
  { kind: "paragraph", text: "2 Servers 5pm-11pm" },
  { kind: "paragraph", text: "1 Captain 4pm-11pm" },
  { kind: "heading", text: "PREP" },
  { kind: "paragraph", text: "Marinate chicken the day before" },
  { kind: "paragraph", text: "Cut vegetables morning of" },
  { kind: "paragraph", text: "Batch lemonade" },
];

// A two-column BEO page: "Menu for 65 guests" on the left, the timeline on the
// right, under a summary with no guest count.
export const syntheticTwoColumnBeo: DocumentPart[] = [
  { kind: "paragraph", text: "BEO Sample Garden Lunch" },
  { kind: "paragraph", text: "Client: Sampleton Group" },
  { kind: "paragraph", text: "Date: 06/12/2027" },
  { kind: "columns",
    left: [
      { kind: "heading", text: "Menu for 65 guests" },
      ...["Invented salad", "Mock flatbread", "Sample soup", "Pretend sliders", "Example fruit cups", "Sample tart"].map((text) => ({ kind: "paragraph" as const, text })),
    ],
    right: [
      { kind: "heading", text: "TIMELINE" },
      ...["10am Arrive", "11am Guests arrive", "12pm Lunch served", "2pm Breakdown"].map((text) => ({ kind: "paragraph" as const, text })),
    ] },
];
