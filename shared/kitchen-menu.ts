import { z } from "zod";
import { linePiecesSchema, typedPiecesSchema } from "./pieces";
import { recipeKindSchema } from "./recipes";
import { id, text, timestamp } from "./schema-primitives";
import { taskStatusSchema } from "./tasks";

// The kitchen menu: the kitchen's view of one event, matching the BEO's
// Food Setup section. Dishes come from the mapped proposal; the Kitchen Lead plans
// quantities and assigns prep as kitchen tasks.
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.");

// How a dish is served: picked per menu line from this short list,
// blank allowed. Shown as Display on the kitchen menu page.
export const kitchenDisplays = ["passed", "plated", "buffet", "stationed"] as const;
export const kitchenDisplaySchema = z.enum(["", ...kitchenDisplays]);
export type KitchenDisplay = z.infer<typeof kitchenDisplaySchema>;
export const kitchenDisplayLabels: Record<(typeof kitchenDisplays)[number], string> = {
  passed: "Passed",
  plated: "Plated",
  buffet: "Buffet",
  stationed: "Stationed",
};

export const kitchenLineInputSchema = z.object({
  recipeId: id,
  // Course, e.g. Mains. Defaults to the dish's recipe category.
  course: text(100).default(""),
  // null is TBD.
  plannedQuantity: z.number().finite().min(0).max(1_000_000).nullable().optional(),
  notes: text(1000).default(""),
});
export const kitchenAddSchema = z.union([kitchenLineInputSchema, z.object({ packageId: id }).strict()]);
export type KitchenLineInput = z.input<typeof kitchenAddSchema>;

export const kitchenLineUpdateSchema = z
  .object({
    course: text(100).min(1, "Enter a course."),
    plannedQuantity: z.number().finite().min(0).max(1_000_000).nullable(),
    notes: text(1000),
    // Typed over the recommended pieces; null goes back to them. Like Display,
    // not a planning change.
    pieces: typedPiecesSchema.nullable(),
    // How the dish is served; not a planning change.
    display: kitchenDisplaySchema,
  })
  .partial()
  .strict();
export type KitchenLineUpdate = z.infer<typeof kitchenLineUpdateSchema>;

// New York time on the event date; null clears it.
export const kitchenTimesInputSchema = z.object({ leavesKitchenTime: time.nullable() });
export type KitchenTimesInput = z.infer<typeof kitchenTimesInputSchema>;

export const kitchenLineSchema = z.object({
  // The event card shows insertion order across kitchen courses.
  menuOrder: z.number().optional(),
  id,
  recipeId: id,
  // A recipe or a menu item; a menu item has no ingredients, so it adds
  // nothing to prep or order lists.
  kind: recipeKindSchema.default("recipe"),
  name: z.string(),
  course: z.string(),
  // Servings, which ingredient needs are worked out from.
  plannedQuantity: z.number().nullable(),
  tbd: z.boolean(),
  // Only on an item with pieces per guest.
  pieces: linePiecesSchema.nullish(),
  notes: z.string(),
  display: kitchenDisplaySchema.default(""),
  allergens: z.array(z.string()),
  dietaryTags: z.array(z.string()),
  // Has a yield, so scaled ingredients can be worked out.
  scalable: z.boolean(),
  generated: z.boolean(),
  edited: z.boolean(),
  // Who added a dish by hand (its Added tag); null for a generated one.
  addedBy: z.string().nullable().default(null),
});
export type KitchenLine = z.infer<typeof kitchenLineSchema>;

export const kitchenTaskSchema = z.object({
  id,
  title: z.string(),
  status: taskStatusSchema,
  assignees: z.array(z.object({ id, name: z.string() })),
});
export type KitchenTask = z.infer<typeof kitchenTaskSchema>;

export const kitchenMenuSchema = z.object({
  eventId: id,
  exists: z.boolean(),
  // The event's servings count, falling back to its guest count.
  servings: z.number().int().nullable(),
  // Food leaves the kitchen, and the crew's arrival at the venue.
  leavesKitchenAt: timestamp.nullable(),
  leavesKitchenTime: time.nullable(),
  venueArrivalAt: timestamp.nullable(),
  courses: z.array(z.object({ course: z.string(), lines: z.array(kitchenLineSchema) })),
  // Kitchen tasks on this event, newest first.
  tasks: z.array(kitchenTaskSchema),
  generatedAt: timestamp.nullable(),
  // The version of the proposal the dishes come from, and the event's
  // food service style (the Kitchen's view).
  proposalVersion: z.number().int().nullable().default(null),
  serviceStyle: z.string().default(""),
  canEdit: z.boolean(),
  // The Kitchen Lead and managers hand out prep tasks.
  canAssign: z.boolean(),
});
export type KitchenMenu = z.infer<typeof kitchenMenuSchema>;

export type KitchenLineValue = {
  recipeId: string;
  name: string;
  course: string;
  plannedQuantity: number | null;
  notes: string;
};
export const sameKitchenValue = (a: KitchenLineValue, b: KitchenLineValue) =>
  a.recipeId === b.recipeId &&
  a.course === b.course &&
  a.plannedQuantity === b.plannedQuantity &&
  a.notes === b.notes;
export const kitchenValueLabel = (value: KitchenLineValue) => value.name;
export const kitchenValueSummary = (value: KitchenLineValue) =>
  `${value.plannedQuantity === null ? "TBD" : value.plannedQuantity} × ${value.name} (${value.course})`;
