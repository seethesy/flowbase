import { z } from "zod";
import { id } from "./schema-primitives";

const details = z.object({
  name: z.string().trim().min(1).max(120),
  clientDescription: z.string().max(1000).default(""),
  mode: z.enum(["per_guest", "flat"]),
  priceCents: z.number().int().min(0).max(100_000_000),
});

export const foodPackageInputSchema = details.extend({
  menuItems: z.array(id).min(1).max(300).refine((ids) => new Set(ids).size === ids.length, "Choose each dish once."),
});
export type FoodPackageInput = z.output<typeof foodPackageInputSchema>;

const dish = z.object({ recipeId: id, name: z.string().max(200) });
export const foodPackageSchema = details.extend({
  id, archived: z.boolean(),
  menuItems: z.array(dish.extend({ archived: z.boolean() })),
});
export type FoodPackage = z.output<typeof foodPackageSchema>;

// Store the names as quoted. Neither a rename nor an archive changes a version.
export const foodPackageCopySchema = details.extend({ id, menuItems: z.array(dish).min(1).max(300) });
export type FoodPackageCopy = z.output<typeof foodPackageCopySchema>;
export const packageCents = (pack: FoodPackageCopy, guests: number | null) =>
  pack.priceCents * (pack.mode === "flat" ? 1 : guests ?? 0);
export const availableFoodPackages = (packs: FoodPackage[]) =>
  packs.filter((pack) => !pack.archived && pack.menuItems.length && pack.menuItems.every((item) => !item.archived));
export const packageLabel = (pack: FoodPackageCopy) =>
  [pack.name, pack.clientDescription, pack.menuItems.map((dish) => dish.name).join(", ")].filter(Boolean).join(" — ");
