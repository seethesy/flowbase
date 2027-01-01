import { z } from "zod";
import { guestRestrictionsSchema } from "./guest-restrictions";
import { id } from "./schema-primitives";
import { sopContentSchema } from "./sops";
import type { DrinkType } from "./drinks";
import { kitchenBeoEditsSchema, noKitchenChanges } from "./kitchen-beo-changes";
import { kitchenDisplaySchema } from "./kitchen-menu";
import { linePiecesSchema } from "./pieces";
import { units, unitLabel, type Unit } from "./units";

// Kitchen › Overview: every event from today through the
// next 14 days (New York time) that is Pending, Confirmed or Finished.
export const KITCHEN_OVERVIEW_DAYS = 14;

// Progress of a menu item; a new line starts at Not started.
export const kitchenProgresses = ["not_started", "in_progress", "done"] as const;
export const kitchenProgressSchema = z.enum(kitchenProgresses);
export type KitchenProgress = z.infer<typeof kitchenProgressSchema>;
export const kitchenProgressLabels: Record<KitchenProgress, string> = {
  not_started: "Not Started",
  in_progress: "In Progress",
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

// The Kitchen BEO of one event (GET /api/kitchen/events/:id): everything the
// kitchen needs to prep and serve it, printable. shared/kitchen-beo.ts puts it in
// courses.
export const kitchenEventDishSchema = z.object({
  id,
  recipeId: id,
  name: z.string(),
  // The course it is in on the event's menu.
  course: z.string().default(""),
  // The recipe's category, e.g. Mains.
  category: z.string(),
  display: kitchenDisplaySchema,
  allergens: z.array(z.string()),
  dietaryTags: z.array(z.string()),
  // How many to make; null while the menu says none (To be decided).
  servings: z.number().nullable().default(null),
  // Shown in place of the servings, on an item with pieces per guest.
  pieces: linePiecesSchema.nullish(),
  notes: z.string(),
  // The dish's note on the event's BEO (the recipe's BEO note while
  // the event has no BEO made in the BEO editor); empty for none.
  beoNote: z.string().default(""),
});
export type KitchenEventDish = z.infer<typeof kitchenEventDishSchema>;
export const kitchenEventDrinkSchema = z.object({
  // The same drink keeps its key whatever its amount or name.
  key: z.string().default(""),
  name: z.string(),
  // "24 bottles"; empty for a drink with no amount (a drink menu item or a
  // custom drink name).
  amount: z.string(),
  // The drink's note, as a dish's.
  beoNote: z.string().default(""),
});
export type KitchenEventDrink = z.infer<typeof kitchenEventDrinkSchema>;
export const kitchenEventMenuSchema = z.object({
  eventId: id,
  title: z.string(),
  date: z.string(),
  venue: z.string().nullable(),
  address: z.string().default(""),
  // When food leaves the kitchen ("HH:MM"); null until someone sets it.
  foodReadyTime: z.string().nullable(),
  // When the event itself starts and ends.
  startTime: z.string().nullable().default(null),
  endTime: z.string().nullable().default(null),
  // The event's servings count, falling back to its guest count.
  servings: z.number().int().nullable(),
  // Who runs the event (its production lead) and who cooks there, by name; null
  // for nobody.
  captain: z.string().nullable().default(null),
  chef: z.string().nullable().default(null),
  salesManager: z.string().nullable(),
  // The guests' allergies and dietary needs, from the event's Guest
  // restrictions card.
  restrictions: guestRestrictionsSchema,
  // The event's Company notes as one text, read-only here (null when none were
  // written), with how many there are and their last change.
  eventNotes: sopContentSchema.nullable(),
  notesSummary: z.object({ count: z.number().int(), updatedAt: z.string().nullable() }),
  dishes: z.array(kitchenEventDishSchema),
  // Non-alcoholic drinks only.
  drinks: z.array(kitchenEventDrinkSchema),
  // Each menu group's kitchen note on the event's BEO, in the
  // BEO's menu order; only notes with text.
  // The recipes of the group's dishes on the BEO place the note after the
  // group's last dish on the sheet.
  kitchenNotes: z.array(z.object({ group: z.string(), note: z.string(), recipeIds: z.array(z.string()).default([]) })).default([]),
  // What the kitchen changed by hand. Everything above is the event's own;
  // shared/kitchen-beo.ts lays the changes over it.
  edits: kitchenBeoEditsSchema.default({ changes: noKitchenChanges, updatedAt: null }),
});
export type KitchenEventMenu = z.infer<typeof kitchenEventMenuSchema>;

// The kitchen's drinks: the items of the event's non-alcoholic drink
// packages (a backup in use as its own line), then their drink menu items and
// custom drinks by name. Alcoholic packages and event-only bar items are left
// out.
type DrinkPackageForKitchen = {
  type: DrinkType;
  packageId?: string;
  // A primary's shortfall is what no stock covers: still served, so counted.
  rows: readonly { itemId?: string; itemName: string; quantity: number; unit: string; shortfall: number; backupNumber?: number | null }[];
  menuItems: readonly { recipeId?: string; name: string }[];
  customDrinks: readonly string[];
};
// What a kitchen drink is, to find its note: a bar item, a drink
// menu item (a recipe) or a custom drink by name.
export type KitchenDrinkLine = { kind: "bar"; itemId: string } | { kind: "menu"; recipeId: string } | { kind: "custom"; name: string };
export function kitchenDrinks(
  packages: readonly DrinkPackageForKitchen[],
  noteOf: (packageId: string, line: KitchenDrinkLine) => string = () => "",
): KitchenEventDrink[] {
  const drinks = packages
    .filter((pack) => pack.type === "non_alcoholic")
    .flatMap((pack) => {
      const note = (line: KitchenDrinkLine) => (pack.packageId ? noteOf(pack.packageId, line) : "");
      return [
        ...pack.rows
          .map((row) => ({ row, quantity: row.quantity + row.shortfall }))
          .filter(({ quantity }) => quantity > 0)
          .map(({ row, quantity }) => ({
            key: [pack.packageId ?? "", "bar", row.itemId ?? row.itemName, ...(row.backupNumber ? [row.backupNumber] : [])].join(":"),
            name: row.itemName,
            amount: [quantity, row.unit in units ? unitLabel(row.unit as Unit) : row.unit].filter(Boolean).join(" "),
            // A backup in use has no note of its own.
            beoNote: row.itemId && !row.backupNumber ? note({ kind: "bar", itemId: row.itemId }) : "",
          })),
        ...pack.menuItems.map((item) => ({ key: [pack.packageId ?? "", "menu", item.recipeId ?? item.name].join(":"), name: item.name, amount: "", beoNote: item.recipeId ? note({ kind: "menu", recipeId: item.recipeId }) : "" })),
        ...pack.customDrinks.map((name) => ({ key: [pack.packageId ?? "", "custom", name].join(":"), name, amount: "", beoNote: note({ kind: "custom", name }) })),
      ];
    });
  // The same drink twice in a package keeps two keys.
  const seen = new Map<string, number>();
  return drinks.map((drink) => {
    const times = (seen.get(drink.key) ?? 0) + 1;
    seen.set(drink.key, times);
    return times > 1 ? { ...drink, key: `${drink.key}#${times}` } : drink;
  });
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
