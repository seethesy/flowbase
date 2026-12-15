import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { rich, templateContentSchema, type PublishedTemplate, type TemplateContent } from "../../../shared/document-template";
import { structuredDocumentSchema, type StructuredDocumentInput } from "../../../shared/structured-document";
import type { DocImage } from "../../../src/features/documents/export/doc-model";
import type { RenderInput } from "../../../src/features/documents/render/proposal-model";
import type { FontLoader } from "../../../src/features/documents/render/pdf";
import { LOGO_PNG } from "./synthetic-proposal-template";

// FLOW-516: an invented sample event for the structured proposal renderer
// (45 guests, December 5, 2026, 7pm-11pm, three schedule rows). Every name,
// number and address here is made up (ADR-27).

// The base default proposal as seeded before the house format (FLOW-835/836):
// no menu layout, page breaks or optional sections. Proposal versions made
// from it print as they always did.
export const legacyProposalContent = (): TemplateContent => templateContentSchema.parse({
  blocks: [
    {
      id: "header", kind: "locked", name: "Header", repeat: true,
      content: rich.doc(
        rich.right({ text: "{salesperson} {salespersonTitle}", bold: true }),
        rich.right({ text: "{salespersonEmail}", bold: true }),
        rich.right({ text: "{salespersonPhone}", bold: true }),
      ),
    },
    { id: "fields", kind: "fields", name: "Event details", fields: ["clientName", "phone", "email", "location", "guestCount", "date", "duration"], groupBreaks: ["email"], schedule: true },
    {
      id: "about", kind: "locked", name: "About Our Company",
      content: rich.doc(
        rich.h(2, "ABOUT OUR COMPANY", "center"),
        rich.p("Replace this with a few sentences about the business: who you are, how long you have been catering, and what makes an event with you special."),
      ),
    },
    { id: "team", kind: "team", heading: "THE TEAM" },
    { id: "catering", kind: "priced", section: "catering_quote", heading: "CATERING QUOTE", aliases: ["FOOD", "MENU"] },
    { id: "drinks", kind: "priced", section: "drinks", heading: "DRINKS" },
    { id: "staffing", kind: "priced", section: "staffing", heading: "STAFFING" },
    { id: "rentals", kind: "priced", section: "rentals", heading: "RENTALS", aliases: ["SET UP", "RENTALS"] },
    { id: "custom", kind: "custom", name: "Custom sections" },
    { id: "photos", kind: "photos", heading: "PHOTOS", maxPhotos: 12, perRow: 2 },
    {
      id: "breakdown", kind: "breakdown", heading: "ESTIMATED BREAKDOWN",
      adjustments: [
        { id: "service-fee", label: "Service fee", type: "fee", mode: "percent", amount: 20, appliesTo: "all" },
        { id: "sales-tax", label: "Sales tax", type: "tax", mode: "percent", amount: 6, appliesTo: "all" },
        { id: "meal-tax", label: "Meal tax", type: "tax", mode: "percent", amount: 4, appliesTo: ["catering_quote", "drinks", "staffing"] },
      ],
    },
    {
      id: "contract", kind: "locked", name: "Contract",
      content: rich.doc(
        rich.h(2, "CONTRACT", "center"),
        rich.p("This agreement is between the caterer and {clientName} for {eventTitle} on {date} at {location} for {guestCount} guests."),
        rich.p("Replace this with your terms: deposit, final guest count deadline, cancellation and payment schedule."),
      ),
    },
  ],
});

// FLOW-516's sample renders use the template as it was then.
export const SAMPLE_TEMPLATE: PublishedTemplate = {
  id: "5a5a0000-0000-4000-8000-000000000001",
  templateId: "5a5a0000-0000-4000-8000-000000000002",
  name: "Base default proposal",
  documentType: "proposal",
  number: 1,
  content: legacyProposalContent(),
};

export const SAMPLE_VALUES = {
  eventTitle: "Juniper Winter Gala",
  clientName: "Robin Example",
  phone: "(202) 555-0145",
  email: "robin@example.com",
  location: "12 Sample Street, Washington, DC",
  guestCount: "45",
  date: "December 5, 2026",
  duration: "4 hours",
  startTime: "7:00 PM",
  endTime: "11:00 PM",
  time: "7:00 PM – 11:00 PM",
  salesperson: "Sam Sample",
};

export const sampleDocument = (change: Partial<StructuredDocumentInput> = {}) =>
  structuredDocumentSchema.parse({
    templateId: SAMPLE_TEMPLATE.templateId,
    templateVersionId: SAMPLE_TEMPLATE.id,
    templateVersion: 1,
    values: SAMPLE_VALUES,
    schedule: [
      { id: "s1", time: "7:00pm-8:00pm", description: "Cocktail hour" },
      { id: "s2", time: "8:00pm-9:30pm", description: "Dinner service" },
      { id: "s3", time: "9:30pm-11:00pm", description: "Dessert and dancing" },
    ],
    team: [
      { id: "t1", name: "Avery Planner", title: "Event Lead", bio: "Avery has run invented events for ten made-up years." },
      { id: "t2", name: "Jordan Helper", title: "", bio: "" },
    ],
    catering: {
      perGuestCents: 4500,
      menuItems: [
        { id: "m1", name: "Mini crab cakes", group: "Appetizers" },
        { id: "m2", name: "Roasted vegetable skewers", group: "Appetizers" },
        { id: "m3", name: "Herb chicken", group: "Entrées" },
      ],
      customItems: [{ id: "c1", name: "Hot Cocoa Bar", priceCents: 25000, details: "Marshmallows and peppermint sticks" }],
    },
    drinks: [{ id: "d1", name: "Lemonade station", alcoholic: false, lines: ["Lemonade", "Iced tea"], priceCents: 18000 }],
    staffing: [{ id: "st1", position: "Server", hourlyRateCents: 3500, hours: 5, count: 3 }],
    rentals: [
      { id: "r1", item: "Round table", details: "60 in", category: "Tables", unitPriceCents: 1200, quantity: 6 },
      { id: "r2", item: "Linen", details: "White", category: "Linens", unitPriceCents: 800, quantity: 0 },
    ],
    // The template's defaults (Service fee 20%, Sales tax 6%, Meal tax 4%).
    adjustments: null,
    ...change,
  });

const image = (alt: string): DocImage => ({ kind: "image", data: LOGO_PNG, type: "png", width: 400, height: 100, alt });

export const sampleInput = (change: Partial<StructuredDocumentInput> = {}, images = true): RenderInput => ({
  template: SAMPLE_TEMPLATE,
  document: sampleDocument(change),
  values: SAMPLE_VALUES,
  title: SAMPLE_VALUES.eventTitle,
  guestCount: 45,
  salesperson: { name: "Sam Sample", title: "Event Designer", email: "sam@example.com", phone: "(202) 555-0100" },
  images: images ? { logo: image("Logo"), watermark: image("Watermark"), photos: new Map() } : {},
});

// The app's Playfair Display files, read from node_modules.
const files: Record<string, string> = {
  regular: "playfair-display-latin-400-normal.woff",
  italic: "playfair-display-latin-400-italic.woff",
  bold: "playfair-display-latin-700-normal.woff",
  boldItalic: "playfair-display-latin-700-italic.woff",
};
export const nodeFonts: FontLoader = async (_family, style) =>
  new Uint8Array(readFileSync(resolve(process.cwd(), "node_modules/@fontsource/playfair-display/files", files[style])));
