// A synthetic Menu tab of the recipe book for the Recipes importer, in
// the real file's layout: Category, Subcategory, a dots-only column C, Item
// Name, Ingredients, Allergens and an unheaded column G with a method for some
// dishes. Invented dishes only (ADR-27); the real file stays in Flowbase-Data.
const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
const line = (cells: string[]) => cells.map(csvCell).join(",");

export const recipeBookRows = [
  // 1
  ["Category", "Subcategory", "", "Item Name", "Ingredients", "Allergens", ""],
  // 2: bracketed sub-ingredients with commas inside.
  ["Appetizers", "Crostini", ".", "Sample Fig Crostini", "baguette, fig jam, goat cheese, aioli (egg yolk, oil)", "Dairy, Gluten, Egg", ""],
  // 3: the category is filled down from the row above.
  ["", "Skewers", ".\n.", "Invented Caprese Skewers", "tomato, mozzarella, basil", "Dairy", ""],
  // 4: dots only: skipped.
  ["", "", ".\n.\n.", "", "", "", ""],
  // 5: a numbered method in column G with a finishing note; a conditional allergen.
  ["Entrées", "Proteins", ".", "Mock Herb Chicken", "chicken thigh, mushroom duxelles (mushroom, shallot, thyme, butter), salt", "Dairy, Fish (Worcestershire)", "1. Season the chicken\n2. Sear and roast\ngarnish with microgreens"],
  // 6 and 7: the same dish name in two categories, same ingredients (one dish).
  ["Entrées", "Pasta", ".", "Sample Baked Ziti", "ziti, tomato sauce, ricotta", "Dairy, Gluten (if regular pasta)", ""],
  ["Sides", "Pasta", ".", "Sample Baked Ziti", "ziti, tomato sauce, ricotta", "Dairy, Gluten (if regular pasta)", ""],
  // 8 and 9: the same name with different ingredients (two dishes).
  ["Entrées", "Pasta", ".", "Example Penne", "penne, vodka sauce", "Dairy", ""],
  ["Sides", "Pasta", ".", "Example Penne", "penne, pesto", "Tree Nuts (if walnuts), Dairy", ""],
  // 10: trailing spaces; no allergens.
  ["Salads", "Vegetarian  ", ".", "Invented Garden Salad ", "greens, vinaigrette", "None (top 9)", ""],
  // 11: an allergen with no tag.
  ["Desserts", "Bars", ".", "Mock Lemon Bar", "lemon, butter, flour", "Dairy, Gluten, Mustard", ""],
];

export const recipeBookCsv = recipeBookRows.map(line).join("\r\n");
