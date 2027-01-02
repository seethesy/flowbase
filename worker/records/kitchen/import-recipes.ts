import { and, eq, isNull, sql } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { ImportChoice } from "../../../shared/imports";
import {
  duplicateChoiceKey,
  importedAllergenNote,
  importedOtherCategories,
  importedRecipeName,
  ingredientChoiceKey,
  NEW_INGREDIENT,
  normalName,
  parseRecipeRow,
  recipeExternalKey,
  recipeImportFields,
  resolvedDuplicate,
  withoutImportedLines,
  type RecipeImportRow,
} from "../../../shared/import-recipes";
import { itemInputSchema } from "../../../shared/inventory";
import { recipeInputSchema, type RecipeInputParsed } from "../../../shared/recipes";
import { counted } from "../../../shared/plural";
import type { Db, DbLike } from "../../db/client";
import { allInventoryItems, kitchenIngredients, listValues, recipes } from "../../db/schema";
import { ApiError } from "../../hono";
import { createItem } from "../inventory/inventory-items";
import { addListValue } from "../settings/settings";
import { defineImportModule } from "../settings/imports";
import { createRecipe, getRecipe, updateRecipe } from "./recipes";

// The Recipes importer: the recipe book's Menu tab, one dish per row,
// on Developer › Imports (Software Engineer) and from Kitchen › Recipes' Import recipes. Each
// ingredient line is matched to the catalog: a line whose name is a catalog
// consumable's is matched; any other must be matched to a suggestion or marked
// to create a new kitchen ingredient in the dry-run review. Allergens map
// by the import's rules; repeated dish names follow the repeated-name rule. The subcategory, the other menu
// categories of a merged dish and the allergen note go in their own fields;
// the description holds only what the file says (it has no
// description column), and the stopgap lines earlier imports wrote there are
// dropped. Dishes import with no yield ("needs yield"). Re-running the file
// changes nothing: an updated dish keeps the yield, dietary tags, line
// quantities and costs added since.

type Candidate = { id: string; name: string; score: number };

// Active consumables (kitchen ingredients first) whose name is like the line's.
async function candidates(db: DbLike, name: string): Promise<Candidate[]> {
  const rows = await db
    .select({
      id: allInventoryItems.id,
      name: allInventoryItems.name,
      score: sql<number>`similarity(${allInventoryItems.name}, ${name})`,
    })
    .from(allInventoryItems)
    .where(and(
      eq(allInventoryItems.kind, "consumable"),
      isNull(allInventoryItems.archivedAt),
      sql`(${allInventoryItems.name} % ${name} or lower(${allInventoryItems.name}) = lower(${name}))`,
    ))
    .orderBy(sql`similarity(${allInventoryItems.name}, ${name}) desc`, sql`(${allInventoryItems.subtype} = 'ingredient') desc`, allInventoryItems.name)
    .limit(6);
  return rows.map((row) => ({ ...row, score: Number(row.score) }));
}

type Resolved =
  | { line: RecipeImportRow["lines"][number]; status: "matched"; itemId: string; itemName: string }
  | { line: RecipeImportRow["lines"][number]; status: "create" }
  | { line: RecipeImportRow["lines"][number]; status: "undecided"; suggestions: Candidate[] };

// Each line's ingredient: the catalog item of the same name, else the review's
// choice (a suggestion, or a new ingredient, made once and then matched by name).
async function resolveLines(db: DbLike, row: RecipeImportRow): Promise<Resolved[]> {
  const resolved: Resolved[] = [];
  for (const line of row.lines) {
    const found = await candidates(db, line.name);
    const exact = found.find((candidate) => normalName(candidate.name) === normalName(line.name));
    if (exact) {
      resolved.push({ line, status: "matched", itemId: exact.id, itemName: exact.name });
      continue;
    }
    const chosen = row.ingredientChoices[normalName(line.name)];
    if (chosen === NEW_INGREDIENT) resolved.push({ line, status: "create" });
    else if (chosen) {
      const [item] = await db.select({ id: allInventoryItems.id, name: allInventoryItems.name }).from(allInventoryItems)
        .where(and(eq(allInventoryItems.id, chosen), eq(allInventoryItems.kind, "consumable"), isNull(allInventoryItems.archivedAt)));
      resolved.push(item
        ? { line, status: "matched", itemId: item.id, itemName: item.name }
        : { line, status: "undecided", suggestions: found.slice(0, 3) });
    } else resolved.push({ line, status: "undecided", suggestions: found.slice(0, 3) });
  }
  return resolved;
}

// The recipe category list's label for the file's Category (any case), or null
// when the list lacks it (the import adds it).
async function categoryLabel(db: DbLike, category: string) {
  const [value] = await db.select({ label: listValues.label }).from(listValues)
    .where(and(eq(listValues.listKey, "recipe_category"), isNull(listValues.archivedAt),
      sql`lower(${listValues.label}) = lower(${category})`));
  return value?.label ?? null;
}

async function inactiveAllergens(db: DbLike, tags: string[]) {
  if (!tags.length) return [];
  const active = await db.select({ label: listValues.label }).from(listValues)
    .where(and(eq(listValues.listKey, "allergen"), isNull(listValues.archivedAt)));
  return tags.filter((tag) => !active.some((value) => value.label === tag));
}

const menuCategory = (row: RecipeImportRow) => (row.subcategory ? `${row.category} › ${row.subcategory}` : row.category);

async function describeRecipe(row: RecipeImportRow, db: DbLike) {
  const lines = await resolveLines(db, row);
  const notes: string[] = ["Needs yield: the file has none."];
  if (row.unmappedAllergens.length) notes.push(`Allergens with no tag: ${row.unmappedAllergens.join(", ")}.`);
  for (const category of [row.category, ...importedOtherCategories(row).map((entry) => entry.category)])
    if (!(await categoryLabel(db, category))) notes.push(`Adds "${category}" to the recipe categories.`);
  const created = lines.filter((line) => line.status === "create").map((line) => line.line.name);
  if (created.length) notes.push(`New kitchen ingredients: ${created.join(", ")}.`);
  const choices: ImportChoice[] = [];
  for (const line of lines) {
    if (line.status === "matched" && !row.ingredientChoices[normalName(line.line.name)]) continue;
    const suggestions = line.status === "undecided" ? line.suggestions : (await candidates(db, line.line.name)).slice(0, 3);
    choices.push({
      key: ingredientChoiceKey(line.line.name),
      label: `Ingredient "${line.line.name}"`,
      options: [
        ...suggestions.map((candidate) => ({ value: candidate.id, label: `Use ${candidate.name}` })),
        { value: NEW_INGREDIENT, label: `Create new ingredient "${line.line.name}"` },
      ],
      // A line nothing in the catalog resembles is created; one with a
      // suggestion waits for the reviewer.
      value: line.status === "matched" ? line.itemId : line.status === "create" ? NEW_INGREDIENT : suggestions.length ? null : NEW_INGREDIENT,
    });
  }
  if (row.duplicate) {
    choices.push({
      key: duplicateChoiceKey(row.name),
      label: `"${row.name}" is on rows ${row.duplicate.rows}${row.duplicate.sameIngredients ? " with the same ingredients" : " with different ingredients"}`,
      options: [
        { value: "merge", label: "One dish, listed under each category" },
        { value: "separate", label: "Separate dishes, each after the first named for its category" },
      ],
      value: resolvedDuplicate(row),
    });
  }
  const summary = [
    `${importedRecipeName(row)} (${menuCategory(row)})`,
    counted(lines.length, "ingredient line"),
    row.allergens.length ? `allergens: ${row.allergens.join(", ")}` : "no allergens",
    row.steps.length ? counted(row.steps.length, "method step") : "",
  ].filter(Boolean).join(" · ");
  return { summary, notes, choices };
}

// The dish as the import writes it. With `stored`, what the import doesn't own
// is kept: yield, dietary tags, active, and each line's quantity, unit and cost
// where the same ingredient is still on it.
async function compose(db: DbLike, actor: Actor | null, row: RecipeImportRow, stored: Awaited<ReturnType<typeof getRecipe>> | null, create: boolean): Promise<RecipeInputParsed> {
  const lines = await resolveLines(db, row);
  const itemIds: string[] = [];
  for (const line of lines) {
    if (line.status === "matched") itemIds.push(line.itemId);
    else if (line.status === "create") {
      // Made once: a later row (or re-run) finds it by name.
      const [made] = await db.select({ id: kitchenIngredients.id }).from(kitchenIngredients)
        .where(and(isNull(kitchenIngredients.archivedAt), sql`lower(${kitchenIngredients.name}) = lower(${line.line.name})`));
      if (made) itemIds.push(made.id);
      else if (create && actor)
        itemIds.push((await createItem(db as Db, actor, itemInputSchema.parse({
          kind: "consumable", subtype: "ingredient", name: line.line.name, unit: "each", consumable: { purchaseUnit: "each" },
        }))).id);
      else itemIds.push("");
    } else if (!create) itemIds.push("");
    else throw new ApiError(400, "INVALID_ROW", `Choose a catalog ingredient or Create new for "${line.line.name}".`);
  }
  // The file's categories, as the recipe category list spells them; a missing
  // one is added to the list on import.
  const listed = async (file: string) => {
    const label = await categoryLabel(db, file);
    if (label) return label;
    if (create && actor) return (await addListValue(db as Db, actor, "recipe_category", file)).label;
    return file;
  };
  const category = await listed(row.category);
  const otherCategories: { category: string; subcategory: string }[] = [];
  for (const entry of importedOtherCategories(row))
    otherCategories.push({ category: await listed(entry.category), subcategory: entry.subcategory });
  const used = new Set<string>();
  return recipeInputSchema.parse({
    name: importedRecipeName(row),
    category,
    subcategory: row.subcategory,
    otherCategories,
    description: withoutImportedLines(stored?.description ?? ""),
    allergenNote: importedAllergenNote(row),
    lines: row.lines.map((line, index) => {
      const keep = stored?.lines.find((candidate) => candidate.itemId === itemIds[index] && !used.has(candidate.id));
      if (keep) used.add(keep.id);
      return {
        ...(keep && { id: keep.id, quantity: keep.quantity, unit: keep.unit }),
        itemId: itemIds[index] || "00000000-0000-4000-8000-000000000000",
        prepNote: line.note.slice(0, 500),
      };
    }),
    steps: row.steps,
    finishingNote: row.finishingNote,
    yield: stored?.yield ?? null,
    piecesPerGuest: row.piecesPerGuest ?? stored?.piecesPerGuest ?? null,
    allergens: row.allergens,
    dietaryTags: stored?.dietaryTags ?? [],
    active: stored?.active ?? true,
  });
}

// What the import owns, for "would this change anything".
const owned = (recipe: Pick<RecipeInputParsed, "piecesPerGuest" | "name" | "category" | "subcategory" | "otherCategories" | "description" | "steps" | "finishingNote" | "allergens" | "allergenNote"> & { lines: { itemId: string; prepNote: string }[] }) =>
  JSON.stringify([recipe.name, recipe.category, recipe.subcategory, recipe.otherCategories, recipe.description, recipe.steps,
    recipe.finishingNote, recipe.piecesPerGuest, recipe.allergens, recipe.allergenNote, recipe.lines.map((line) => [line.itemId, line.prepNote])]);

export const recipesImporter = defineImportModule<RecipeImportRow>({
  key: "recipes",
  label: "Recipes",
  // Developer › Imports is for a Software Engineer only.
  permission: "imports.run",
  fields: recipeImportFields,
  transforms: [{ type: "recipe_rows" }],
  parse: parseRecipeRow,
  externalKey: recipeExternalKey,
  describe: (row, db) => describeRecipe(row, db),
  check: async (db, _actor, row) => {
    // An ingredient line with no decision yet is not an error here: the dry run
    // asks for it (a choice), and the import refuses the row without one.
    const errors: string[] = [];
    const inactive = await inactiveAllergens(db, row.allergens);
    if (inactive.length) errors.push(`${inactive.join(", ")} isn't an active allergen in Company settings.`);
    return errors;
  },
  // The import makes and updates recipes only, never a menu item of the same name.
  findDuplicates: async (db, _actor, row) => {
    const matches = await db.select({ id: recipes.id, name: recipes.name, category: recipes.category }).from(recipes)
      .where(and(isNull(recipes.archivedAt), eq(recipes.kind, "recipe"), sql`lower(${recipes.name}) = lower(${importedRecipeName(row)})`));
    return matches.map((match) => ({ id: match.id, label: `${match.name} (${match.category})` }));
  },
  wouldChange: async (db, actor, recordId, row) => {
    const stored = await getRecipe(db, actor, recordId);
    // Deleted, or switched to a menu item: the file no longer describes it.
    if (stored.archivedAt || stored.kind !== "recipe") return false;
    const wanted = await compose(db, null, row, stored, false);
    return owned(wanted) !== owned(stored);
  },
  create: async (tx, actor, row) => {
    const recipe = await createRecipe(tx as Db, actor, await compose(tx, actor, row, null, true));
    return recipe.id;
  },
  update: async (tx, actor, recordId, row) => {
    const stored = await getRecipe(tx, actor, recordId);
    await updateRecipe(tx as Db, actor, recordId, await compose(tx, actor, row, stored, true));
  },
});
