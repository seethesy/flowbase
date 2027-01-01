// Recipes and kitchen menus.
import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { KitchenBeoChanges } from "../../../shared/kitchen-beo-changes";
import { kitchenDisplays } from "../../../shared/kitchen-menu";
import { kitchenProgresses } from "../../../shared/kitchen-overview";
import { recipeKinds, type MenuCategory } from "../../../shared/recipes";
import { baseColumns, moneyCents, oneOf, timestamptz } from "../conventions";
import { anyItemReference, quantity, trigram } from "./common";
import { events } from "./events";

// Recipe book: one row per dish. Yield is optional (a dish with no
// yield can't be scaled). Allergens and dietary tags are set on the
// dish, not on its ingredients. Steps are the numbered method lines, in
// order. A row is a recipe or a menu item (served as it is, like a bag of
// chips): a menu item has no lines, yield or steps, and may point at one
// stock item for what is on hand and its cost each.
export const recipes = pgTable(
  "recipes",
  {
    ...baseColumns(),
    kind: text("kind").notNull().default("recipe"),
    // Menu items only: a consumable, kitchen, bar or supply, so no foreign key.
    stockItemId: uuid("stock_item_id"),
    // Menu items only: the typed cost each, used while no stock item is linked.
    costEachCents: moneyCents("cost_each_cents"),
    name: text("name").notNull(),
    category: text("category").notNull(),
    // The menu subcategory, the other menu categories the dish is
    // listed under, and a note beside the allergen tags.
    subcategory: text("subcategory").notNull().default(""),
    otherCategories: jsonb("other_categories").$type<MenuCategory[]>().notNull().default([]),
    allergenNote: text("allergen_note").notNull().default(""),
    description: text("description").notNull().default(""),
    steps: jsonb("steps").$type<string[]>().notNull().default([]),
    finishingNote: text("finishing_note").notNull().default(""),
    // Starts as the dish's (or drink's) note on every new BEO line.
    beoNote: text("beo_note").notNull().default(""),
    yieldServings: quantity("yield_servings"),
    portionSize: text("portion_size").notNull().default(""),
    // How many pieces a guest gets, for food planned in pieces (shared/pieces.ts).
    piecesPerGuest: quantity("pieces_per_guest"),
    allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
    dietaryTags: jsonb("dietary_tags").$type<string[]>().notNull().default([]),
    active: boolean("active").notNull().default(true),
  },
  (table) => [
    oneOf("recipes_kind_check", table.kind, recipeKinds),
    check("recipes_cost_each_check", sql`${table.costEachCents} >= 0`),
    check("recipes_pieces_per_guest_check", sql`${table.piecesPerGuest} > 0 and ${table.piecesPerGuest} <= 50`),
    index("recipes_stock_item_idx").on(table.stockItemId),
    index("recipes_name_idx").on(table.category, sql`lower(${table.name})`),
    // Global search: fuzzy dish names.
    trigram("recipes_name_trgm_idx", table.name),
  ],
).enableRLS();
// One ingredient line of a recipe. Quantity and unit are optional
// ("Italian Seasoning"). entered_cost_cents is the typed line cost, used when the
// cost can't be calculated from the ingredient; FT+ only.
export const recipeLines = pgTable(
  "recipe_lines",
  {
    ...baseColumns(),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id),
    // Any consumable, kitchen, bar or supply, so no foreign key.
    itemId: anyItemReference(),
    quantity: quantity("quantity"),
    unit: text("unit"),
    prepNote: text("prep_note").notNull().default(""),
    enteredCostCents: moneyCents("entered_cost_cents"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("recipe_lines_recipe_idx").on(table.recipeId),
    index("recipe_lines_item_idx").on(table.itemId),
  ],
).enableRLS();
// The kitchen menu: one per event, with the time food leaves the kitchen.
export const kitchenMenus = pgTable("kitchen_menus", {
  ...baseColumns(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  leavesKitchenAt: timestamptz("leaves_kitchen_at"),
  generatedAt: timestamptz("generated_at"),
}).enableRLS();
// What the kitchen changed by hand on an event's Kitchen BEO
// (shared/kitchen-beo-changes.ts): only the changed values, laid over the page made
// from the event. One per event; `updated_at` is the version a save is checked against.
export const kitchenBeoEdits = pgTable("kitchen_beo_edits", {
  ...baseColumns(),
  eventId: uuid("event_id")
    .notNull()
    .unique()
    .references(() => events.id),
  changes: jsonb("changes").$type<KitchenBeoChanges>().notNull(),
}).enableRLS();
export const kitchenMenuLines = pgTable(
  "kitchen_menu_lines",
  {
    ...baseColumns(),
    menuId: uuid("menu_id")
      .notNull()
      .references(() => kitchenMenus.id),
    recipeId: uuid("recipe_id")
      .notNull()
      .references(() => recipes.id),
    course: text("course").notNull(),
    // Servings; null is TBD.
    plannedQuantity: quantity("planned_quantity"),
    // The event's guest count when the servings were set: fewer servings than
    // guests means the dish isn't for everyone (shared/pieces.ts).
    plannedGuests: integer("planned_guests"),
    // The number of pieces typed over the recommended one.
    pieces: integer("pieces"),
    notes: text("notes").notNull().default(""),
    sourceKey: text("source_key"),
    edited: boolean("edited").notNull().default(false),
    // Who in the kitchen was in charge of this item. Replaced by
    // kitchen_menu_line_assignees, which migration 0104 filled from
    // it; no longer read or written, dropped in a later release.
    inChargeStaffId: uuid("in_charge_staff_id"),
    // How far along the kitchen is with this item.
    progress: text("progress", { enum: kitchenProgresses }).notNull().default("not_started"),
    // How the dish is served: Passed, Plated, Buffet, Stationed or blank.
    display: text("display").notNull().default(""),
  },
  (table) => [
    index("kitchen_menu_lines_menu_idx").on(table.menuId),
    uniqueIndex("kitchen_menu_lines_source_idx")
      .on(table.menuId, table.sourceKey)
      .where(sql`${table.sourceKey} is not null`),
    check(
      "kitchen_menu_lines_quantity_check",
      sql`${table.plannedQuantity} is null or ${table.plannedQuantity} >= 0`,
    ),
    check("kitchen_menu_lines_pieces_check", sql`${table.pieces} >= 0`),
    oneOf("kitchen_menu_lines_progress_check", table.progress, kitchenProgresses),
    oneOf("kitchen_menu_lines_display_check", table.display, ["", ...kitchenDisplays]),
  ],
).enableRLS();
// Who in the kitchen works on a menu item (Kitchen › Overview's Who):
// several people per line. A user id; no foreign key, as with other staff links
export const kitchenMenuLineAssignees = pgTable(
  "kitchen_menu_line_assignees",
  {
    ...baseColumns(),
    // No foreign key, like the other kitchen and event ids here: the DB suite
    // truncates kitchen_menu_lines without CASCADE. Lines are never deleted.
    lineId: uuid("line_id").notNull(),
    userId: uuid("user_id").notNull(),
  },
  (table) => [
    uniqueIndex("kitchen_menu_line_assignees_line_user_idx").on(table.lineId, table.userId),
    index("kitchen_menu_line_assignees_user_idx").on(table.userId),
  ],
).enableRLS();
