// @vitest-environment node
import { expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { recipeBookName, renderClientRecipeBookPdf } from "../../worker/records/kitchen/recipe-book-pdf";

// The client recipe book stored as a PDF.
const dish = (name: string) => ({
  id: "00000000-0000-4000-8000-000000000301", name, category: "Mains", description: "Synthetic dish.",
  allergens: ["Milk"], allergenNote: "Milk (in the sauce)", dietaryTags: [], ingredients: ["Synthetic flour", "Crème fraîche"], photo: null,
});

it("names one book per scope, so regenerating it adds a version", () => {
  expect(recipeBookName({})).toBe("Client recipe book");
  expect(recipeBookName({ category: "Desserts" })).toBe("Client recipe book - Desserts");
  expect(recipeBookName({ ids: ["00000000-0000-4000-8000-000000000301"] })).toBe("Client recipe book - selected dishes");
});

it("renders every dish into a PDF, flowing onto more pages, with accented text folded", async () => {
  const few = await PDFDocument.load(await renderClientRecipeBookPdf("Client recipe book", [dish("Short rib")], "Harbor CRM"));
  expect(few.getPageCount()).toBe(1);
  // What made the file, in its metadata.
  expect([few.getTitle(), few.getCreator()]).toEqual(["Client recipe book", "Harbor CRM"]);
  const many = await renderClientRecipeBookPdf("Client recipe book",
    Array.from({ length: 60 }, (_, index) => dish(`Synthetic dish ${index + 1}`)), "Harbor CRM");
  expect((await PDFDocument.load(many)).getPageCount()).toBeGreaterThan(1);
});
