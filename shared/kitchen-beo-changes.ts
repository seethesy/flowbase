import { z } from "zod";
import { kitchenDisplaySchema } from "./kitchen-menu";
import { id, text, timestamp } from "./schema-primitives";

// What the kitchen changed on an event's Kitchen BEO by hand. Only the changed
// values are stored, by line, and laid over the page made from the event each time
// it is read (shared/kitchen-beo.ts): never a copy of the page. A changed value is
// stored with what the event said then, so a later change of the event shows
// beside it.

// What a dish's quantity counts. Menus give pieces and servings; the kitchen can
// pick any.
export const kitchenUnits = ["pieces", "servings", "per guest", "trays", "pans", "platters", "bowls", "dozen", "lb"] as const;
export const kitchenUnitSchema = z.enum(["", ...kitchenUnits]);
export type KitchenUnit = z.infer<typeof kitchenUnitSchema>;
const oneOf: Partial<Record<KitchenUnit, string>> = { pieces: "piece", servings: "serving", trays: "tray", pans: "pan", platters: "platter", bowls: "bowl" };
// "1 piece", "2 pieces".
export const kitchenUnitText = (quantity: string, unit: KitchenUnit): string => (quantity === "1" ? oneOf[unit] ?? unit : unit);

const MAX_KEY = 300;
const key = z.string().max(MAX_KEY);
// The event's own words, as long as they come.
const fromEvent = z.string().max(100_000);
const changed = <V extends z.ZodType, E extends z.ZodType>(value: V, event: E) => z.object({ value, event });

// A number in any way a kitchen writes it: "260", "12.5", "2 to 3".
const amount = z.object({ quantity: text(20), unit: kitchenUnitSchema });
export type KitchenAmount = z.infer<typeof amount>;
const dishName = text(200).min(1, "Enter a name for every dish.");
const dishNotes = text(1000);
const drinkName = text(200).min(1, "Enter a name for every drink.");
const drinkAmount = text(60);

const tag = z.object({ tone: z.enum(["allergy", "dietary"]), label: text(120).min(1) });
// Who took the tag off; the server fills it in.
const removedTag = tag.extend({ by: z.string().max(300).default("") });
export type KitchenTagChange = z.infer<typeof tag>;
const MAX_TAGS = 60;
const tagChanges = {
  addedTags: z.array(tag).max(MAX_TAGS).optional(),
  removedTags: z.array(removedTag).max(MAX_TAGS).optional(),
};

export const kitchenLineChangeSchema = z.object({
  amount: changed(amount, z.object({ quantity: fromEvent, unit: kitchenUnitSchema })).optional(),
  name: changed(dishName, fromEvent).optional(),
  notes: changed(dishNotes, fromEvent).optional(),
  // The course it was moved to, by the name the event's menu gives the course.
  course: changed(key, key).optional(),
  hidden: z.literal(true).optional(),
  ...tagChanges,
});
export type KitchenLineChange = z.infer<typeof kitchenLineChangeSchema>;

// A dish on this Kitchen BEO only. One from the recipe book has the recipe's own
// tags (the server keeps them current); a typed one has none of its own.
export const kitchenAddedDishSchema = z.object({
  id,
  recipeId: id.nullable(),
  course: key,
  name: dishName,
  amount,
  notes: dishNotes,
  allergens: z.array(z.string().max(200)).max(100).default([]),
  dietaryTags: z.array(z.string().max(200)).max(100).default([]),
  ...tagChanges,
});
export type KitchenAddedDish = z.infer<typeof kitchenAddedDishSchema>;

const drinkChange = z.object({
  name: changed(drinkName, fromEvent).optional(),
  amount: changed(drinkAmount, fromEvent).optional(),
  hidden: z.literal(true).optional(),
});
export type KitchenDrinkChange = z.infer<typeof drinkChange>;
const addedDrink = z.object({ id, name: drinkName, amount: drinkAmount });
export type KitchenAddedDrink = z.infer<typeof addedDrink>;

const courseChange = z.object({
  name: changed(text(100).min(1, "Enter a name for every course."), fromEvent).optional(),
  // The event has no time for a course.
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.").optional(),
  style: changed(kitchenDisplaySchema, kitchenDisplaySchema).optional(),
});
export type KitchenCourseChange = z.infer<typeof courseChange>;

export const kitchenBeoChangesSchema = z.object({
  lines: z.record(key, kitchenLineChangeSchema).default({}),
  added: z.array(kitchenAddedDishSchema).max(200).default([]),
  // The courses and the keys of a course's lines, in the order the kitchen put them.
  courses: z.record(key, courseChange).default({}),
  courseOrder: z.array(key).max(200).default([]),
  lineOrder: z.record(key, z.array(key).max(500)).default({}),
  drinks: z.record(key, drinkChange).default({}),
  addedDrinks: z.array(addedDrink).max(200).default([]),
  // Written over the event's notes, as plain text.
  notes: changed(text(20_000), fromEvent).nullable().default(null),
});
export type KitchenBeoChanges = z.infer<typeof kitchenBeoChangesSchema>;
export const noKitchenChanges: KitchenBeoChanges = { lines: {}, added: [], courses: {}, courseOrder: [], lineOrder: {}, drinks: {}, addedDrinks: [], notes: null };

export const kitchenBeoEditsSchema = z.object({
  changes: kitchenBeoChangesSchema,
  // The version a save is checked against; null before the first save.
  updatedAt: timestamp.nullable(),
});
export type KitchenBeoEdits = z.infer<typeof kitchenBeoEditsSchema>;

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");
// PUT /api/kitchen/events/<id>. `loadedAt` is the version the person's changes
// started from. Food Ready By is the event's own time, sent only when it was
// changed, with the time the person saw.
export const kitchenBeoInputSchema = z.object({
  changes: kitchenBeoChangesSchema,
  foodReady: changed(time.nullable(), time.nullable()).optional(),
  loadedAt: timestamp.nullable(),
}).strict();
export type KitchenBeoInput = z.input<typeof kitchenBeoInputSchema>;
