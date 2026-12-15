import { z } from "zod";
import { id } from "./schema-primitives";
import { sopContentSchema } from "./sops";
import type { DrinkType } from "./drinks";
import { kitchenDisplaySchema } from "./kitchen-menu";
import { units, unitLabel, type Unit } from "./units";

// Kitchen › Overview: every event from today through the
// next 14 days (New York time) at Negotiation or later.
export const KITCHEN_OVERVIEW_DAYS = 14;

// Progress of a menu item; a new line starts at Not started.
export const kitchenProgresses = ["not_started", "in_progress", "done"] as const;
export const kitchenProgressSchema = z.enum(kitchenProgresses);
export type KitchenProgress = z.infer<typeof kitchenProgressSchema>;
export const kitchenProgressLabels: Record<KitchenProgress, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done: "Done",
};

// Kitchen › Overview (replacing the older per-menu-line table): one
// row per event, opening the event's kitchen menu page.
export const kitchenOverviewRowSchema = z.object({
  eventId: id,
  eventTitle: z.string(),
  // The event's New York date, and the food ready time: when food leaves the
  // kitchen, falling back to the event start ("HH:MM").
  date: z.string(),
  foodReadyTime: z.string(),
  // The event's salespeople by name, joined with ", "; null with none.
  salesManager: z.string().nullable(),
  // The same people as bubbles, in order.
  salespeople: z.array(z.object({ id, name: z.string() })).optional(),
});
export type KitchenOverviewRow = z.infer<typeof kitchenOverviewRowSchema>;

export const kitchenOverviewSchema = z.object({
  // Today in New York time: its rows are marked "Today".
  today: z.string(),
  rows: z.array(kitchenOverviewRowSchema),
});
export type KitchenOverview = z.infer<typeof kitchenOverviewSchema>;

// Kitchen › Menus' Event menus (GET /api/kitchen/menus): every
// upcoming event with a kitchen menu of at least one dish, opening its kitchen
// menu page.
export const kitchenEventMenuRowSchema = z.object({
  eventId: id,
  eventTitle: z.string(),
  // The event's New York date.
  date: z.string(),
  dishes: z.number().int(),
  // The menu's or a dish line's latest change.
  updatedAt: z.string(),
});
export type KitchenEventMenuRow = z.infer<typeof kitchenEventMenuRowSchema>;
export const kitchenEventMenusSchema = z.object({ rows: z.array(kitchenEventMenuRowSchema) });
export type KitchenEventMenus = z.infer<typeof kitchenEventMenusSchema>;

// The kitchen menu page of one event (GET /api/kitchen/events/:id):
// everything the kitchen needs to prep and serve it, printable.
export const kitchenEventDishSchema = z.object({
  id,
  recipeId: id,
  name: z.string(),
  // The recipe's category, e.g. Mains.
  category: z.string(),
  display: kitchenDisplaySchema,
  allergens: z.array(z.string()),
  dietaryTags: z.array(z.string()),
  notes: z.string(),
});
export type KitchenEventDish = z.infer<typeof kitchenEventDishSchema>;
export const kitchenEventDrinkSchema = z.object({
  name: z.string(),
  // "24 bottles"; empty for a drink with no amount (a drink menu item or a
  // custom drink name).
  amount: z.string(),
});
export type KitchenEventDrink = z.infer<typeof kitchenEventDrinkSchema>;
export const kitchenEventMenuSchema = z.object({
  eventId: id,
  title: z.string(),
  date: z.string(),
  venue: z.string().nullable(),
  // When food leaves the kitchen, falling back to the event start ("HH:MM").
  foodReadyTime: z.string(),
  // The event's servings count, falling back to its guest count.
  servings: z.number().int().nullable(),
  salesManager: z.string().nullable(),
  // The event's notes (rich text, read-only here), which hold the
  // guests' allergies and dietary restrictions. Null when none were written.
  eventNotes: sopContentSchema.nullable(),
  dishes: z.array(kitchenEventDishSchema),
  // Non-alcoholic drinks only.
  drinks: z.array(kitchenEventDrinkSchema),
});
export type KitchenEventMenu = z.infer<typeof kitchenEventMenuSchema>;

// The kitchen's drinks: the items of the event's non-alcoholic drink
// packages (a backup in use as its own line), then their drink menu items and
// custom drinks by name. Alcoholic packages and event-only bar items are left
// out.
type DrinkPackageForKitchen = {
  type: DrinkType;
  // A primary's shortfall is what no stock covers: still served, so counted.
  rows: readonly { itemName: string; quantity: number; unit: string; shortfall: number }[];
  menuItems: readonly { name: string }[];
  customDrinks: readonly string[];
};
export function kitchenDrinks(packages: readonly DrinkPackageForKitchen[]): KitchenEventDrink[] {
  return packages
    .filter((pack) => pack.type === "non_alcoholic")
    .flatMap((pack) => [
      ...pack.rows
        .map((row) => ({ name: row.itemName, quantity: row.quantity + row.shortfall, unit: row.unit }))
        .filter((row) => row.quantity > 0)
        .map((row) => ({ name: row.name, amount: [row.quantity, row.unit in units ? unitLabel(row.unit as Unit) : row.unit].filter(Boolean).join(" ") })),
      ...[...pack.menuItems.map((item) => item.name), ...pack.customDrinks].map((name) => ({ name, amount: "" })),
    ]);
}

// PATCH /api/kitchen/lines/:id: any of Who, Progress and Notes.
export const kitchenLineInputSchema = z
  .object({
    assigneeIds: z.array(id).max(30).optional(),
    progress: kitchenProgressSchema.optional(),
    notes: z.string().max(2000).optional(),
  })
  .strict();
export type KitchenLineInput = z.infer<typeof kitchenLineInputSchema>;
export const kitchenLineResultSchema = z.object({
  lineId: id,
  assigneeIds: z.array(id),
  progress: kitchenProgressSchema,
  notes: z.string(),
});

// Kitchen roles (Who offers only people in these roles, or in a
// custom role based on one). A staff position counts elsewhere when its name
// says Kitchen.
export const kitchenRoles = ["kitchen_lead", "kitchen_staff"] as const;
export const isKitchenPosition = (position: string) => /kitchen/i.test(position);
