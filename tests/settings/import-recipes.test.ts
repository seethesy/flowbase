import { describe, expect, it } from "vitest";
import {
  choiceValue,
  duplicateChoiceKey,
  importedAllergenNote,
  importedOtherCategories,
  importedRecipeName,
  ingredientChoiceKey,
  mapAllergens,
  parseMethod,
  parseRecipeRow,
  recipeExternalKey,
  recipeImportFields,
  splitIngredients,
  withoutImportedLines,
  type RecipeImportRow,
} from "../../shared/import-recipes";
import { applyTransformsWithNotes, autoMap, headingIndex, mapRows } from "../../shared/imports";
import { parseCsv } from "../../src/services/import-files";
import { recipeBookCsv } from "../fixtures/recipe-book";

// The Recipes importer's row parsing, run the way the Imports screen
// runs it, on a synthetic Menu tab (ADR-27).
const sheet = parseCsv(recipeBookCsv);
const mapping = autoMap(sheet[headingIndex(sheet)], recipeImportFields);
const transformed = applyTransformsWithNotes(mapRows(sheet, mapping), [{ type: "recipe_rows" }]);
const valuesAt = (rowNumber: number) => {
  const row = transformed.rows.find((candidate) => candidate.rowNumber === rowNumber);
  if (!row) throw new Error(`Row ${rowNumber} was dropped.`);
  return row.values;
};
const at = (rowNumber: number, choices: Record<string, string> = {}): RecipeImportRow => {
  const values = { ...valuesAt(rowNumber), ...Object.fromEntries(Object.entries(choices).map(([key, value]) => [`choice:${key}`, value])) };
  const result = parseRecipeRow(values);
  if (!("row" in result)) throw new Error(`Row ${rowNumber}: ${result.errors.join(" ")}`);
  return result.row;
};

describe("splitting the ingredients list", () => {
  it("splits on commas outside brackets and keeps the bracket as the line's note", () => {
    expect(splitIngredients("chicken thigh, mushroom duxelles (mushroom, shallot, thyme, butter), salt")).toEqual([
      { name: "chicken thigh", note: "" },
      { name: "mushroom duxelles", note: "mushroom, shallot, thyme, butter" },
      { name: "salt", note: "" },
    ]);
    expect(splitIngredients(" aioli (egg yolk, oil) ,, basil\nlemon ")).toEqual([
      { name: "aioli", note: "egg yolk, oil" },
      { name: "basil", note: "" },
      { name: "lemon", note: "" },
    ]);
    expect(splitIngredients("")).toEqual([]);
  });
});

describe("allergens", () => {
  it("maps Dairy to Milk and Gluten to Wheat, the rest by name, None to nothing", () => {
    expect(mapAllergens("Dairy, Gluten, Egg, Tree Nuts, Peanuts, Shellfish, Fish, Soy, Sesame").tags)
      .toEqual(["Milk", "Wheat", "Eggs", "Tree Nuts", "Peanuts", "Shellfish", "Fish", "Soy", "Sesame"]);
    expect(mapAllergens("None (top 9)")).toEqual({ tags: [], notes: [], unmapped: [] });
  });

  it("still sets the tag for a condition, and keeps the condition as a note", () => {
    expect(mapAllergens("Gluten (if flour tortillas), Fish (Worcestershire)")).toEqual({
      tags: ["Wheat", "Fish"],
      notes: ["Gluten (if flour tortillas)", "Fish (Worcestershire)"],
      unmapped: [],
    });
  });

  it("lists values that map to no tag", () => {
    expect(mapAllergens("Dairy, Mustard, Celery (stalks)").unmapped).toEqual(["Mustard", "Celery (stalks)"]);
  });
});

describe("the method", () => {
  it("makes numbered lines steps and an unnumbered last line the finishing note", () => {
    expect(parseMethod("1. Season the chicken\n2) Sear and\nroast\n3 - Rest\ngarnish with microgreens")).toEqual({
      steps: ["Season the chicken", "Sear and roast", "Rest"],
      finishingNote: "garnish with microgreens",
    });
    expect(parseMethod("")).toEqual({ steps: [], finishingNote: "" });
    expect(parseMethod("Mix\nServe")).toEqual({ steps: ["Mix", "Serve"], finishingNote: "" });
  });
});

describe("a dry run of the synthetic Menu tab", () => {
  it("maps the named columns and reads the unheaded column G as the method", () => {
    expect(mapping).toMatchObject({ category: 0, subcategory: 1, name: 3, ingredients: 4, allergens: 5, method: null });
    expect(at(5)).toMatchObject({ steps: ["Season the chicken", "Sear and roast"], finishingNote: "garnish with microgreens" });
  });

  it("lists every dish with its category, ingredient lines and allergens, skipping the dots-only row", () => {
    expect(transformed.rows.map((row) => row.rowNumber)).toEqual([2, 3, 5, 6, 7, 8, 9, 10, 11]);
    expect(transformed.notes).toEqual([{ rowNumber: 4, text: "No item name: skipped." }]);
    for (const row of transformed.rows) expect("row" in parseRecipeRow(row.values)).toBe(true);
    expect(at(2)).toMatchObject({
      name: "Sample Fig Crostini",
      category: "Appetizers",
      subcategory: "Crostini",
      lines: [{ name: "baguette", note: "" }, { name: "fig jam", note: "" }, { name: "goat cheese", note: "" }, { name: "aioli", note: "egg yolk, oil" }],
      allergens: ["Milk", "Wheat", "Eggs"],
      duplicate: null,
    });
    // Filled down, and trimmed.
    expect(at(3)).toMatchObject({ category: "Appetizers", subcategory: "Skewers" });
    expect(at(10)).toMatchObject({ name: "Invented Garden Salad", subcategory: "Vegetarian", allergens: [] });
    expect(at(11).unmappedAllergens).toEqual(["Mustard"]);
    // The subcategory and allergen note are fields of their own.
    expect(at(5)).toMatchObject({ subcategory: "Proteins" });
    expect(importedAllergenNote(at(5))).toBe("Fish (Worcestershire)");
    expect(importedOtherCategories(at(5))).toEqual([]);
  });

  it("a repeated name with the same ingredients is one dish listed under both categories", () => {
    const [first, second] = [at(6), at(7)];
    expect(first.duplicate).toMatchObject({ first: true, sameIngredients: true, rows: "6, 7", otherCategories: "Sides › Pasta" });
    // The second row writes the first row's dish, so a re-run changes nothing.
    expect(second).toMatchObject({ name: "Sample Baked Ziti", category: "Entrées", subcategory: "Pasta" });
    expect(recipeExternalKey(first)).toBe(recipeExternalKey(second));
    // The dish is listed under every menu category.
    expect(importedOtherCategories(second)).toEqual(importedOtherCategories(first));
    expect(importedOtherCategories(first)).toEqual([{ category: "Sides", subcategory: "Pasta" }]);
    expect(importedAllergenNote(first)).toBe("Gluten (if regular pasta)");
  });

  it("with different ingredients they are two dishes, the second named for its category, unless the review merges them", () => {
    const [first, second] = [at(8), at(9)];
    expect(first.duplicate).toMatchObject({ sameIngredients: false });
    expect(importedRecipeName(first)).toBe("Example Penne");
    expect(importedRecipeName(second)).toBe("Example Penne (Sides)");
    expect(recipeExternalKey(second)).not.toBe(recipeExternalKey(first));
    expect(second.lines.map((line) => line.name)).toEqual(["penne", "pesto"]);
    // Decided per pair in the review.
    const merged = at(9, { [duplicateChoiceKey("Example Penne")]: "merge" });
    expect(importedRecipeName(merged)).toBe("Example Penne");
    expect(recipeExternalKey(merged)).toBe(recipeExternalKey(first));
    expect(merged.lines.map((line) => line.name)).toEqual(["penne", "vodka sauce"]);
  });

  it("carries the review's ingredient choices with the row", () => {
    const row = at(2, { [ingredientChoiceKey("Fig Jam")]: "new" });
    expect(row.ingredientChoices).toEqual({ "fig jam": "new" });
    expect(choiceValue({ "choice:ingredient:basil": "x" }, ingredientChoiceKey("Basil"))).toBe("x");
  });

  it("reports a row with no category or name", () => {
    expect(parseRecipeRow({ name: "", category: "" })).toEqual({ errors: ["Item Name is required.", "Category is required."] });
  });
});

// Earlier imports wrote these lines into the description; they move to
// their own fields and anything else typed there stays.
describe("withoutImportedLines", () => {
  it("drops the stopgap lines and keeps the rest", () => {
    expect(withoutImportedLines("Subcategory: Pasta\nAlso on the menu under: Sides › Pasta\nAllergen note: Gluten (if regular pasta)")).toBe("");
    expect(withoutImportedLines("Served warm.\nSubcategory: Pasta")).toBe("Served warm.");
    expect(withoutImportedLines("Served warm.")).toBe("Served warm.");
  });
});
