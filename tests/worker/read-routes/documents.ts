import { structuredDocumentSchema, type StructuredDocument } from "../../../shared/structured-document";
import { list, madeUpId } from "./stand-in-db";

// A proposal's or a BEO's document with as many lines in each part as there are
// rows, up to what the part holds.
export function madeUpDocument(rows: number, documentType: "proposal" | "beo"): StructuredDocument {
  const some = <T>(most: number, make: (index: number) => T) => list(Math.min(rows, most), make);
  return structuredDocumentSchema.parse({
    documentType, templateId: madeUpId(0), templateVersionId: madeUpId(0), templateVersion: 1,
    schedule: some(50, (n) => ({ id: `time-${n}`, time: "18:00", description: `Step ${n}` })),
    photos: some(60, (n) => ({ id: `photo-${n}`, attachmentId: madeUpId(n) })),
    team: some(30, (n) => ({ id: `person-${n}`, userId: madeUpId(n), name: `Person ${n}` })),
    catering: { menuItems: some(300, (n) => ({ id: `dish-${n}`, recipeId: madeUpId(n), name: `Dish ${n}` })) },
    drinks: some(50, (n) => ({ id: `drinks-${n}`, name: `Drinks ${n}`, priceCents: 100, packageId: madeUpId(n) })),
    staffing: some(100, (n) => ({ id: `role-${n}`, position: `Position ${n}`, hourlyRateCents: 100, hours: 1, count: 1 })),
    rentals: some(300, (n) => ({ id: `rental-${n}`, itemId: madeUpId(n), item: `Item ${n}`, unitPriceCents: 100, quantity: 1 })),
    fees: some(50, (n) => ({ id: `fee-${n}`, name: `Fee ${n}`, amountCents: 100 })),
    beo: documentType === "beo" ? { fromEvent: true, timeline: some(100, (n) => ({ id: `row-${n}` })) } : null,
  });
}
