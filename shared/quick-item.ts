import { z } from "zod";
import { id } from "./schema-primitives";
import { unitSchema } from "./units";

// Adding an item to Inventory from the list that picks one: an ingredient on a
// recipe's line (the kitchen list), or a supply among a recipe's associated
// items (the master list). Only what it can't be saved without, plus its
// category; the rest is filled in on the item's page.
export const quickItemSchema = z.object({
  list: z.enum(["kitchen", "master"]),
  name: z.string().trim().min(1, "Name is required.").max(200),
  categoryId: id.nullable().default(null),
  purchaseUnit: unitSchema,
}).strict();
export type QuickItem = z.input<typeof quickItemSchema>;
export type QuickItemParsed = z.output<typeof quickItemSchema>;
export type QuickItemList = QuickItemParsed["list"];

// The same name whatever its capitals and spaces: "SAFFRON " is "Saffron".
export const nameKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
