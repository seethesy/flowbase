import type { ImportField, ImportRow } from "./imports";
import type { ImportNote } from "./import-inventory";
import { allergenLabels } from "./inventory";
import { piecesPerGuestOf, piecesPerGuestProblem } from "./pieces";

// Row parsing for the Recipes importer: the recipe book's Menu tab,
// one dish per row. Pure, so the browser, the Worker and the tests share it.
// Flowbase is public (ADR-27): nothing here or in the tests holds a dish of the
// real sheet.
//
// Columns: Category, Subcategory, (C: dots only, ignored), Item Name,
// Ingredients, Allergens, (G: a numbered method for a few dishes; its heading is
// blank, so the row rules read column G when no column is mapped to Method).

export const recipeImportFields: ImportField[] = [
  { key: "category", label: "Category", required: true, aliases: ["Menu Category", "Course"] },
  { key: "subcategory", label: "Subcategory", required: false, aliases: ["Sub Category", "Sub-category"] },
  { key: "name", label: "Item Name", required: true, aliases: ["Item", "Dish", "Dish Name", "Name"] },
  { key: "ingredients", label: "Ingredients", required: false, aliases: ["Ingredient List"] },
  { key: "allergens", label: "Allergens", required: false, aliases: ["Allergen"] },
  { key: "method", label: "Method", required: false, aliases: ["Steps", "Instructions", "Directions"] },
  { key: "piecesPerGuest", label: "Pieces per Guest", required: false, aliases: ["Pieces per Person", "Pieces"] },
];
// Column G, 0-based.
const METHOD_COLUMN = 6;

const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
export const normalName = (value: string) =>
  value.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").trim();

// ---- Ingredients ----

export type IngredientLine = { name: string; note: string };

// Splits on commas outside brackets; "mushroom duxelles (mushroom, shallot,
// thyme, butter)" stays one line whose note is the bracketed text. Lines have no
// quantity.
export function splitIngredients(text: string): IngredientLine[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text.replace(/\r?\n/g, ", ")) {
    if (char === "(" || char === "[") depth += 1;
    if ((char === ")" || char === "]") && depth > 0) depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  return parts.map(clean).filter(Boolean).map((part) => {
    const open = part.search(/[([]/);
    if (open <= 0) return { name: part.replace(/[)\]]/g, "").trim(), note: "" };
    const name = clean(part.slice(0, open));
    const note = clean(part.slice(open + 1).replace(/[)\]]\s*$/, ""));
    return { name, note };
  }).filter((line) => line.name);
}

// ---- Allergens ----

// Dairy → Milk, Gluten → Wheat, the rest by name; "None (top 9)" → none. A
// bracketed condition still sets the tag (over-warning is safer), and the value
// is kept in the dish's allergen note.
const allergenAliases: Record<string, string> = {
  dairy: allergenLabels.milk,
  milk: allergenLabels.milk,
  gluten: allergenLabels.wheat,
  wheat: allergenLabels.wheat,
  egg: allergenLabels.eggs,
  eggs: allergenLabels.eggs,
  fish: allergenLabels.fish,
  shellfish: allergenLabels.shellfish,
  "tree nut": allergenLabels.tree_nuts,
  "tree nuts": allergenLabels.tree_nuts,
  peanut: allergenLabels.peanuts,
  peanuts: allergenLabels.peanuts,
  soy: allergenLabels.soy,
  sesame: allergenLabels.sesame,
};
export type MappedAllergens = { tags: string[]; notes: string[]; unmapped: string[] };
export function mapAllergens(text: string): MappedAllergens {
  const tags: string[] = [];
  const notes: string[] = [];
  const unmapped: string[] = [];
  for (const { name, note } of splitIngredients(text)) {
    const key = normalName(name);
    if (key === "none" || key.startsWith("none ")) continue;
    const tag = allergenAliases[key];
    if (!tag) {
      unmapped.push(note ? `${name} (${note})` : name);
      continue;
    }
    if (!tags.includes(tag)) tags.push(tag);
    if (note) notes.push(`${name} (${note})`);
  }
  return { tags, notes, unmapped };
}

// ---- Method ----

// Numbered lines ("1. Sear the chicken", "2) Rest") become steps; an unnumbered
// last line becomes the finishing note. Text with no numbers at all is one step
// per line.
export function parseMethod(text: string): { steps: string[]; finishingNote: string } {
  const lines = text.split(/\r?\n/).map(clean).filter(Boolean);
  const numbered = /^\d{1,2}\s*[.)\-:]\s*/;
  if (!lines.length) return { steps: [], finishingNote: "" };
  if (!lines.some((line) => numbered.test(line))) return { steps: lines, finishingNote: "" };
  const steps: string[] = [];
  let finishingNote = "";
  lines.forEach((line, index) => {
    if (numbered.test(line)) steps.push(line.replace(numbered, ""));
    else if (index === lines.length - 1) finishingNote = line;
    // An unnumbered line in the middle continues the step above.
    else if (steps.length) steps[steps.length - 1] += ` ${line}`;
    else steps.push(line);
  });
  return { steps, finishingNote };
}

// ---- Row rules (applied in the browser before the dry run) ----

type Cells = ImportRow & { cells: string[] };
const DUP = { first: "dup_first", same: "dup_same", primary: "dup_primary", others: "dup_others", group: "dup_group" } as const;
const menuCategory = (category: string, subcategory: string) => (subcategory ? `${category} › ${subcategory}` : category);

// Trims every value; fills Category and Subcategory down a group (the
// Subcategory resets when the Category changes); reads column G as the method
// when no column is mapped to it; skips rows with no dish name (blank rows, the
// dots of column C); and marks dishes whose name repeats with the group's
// rows, whether their ingredients match, and the first row's menu category.
export function recipeRows(rows: Cells[]): { rows: Cells[]; notes: ImportNote[] } {
  const notes: ImportNote[] = [];
  let category = "";
  let subcategory = "";
  const kept: Cells[] = [];
  for (const row of rows) {
    const values = Object.fromEntries(Object.entries(row.values).map(([key, value]) => [key, key === "method" ? value.trim() : clean(value)]));
    if (values.method === undefined) values.method = (row.cells[METHOD_COLUMN] ?? "").trim();
    if (values.category && values.category !== category) {
      category = values.category;
      subcategory = "";
    }
    if (values.subcategory) subcategory = values.subcategory;
    values.category = values.category || category;
    values.subcategory = values.subcategory || subcategory;
    if (!values.name) {
      // Only dots, line breaks or a category heading: nothing to import.
      notes.push({ rowNumber: row.rowNumber, text: "No item name: skipped." });
      continue;
    }
    kept.push({ ...row, values });
  }
  const groups = new Map<string, Cells[]>();
  for (const row of kept) {
    const key = normalName(row.values.name);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const lists = group.map((row) => JSON.stringify(splitIngredients(row.values.ingredients ?? "").map((line) => [normalName(line.name), normalName(line.note)]).sort()));
    const same = lists.every((list) => list === lists[0]);
    const categories = group.map((row) => menuCategory(row.values.category, row.values.subcategory));
    const { category: first, subcategory: firstSub, name, ingredients, allergens, method, piecesPerGuest } = group[0].values;
    const primary = JSON.stringify({ category: first, subcategory: firstSub, name, ingredients, allergens, method, piecesPerGuest });
    group.forEach((row, index) => {
      row.values[DUP.first] = index === 0 ? "yes" : "no";
      row.values[DUP.same] = same ? "yes" : "no";
      row.values[DUP.primary] = primary;
      row.values[DUP.others] = categories.filter((_, i) => i !== 0).join("; ");
      row.values[DUP.group] = group.map((member) => member.rowNumber).join(", ");
    });
  }
  return { rows: kept, notes };
}

// ---- The parsed row ----

export const duplicateChoices = ["merge", "separate"] as const;
export type DuplicateChoice = (typeof duplicateChoices)[number];
export const duplicateChoiceKey = (name: string) => `duplicate:${normalName(name)}`;
export const ingredientChoiceKey = (name: string) => `ingredient:${normalName(name)}`;
// A choice made in the dry-run review travels with the row as `choice:<key>`.
export const choiceValue = (values: Record<string, string>, key: string) => values[`choice:${key}`] ?? null;
export const NEW_INGREDIENT = "new";

export type RecipeImportRow = {
  name: string;
  // The file's Category, matched to the recipe category list on import.
  category: string;
  subcategory: string;
  lines: IngredientLine[];
  allergens: string[];
  allergenNotes: string[];
  unmappedAllergens: string[];
  steps: string[];
  finishingNote: string;
  // null when the file has no number: the stored one stays.
  piecesPerGuest: number | null;
  // Set when the name repeats in the file.
  duplicate: null | {
    first: boolean;
    sameIngredients: boolean;
    rows: string;
    // Other rows' menu categories, for a merged dish's description.
    otherCategories: string;
    choice: DuplicateChoice | null;
  };
  // Choices made in the review: ingredient line name → catalog id or "new".
  ingredientChoices: Record<string, string>;
};

export function parseRecipeRow(values: Record<string, string>): { row: RecipeImportRow } | { errors: string[] } {
  // A merged duplicate imports as its group's first row, so every row of the
  // group writes the same dish and a re-run changes nothing.
  const duplicate = values[DUP.first] ? {
    first: values[DUP.first] === "yes",
    sameIngredients: values[DUP.same] === "yes",
    rows: values[DUP.group] ?? "",
    otherCategories: values[DUP.others] ?? "",
    choice: (duplicateChoices as readonly string[]).includes(choiceValue(values, duplicateChoiceKey(values.name ?? "")) ?? "")
      ? (choiceValue(values, duplicateChoiceKey(values.name ?? "")) as DuplicateChoice)
      : null,
  } : null;
  const source = duplicate && !duplicate.first && (duplicate.choice ?? (duplicate.sameIngredients ? "merge" : "separate")) === "merge" && values[DUP.primary]
    ? { ...values, ...(JSON.parse(values[DUP.primary]) as Record<string, string>) }
    : values;
  const name = clean(source.name);
  const category = clean(source.category);
  const errors: string[] = [];
  if (!name) errors.push("Item Name is required.");
  if (name.length > 200) errors.push("Item Name is longer than 200 characters.");
  if (!category) errors.push("Category is required.");
  if (category.length > 100) errors.push("Category is longer than 100 characters.");
  // The list's export writes "—" for none.
  const pieces = clean(source.piecesPerGuest).replace(/^[—-]$/, "");
  const piecesProblem = piecesPerGuestProblem(pieces);
  if (piecesProblem) errors.push(piecesProblem);
  const lines = splitIngredients(source.ingredients ?? "");
  if (lines.length > 200) errors.push("A dish can have at most 200 ingredient lines.");
  if (lines.some((line) => line.name.length > 200)) errors.push("An ingredient name is longer than 200 characters.");
  if (errors.length) return { errors };
  const allergens = mapAllergens(source.allergens ?? "");
  const method = parseMethod(source.method ?? "");
  const ingredientChoices: Record<string, string> = {};
  for (const line of lines) {
    const chosen = choiceValue(values, ingredientChoiceKey(line.name));
    if (chosen) ingredientChoices[normalName(line.name)] = chosen;
  }
  return {
    row: {
      name,
      category,
      subcategory: clean(source.subcategory),
      lines,
      allergens: allergens.tags,
      allergenNotes: allergens.notes,
      unmappedAllergens: allergens.unmapped,
      steps: method.steps.map((step) => step.slice(0, 2000)).slice(0, 100),
      finishingNote: method.finishingNote.slice(0, 1000),
      piecesPerGuest: piecesPerGuestOf(pieces),
      duplicate,
      ingredientChoices,
    },
  };
}

// One dish in both categories, or a second dish named for its category.
export const resolvedDuplicate = (row: RecipeImportRow): DuplicateChoice | null =>
  row.duplicate ? (row.duplicate.choice ?? (row.duplicate.sameIngredients ? "merge" : "separate")) : null;
export const importedRecipeName = (row: RecipeImportRow) =>
  row.duplicate && !row.duplicate.first && resolvedDuplicate(row) === "separate" ? `${row.name} (${row.category})`.slice(0, 200) : row.name;

// Upserts by the dish name; a separate duplicate by its name and category.
export const recipeExternalKey = (row: RecipeImportRow) =>
  row.duplicate && !row.duplicate.first && resolvedDuplicate(row) === "separate"
    ? `${normalName(row.name)}|${normalName(row.category)}`
    : normalName(row.name);

// The other menu categories of a merged dish , as
// category and subcategory pairs, in file order.
export function importedOtherCategories(row: RecipeImportRow): { category: string; subcategory: string }[] {
  if (!row.duplicate || resolvedDuplicate(row) !== "merge" || !row.duplicate.otherCategories) return [];
  const seen = new Set<string>();
  return row.duplicate.otherCategories.split("; ").map((entry) => {
    const [category = "", ...rest] = entry.split(" › ");
    return { category: clean(category), subcategory: clean(rest.join(" › ")) };
  }).filter((entry) => {
    const key = `${normalName(entry.category)}|${normalName(entry.subcategory)}`;
    if (!entry.category || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The allergen note, from the file's conditional allergens.
export const importedAllergenNote = (row: RecipeImportRow) => row.allergenNotes.join("; ").slice(0, 1000);

// Older imports wrote the subcategory, the other menu categories and
// the allergen note into the description. Those lines are dropped now that each
// has its own field; anything else in the description stays.
const stopgapLine = /^(Subcategory|Also on the menu under|Allergen note): /;
export const withoutImportedLines = (description: string) =>
  description.split("\n").filter((line) => !stopgapLine.test(line)).join("\n").replace(/^\n+|\n+$/g, "");
