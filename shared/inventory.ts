import { z } from "zod";
import { id, text, timestamp } from "./schema-primitives";
import { convert, units, unitSchema, type ItemConversions, type Unit } from "./units";

// Inventory (item model, sections, ingredient catalog,
// stock ledger, counts, cost history, bar stock),
// shared by the API and the app. One item model covers rentals, decor, kitchen
// ingredients, bar stock, disposables and non-stock service offerings. Kind-specific
// fields live in typed sub-records so later tickets extend them without touching
// the base item.
const quantity = z.number().finite().min(0).max(1_000_000);
const cents = z.number().int().min(0).max(100_000_000);

export const itemKindSchema = z.enum(["rental", "consumable", "service"]);
export type ItemKind = z.infer<typeof itemKindSchema>;
export const rentalSubtypeSchema = z.enum([
  "equipment",
  "furniture",
  "linen",
  "tableware",
  "glassware",
  "bar",
  "decor",
]);
export const consumableSubtypeSchema = z.enum(["ingredient", "bar", "supply"]);
export const subtypesByKind = {
  rental: rentalSubtypeSchema.options,
  consumable: consumableSubtypeSchema.options,
  service: [],
} as const satisfies Record<ItemKind, readonly string[]>;

// The three inventory lists, each its own table. Master holds every
// rental, service and supply; Bar holds drinks; Kitchen holds ingredients. An
// item's list follows from its kind and subtype.
export const inventoryListSchema = z.enum(["master", "bar", "kitchen"]);
export type InventoryList = z.infer<typeof inventoryListSchema>;
export const inventoryListLabels: Record<InventoryList, string> = {
  master: "Inventory",
  bar: "Bar Inventory",
  kitchen: "Kitchen Ingredients",
};
export const inventoryListOf = (item: {
  kind: ItemKind;
  subtype: string | null;
}): InventoryList =>
  item.kind === "consumable" && item.subtype === "bar"
    ? "bar"
    : item.kind === "consumable" && item.subtype === "ingredient"
      ? "kitchen"
      : "master";
// Master items always read "Rental". Their kind is the internal stock
// tracking: returned after events (rental), used up at events (a supply) or not
// stocked (service).
export const stockTrackingSchema = z.enum(["returned", "used_up", "not_stocked"]);
export type StockTracking = z.infer<typeof stockTrackingSchema>;
export const stockTrackingLabels: Record<StockTracking, string> = {
  returned: "Returned After Events",
  used_up: "Used Up At Events",
  not_stocked: "Not Stocked",
};
export const stockTrackingOf = (kind: ItemKind): StockTracking =>
  kind === "rental" ? "returned" : kind === "consumable" ? "used_up" : "not_stocked";
export const kindForTracking: Record<StockTracking, ItemKind> = {
  returned: "rental",
  used_up: "consumable",
  not_stocked: "service",
};

// The classification kind shown in the Category picker. Bar stock keeps its
// imported free-text category (e.g. Liquor) independently of this hierarchy.
export const classificationKind = (item: { kind: ItemKind; subtype: string | null }) =>
  item.kind === "consumable" ? (item.subtype ?? "supply") : item.kind;
export const inventoryCategorySchema = z.object({
  id,
  kind: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
  archivedAt: timestamp.nullable(),
});
export const inventoryTypeSchema = z.object({
  id,
  categoryId: id,
  name: z.string(),
  sortOrder: z.number().int(),
  archivedAt: timestamp.nullable(),
});
export const classificationInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  sortOrder: z.number().int().min(0).optional(),
});

// Who pulls an item for an event by default; pull lists use
// it. Imported sheets carry it per item.
export const pullOwners = ["pull_lead", "production_lead", "sales_manager"] as const;
export const pullOwnerSchema = z.enum(pullOwners);
export type PullOwner = z.infer<typeof pullOwnerSchema>;
export const pullOwnerLabels: Record<PullOwner, string> = {
  pull_lead: "Pull Lead",
  production_lead: "Production Lead",
  sales_manager: "Sales Manager",
};

// Follow-ups an import leaves on an item: data the source row
// lacked. Staff clear a flag by fixing the item.
export const itemFlags = [
  "needs_category",
  "needs_count",
  "needs_cost",
  "confirm_location",
] as const;
export const itemFlagSchema = z.enum(itemFlags);
export type ItemFlag = z.infer<typeof itemFlagSchema>;
export const itemFlagLabels: Record<ItemFlag, string> = {
  needs_category: "Needs Category",
  needs_count: "Needs Count",
  needs_cost: "Needs Cost",
  confirm_location: "Confirm Location",
};

export const ratioBasisSchema = z.enum(["per_guest", "per_table", "per_event"]);
export type RatioBasis = z.infer<typeof ratioBasisSchema>;
export const ratioBasisLabels: Record<RatioBasis, string> = {
  per_guest: "per guest",
  per_table: "per table",
  per_event: "per event",
};

// Built-in lists until business settings make them configurable.
export const ingredientCategories = [
  "Dairy",
  "Bread",
  "Produce",
  "Meat",
  "Frozen Food",
  "Dry Goods",
];
// The US major food allergens. Dishes carry them (shared/recipes.ts);
// ingredients no longer show them, but keep any already saved.
export const allergenSchema = z.enum([
  "milk",
  "eggs",
  "fish",
  "shellfish",
  "tree_nuts",
  "peanuts",
  "wheat",
  "soy",
  "sesame",
]);
export type Allergen = z.infer<typeof allergenSchema>;
export const allergenLabels: Record<Allergen, string> = {
  milk: "Milk",
  eggs: "Eggs",
  fish: "Fish",
  shellfish: "Shellfish",
  tree_nuts: "Tree nuts",
  peanuts: "Peanuts",
  wheat: "Wheat",
  soy: "Soy",
  sesame: "Sesame",
};

// Bar stock, following the bar inventory masterlist. Built-in lists
// until business settings make them configurable.
export const barCategories = [
  "Beer",
  "Wine",
  "Champagne",
  "Liquor",
  "Cordials",
  "Mixers & Juices",
  "Garnishes",
  "Soft Beverages",
];
// Wine and liquor are split further; other bar categories have no subcategory.
export const barSubcategories: Record<string, string[]> = {
  Wine: ["White", "Red"],
  Liquor: ["Vodka", "Tequila", "Gin", "Rum", "Whiskey", "Cognac"],
};
export const barTierSchema = z.enum(["rail", "mid", "high", "premium"]);
export type BarTier = z.infer<typeof barTierSchema>;
export const barTierLabels: Record<BarTier, string> = {
  rail: "Rail",
  mid: "Mid",
  high: "High",
  premium: "Premium",
};
// Bar counts round to the nearest half for beer and wine and the nearest quarter
// for liquor (masterlist). Other bar stock is counted as entered.
export function barCountStep(category: string): number | null {
  if (["Beer", "Wine", "Champagne"].includes(category)) return 0.5;
  if (["Liquor", "Cordials"].includes(category)) return 0.25;
  return null;
}
export const fitsCountStep = (quantity: number, step: number | null) =>
  step === null ||
  Math.abs(quantity / step - Math.round(quantity / step)) < 1e-9;
export const barContainerSchema = z.enum(["bottle", "can", "keg"]);
export type BarContainer = z.infer<typeof barContainerSchema>;
export const barContainerLabels: Record<BarContainer, string> = {
  bottle: "Bottle",
  can: "Can",
  keg: "Keg",
};
export const barDetailsSchema = z.object({
  // Brand or varietal, e.g. Tito's or Pinot Grigio.
  brand: text(200).default(""),
  // Wine and liquor only (barSubcategories).
  subcategory: text(100).default(""),
  container: barContainerSchema.nullable().default(null),
  // The item to reorder when its tier runs short. Left out, a save
  // keeps the stored value.
  housePick: z.boolean().optional(),
});
const isBarStock = (item: { kind: ItemKind; subtype: string | null }) =>
  item.kind === "consumable" && item.subtype === "bar";

const eachSizeSchema = z.object({
  quantity: z.number().finite().positive().max(1_000_000),
  unit: unitSchema,
});
export const rentalDetailsSchema = z.object({
  // Price to the client for one unit, when the item is priced on its own.
  priceCents: cents.nullable().default(null),
  internalCostCents: cents.nullable().optional(),
  replacementCostCents: cents.nullable().optional(),
  dimensions: text(200).default(""),
  colors: z
    .array(z.string().trim().min(1).max(60))
    .max(100)
    .default([])
    .refine(
      (colors) =>
        new Set(colors.map((color) => color.toLowerCase())).size ===
        colors.length,
      "Each color must be unique.",
    ),
  // Text a new rental is made with becomes the item's first Company note.
  // Ignored on update: notes are written on the item's Notes card.
  notes: text(5000).default(""),
  assemblyNotes: text(5000).default(""),
  bufferDaysBefore: z.number().int().min(0).max(30).default(1),
  bufferDaysAfter: z.number().int().min(0).max(30).default(1),
  // Sub-rental: the vendor the item is rented from. A rental
  // with a vendor is available on request, never owned stock.
  vendorId: id.nullable().default(null),
  // Where an owned item is bought from, e.g. a store or distributor. Not
  // a sub-rental: the item stays owned stock. Omitted keeps the stored value.
  supplierId: id.nullable().optional(),
  // What the vendor charges for one. Hidden like the other rental costs; omitted
  // keeps the stored value.
  vendorCostCents: cents.nullable().optional(),
  // Days' notice the vendor needs.
  leadTimeDays: z.number().int().min(0).max(365).nullable().default(null),
  components: z
    .array(z.object({ itemId: id, quantity: quantity.positive() }))
    .max(100)
    .default([]),
});
export const includedItemSchema = z.object({
  itemId: id,
  quantity: quantity.positive(),
  basis: z.enum(["per_guest", "per_event"]),
});
export const serviceDetailsSchema = z
  .object({
    priceCents: cents.nullable().default(null),
    priceBasis: ratioBasisSchema.default("per_event"),
    pricedByQuote: z.boolean().default(false),
    includes: z.array(includedItemSchema).max(100).default([]),
    addons: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(200),
          priceCents: cents,
        }),
      )
      .max(50)
      .default([]),
  })
  .superRefine((service, ctx) => {
    if (service.pricedByQuote && service.priceCents !== null)
      ctx.addIssue({
        code: "custom",
        path: ["priceCents"],
        message: "A quoted service has no fixed price.",
      });
  });
export const consumableDetailsInputSchema = z.object({
  // How it is bought: a case of packCount × eachSize (12 × 750 ml), a 50 lb bag
  // (purchaseUnit lb), a dozen eggs.
  purchaseUnit: unitSchema,
  packCount: z.number().int().positive().max(10_000).nullable().default(null),
  // What one "each" weighs or holds; also the count ↔ weight conversion
  // (1 chicken breast ≈ 8 oz).
  eachSize: eachSizeSchema.nullable().default(null),
  recipeUnit: unitSchema.nullable().default(null),
  // Cost of one purchase unit. FT+ only: omitted keeps the stored cost.
  unitCostCents: cents.nullable().optional(),
  // Who this cost is from, kept with the price in the cost history and never on
  // the item. Left out or null, the price records no vendor: the preferred
  // vendor is never assumed.
  costVendorId: id.nullable().optional(),
  preferredVendor: text(200).default(""),
  // The preferred vendor from the directory. When set, preferredVendor
  // is saved as the vendor's name.
  preferredVendorId: id.nullable().default(null),
  // In the item's stock unit.
  parLevel: quantity.nullable().default(null),
  allergens: z.array(allergenSchema).max(20).default([]),
  // Where it is normally kept, and its shelf position there: count mode
  // lists items in this order.
  storageSectionId: id.nullable().default(null),
  storageOrder: z.number().int().min(0).max(100_000).nullable().default(null),
});

const ratioSchema = z.object({
  quantity: z.number().finite().positive().max(10_000),
  basis: ratioBasisSchema,
});

export const itemInputSchema = z
  .object({
    kind: itemKindSchema,
    // Checked against the kind below; services have none.
    subtype: z.string().nullable().default(null),
    code: text(60).default(""),
    name: z.string().trim().min(1, "Name is required.").max(200),
    item: text(200).optional(),
    subitem: text(200).optional(),
    category: text(100).default(""),
    categoryId: id.nullable().optional(),
    typeId: id.nullable().optional(),
    description: text(5000).default(""),
    // The unit stock is counted in.
    unit: unitSchema.default("each"),
    // Display grouping, e.g. "Table Linens" over Standard, Premium and Platinum.
    group: text(100).default(""),
    // Second level under the category in the source sheets, e.g.
    // Category "On-site Kitchen", Subcategory "Heating". Omitted keeps the stored
    // value, like the three below.
    subcategory: text(100).optional(),
    pullOwner: pullOwnerSchema.nullable().optional(),
    flags: z.array(itemFlagSchema).max(itemFlags.length).optional(),
    color: text(60).default(""),
    tier: text(60).default(""),
    ratio: ratioSchema.nullable().default(null),
    active: z.boolean().default(true),
    rental: rentalDetailsSchema.optional(),
    consumable: consumableDetailsInputSchema.optional(),
    service: serviceDetailsSchema.optional(),
    bar: barDetailsSchema.optional(),
  })
  .superRefine((item, ctx) => {
    if (item.item !== undefined && !item.item.trim())
      ctx.addIssue({ code: "custom", path: ["item"], message: "Item is required." });
    if (item.item !== undefined && [item.item, item.subitem].filter(Boolean).join(" – ").length > 200)
      ctx.addIssue({ code: "custom", path: ["item"], message: "Item and Subitem together must be 200 characters or fewer." });
    const subtypes: readonly string[] = subtypesByKind[item.kind];
    const valid =
      item.kind === "service"
        ? item.subtype === null
        : item.subtype !== null && subtypes.includes(item.subtype);
    if (!valid)
      ctx.addIssue({
        code: "custom",
        path: ["subtype"],
        message:
          item.kind === "service"
            ? "Services have no subtype."
            : `Pick a ${item.kind} subtype.`,
      });
    if (item.kind === "consumable" && !item.consumable)
      ctx.addIssue({
        code: "custom",
        path: ["consumable"],
        message: "Purchase details are required.",
      });
    if (
      item.rental &&
      !item.rental.vendorId &&
      (item.rental.leadTimeDays !== null ||
        (item.rental.vendorCostCents ?? null) !== null)
    )
      ctx.addIssue({
        code: "custom",
        path: ["rental", "vendorId"],
        message: "Pick the vendor this item is rented from.",
      });
    if (item.rental?.components.length && item.subtype !== "decor")
      ctx.addIssue({
        code: "custom",
        path: ["rental", "components"],
        message: "Only decor items have kit components.",
      });
    const references = item.rental?.components ?? item.service?.includes ?? [];
    if (
      new Set(references.map((line) => line.itemId)).size !== references.length
    )
      ctx.addIssue({
        code: "custom",
        message: "Include each component only once.",
      });
    for (const kind of itemKindSchema.options)
      if (kind !== item.kind && item[kind])
        ctx.addIssue({
          code: "custom",
          path: [kind],
          message: `Only ${kind} items have ${kind} details.`,
        });
    if (item.consumable?.purchaseUnit === "case" && !item.consumable.packCount)
      ctx.addIssue({
        code: "custom",
        path: ["consumable", "packCount"],
        message: "Enter how many are in a case.",
      });
    if (item.bar && !isBarStock(item))
      ctx.addIssue({
        code: "custom",
        path: ["bar"],
        message: "Only bar stock has bar details.",
      });
    if (isBarStock(item)) {
      if (!barCategories.includes(item.category))
        ctx.addIssue({
          code: "custom",
          path: ["category"],
          message: "Pick a bar category.",
        });
      if (item.tier && !barTierSchema.safeParse(item.tier).success)
        ctx.addIssue({
          code: "custom",
          path: ["tier"],
          message: "The tier is rail, mid, high or premium.",
        });
      const subcategories = barSubcategories[item.category];
      if (
        item.bar?.subcategory &&
        !subcategories?.includes(item.bar.subcategory)
      )
        ctx.addIssue({
          code: "custom",
          path: ["bar", "subcategory"],
          message: subcategories
            ? `Pick ${subcategories.slice(0, -1).join(", ")} or ${subcategories.at(-1)}.`
            : "Only wine and liquor have a subcategory.",
        });
    }
  });
export type ItemInput = z.input<typeof itemInputSchema>;
export type ItemInputParsed = z.output<typeof itemInputSchema>;

export const stockLevelSchema = z.object({
  sectionId: id,
  sectionName: z.string(),
  quantity: z.number(),
  color: text(60).optional(),
});
export const itemSchema = z.object({
  id,
  // Which of the three lists (tables) holds it.
  list: inventoryListSchema,
  kind: itemKindSchema,
  subtype: z.string().nullable(),
  code: z.string(),
  name: z.string(),
  item: z.string().default(""),
  subitem: z.string().default(""),
  category: z.string(),
  categoryId: id.nullable().default(null),
  typeId: id.nullable().default(null),
  description: z.string(),
  unit: unitSchema,
  group: z.string(),
  subcategory: z.string(),
  pullOwner: pullOwnerSchema.nullable(),
  flags: z.array(itemFlagSchema),
  color: z.string(),
  tier: z.string(),
  ratio: ratioSchema.nullable(),
  active: z.boolean(),
  rental: rentalDetailsSchema
    .extend({
      vendorName: z.string().nullable().default(null),
      supplierName: z.string().nullable().default(null),
    })
    .nullable(),
  consumable: consumableDetailsInputSchema
    .omit({ costVendorId: true })
    .extend({
      // null, with costHidden, when the caller isn't FT+.
      unitCostCents: z.number().int().nullable(),
      costHidden: z.boolean(),
      storageSectionName: z.string().nullable(),
    })
    .nullable(),
  service: serviceDetailsSchema.nullable(),
  // Bar stock only (consumable, subtype bar).
  bar: barDetailsSchema.extend({ housePick: z.boolean().default(false) }).nullable(),
  // Per-section quantities; services never have stock.
  stock: z.array(stockLevelSchema),
  totalQuantity: z.number(),
  // null without a par level.
  belowPar: z.boolean().nullable(),
  // The latest count of any of its stock, and who counted it (their
  // name), null before the first.
  lastCountedAt: timestamp.nullable().optional(),
  lastCountedBy: z.string().nullable().optional(),
  archivedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type InventoryItem = z.infer<typeof itemSchema>;

// Locations (replacing the sections): where stock lives. Master
// and Bar stock is kept per location (Admin-editable, Vendor means sub-rented);
// kitchen ingredients keep their own storage list (Fridge, Freezer, Pantry). The
// API still names a location a section (sectionId) where the shape predates it.
export const sectionKindSchema = z.enum(["location", "storage"]);
export type SectionKind = z.infer<typeof sectionKindSchema>;
export const sectionKindLabels: Record<SectionKind, string> = {
  location: "Locations",
  storage: "Kitchen Storage",
};
export const sectionInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required.").max(100),
  kind: sectionKindSchema,
});
export const sectionRenameSchema = sectionInputSchema.pick({ name: true });
// Admin reorders a list by sending its ids in the new order.
export const sectionOrderSchema = z.object({
  kind: sectionKindSchema,
  ids: z.array(id).min(1).max(200),
});
export const sectionSchema = z.object({
  id,
  name: z.string(),
  kind: sectionKindSchema,
  sortOrder: z.number().int().optional(),
  totalQuantity: z.number(),
  archivedAt: timestamp.nullable(),
});
export type Section = z.infer<typeof sectionSchema>;
// Services are never stocked; ingredients sit in kitchen storage, everything else
// at a location.
export const sectionKindFor = (item: {
  kind: ItemKind;
  subtype: string | null;
}): SectionKind | null =>
  item.kind === "service"
    ? null
    : inventoryListOf(item) === "kitchen"
      ? "storage"
      : "location";

// The stock ledger. Every quantity change is a movement of one item in
// one section with a signed quantity; on-hand is their sum.
export const movementTypeSchema = z.enum([
  "receive",
  "adjust",
  "count",
  "transfer",
  "pull",
  "return",
  "damage_loss",
  "consume",
]);
export type MovementType = z.infer<typeof movementTypeSchema>;
export const movementTypeLabels: Record<MovementType, string> = {
  receive: "Received",
  adjust: "Adjustment",
  count: "Count",
  transfer: "Transfer",
  pull: "Pulled for Event",
  return: "Returned From Event",
  damage_loss: "Damage / Loss",
  consume: "Used",
};
// Which way each type moves stock; adjustments, counts, transfers and corrections
// can go either way.
export const movementDirection: Record<MovementType, 1 | -1 | 0> = {
  receive: 1,
  return: 1,
  pull: -1,
  damage_loss: -1,
  consume: -1,
  adjust: 0,
  count: 0,
  transfer: 0,
};
export const movementLinkTypeSchema = z.enum(["event", "order", "import"]);
export const movementSchema = z.object({
  id,
  itemId: id,
  sectionId: id,
  sectionName: z.string(),
  color: text(60).optional(),
  type: movementTypeSchema,
  // Signed: positive adds stock to the section.
  quantity: z.number(),
  reason: z.string(),
  // Both halves of a transfer share it.
  transferId: id.nullable(),
  // Set on a correction: the movement it corrects.
  correctsId: id.nullable(),
  // Corrections of this movement, oldest first.
  correctedBy: z.array(id),
  link: z.object({ type: movementLinkTypeSchema, id }).nullable(),
  createdBy: id.nullable(),
  // Who recorded it; null for a person who is gone and for the system.
  createdByName: z.string().nullable(),
  createdAt: timestamp,
});
export type StockMovement = z.infer<typeof movementSchema>;

// Movements entered by hand. Counts and transfers have their own inputs; pulls,
// returns and usage are linked to an event when there is one.
export const manualMovementTypes = [
  "receive",
  "adjust",
  "damage_loss",
  "consume",
  "pull",
  "return",
] as const satisfies readonly MovementType[];
const signedQuantity = z.number().finite().min(-1_000_000).max(1_000_000);
export const movementInputSchema = z
  .object({
    color: text(60).default(""),
    type: z.enum(manualMovementTypes),
    sectionId: id,
    // How many, for a type with a direction; the signed change for an adjustment.
    quantity: signedQuantity.refine((value) => value !== 0, {
      message: "Enter a quantity other than zero.",
    }),
    reason: text(500).default(""),
    eventId: id.nullable().default(null),
  })
  .superRefine((movement, ctx) => {
    if (movementDirection[movement.type] !== 0 && movement.quantity < 0)
      ctx.addIssue({
        code: "custom",
        path: ["quantity"],
        message: "Enter how many; the type sets the direction.",
      });
    if (movement.type === "adjust" && !movement.reason)
      ctx.addIssue({
        code: "custom",
        path: ["reason"],
        message: "Give a reason for the adjustment.",
      });
  });
export type MovementInput = z.input<typeof movementInputSchema>;
// What the movement should have been. The difference is recorded as a
// new movement linked to it; the original is never changed.
export const correctionInputSchema = z.object({
  quantity: signedQuantity,
  reason: z
    .string()
    .trim()
    .min(1, "Give a reason for the correction.")
    .max(500),
});
export type CorrectionInput = z.input<typeof correctionInputSchema>;

export const transferInputSchema = z
  .object({
    color: text(60).default(""),
    fromSectionId: id,
    toSectionId: id,
    quantity: quantity.positive("Enter a quantity above zero."),
    reason: text(500).default(""),
  })
  .refine((transfer) => transfer.fromSectionId !== transfer.toSectionId, {
    message: "Pick two different sections.",
    path: ["toSectionId"],
  });
export type TransferInput = z.input<typeof transferInputSchema>;
// Change Location on several items: all of each item's stock goes to one place.
export const locationChangeSchema = z.object({
  itemIds: z.array(id).min(1, "Pick at least one item.").max(200),
  sectionId: id,
});
export type LocationChange = z.infer<typeof locationChangeSchema>;
// `changed` leaves out the items that were already there.
export const locationChangeResultSchema = z.object({
  changed: z.array(id),
  skipped: z.array(z.object({ id, name: z.string(), reason: z.string() })),
});
export type LocationChangeResult = z.infer<typeof locationChangeResultSchema>;
// A section's counted quantity; the difference is recorded as a count movement.
export const countInputSchema = z.object({
  color: text(60).default(""),
  sectionId: id,
  quantity,
  reason: text(500).default(""),
});
export type CountInput = z.input<typeof countInputSchema>;

// The count movement for a counted quantity: counting 12 where the
// section holds 15 is -3. Four decimal places, as stored.
export const countDifference = (counted: number, onHand: number) =>
  Math.round((counted - onHand) * 10_000) / 10_000;

// Count mode: a count of one storage section, saved item by item so it
// can be resumed.
export const countStatusSchema = z.enum(["open", "completed"]);
export const startCountInputSchema = z.object({ sectionId: id });
export const countLineInputSchema = z.object({
  itemId: id,
  quantity,
  reason: text(500).default(""),
});
export type CountLineInput = z.input<typeof countLineInputSchema>;
// A count's reason is optional, picked from the row's ⋯ menu; a count
// with none is recorded as "Count".
export const countReasons = ["Damaged", "Spoiled or Expired", "Used", "Missing", "Found"] as const;
export const countReason = (reason: string) => reason.trim() || "Count";
// The stepper's step for an item: the bar rounding step, else 1.
export const countStepOf = (line: { subtype: string | null; category: string }) =>
  (line.subtype === "bar" ? barCountStep(line.category) : null) ?? 1;
// − / + on the stepper: the next multiple of the step down or up, never below 0.
// An empty count starts from 0.
export function stepCount(value: number | null, step: number, direction: 1 | -1): number {
  const current = value ?? 0;
  const steps = current / step;
  const snapped = Math.abs(steps - Math.round(steps)) < 1e-9 ? Math.round(steps) + direction
    : direction > 0 ? Math.ceil(steps) : Math.floor(steps);
  return Math.max(0, Math.round(snapped * step * 10_000) / 10_000);
}
export const countLineSchema = z.object({
  itemId: id,
  name: z.string(),
  code: z.string(),
  subtype: z.string().nullable(),
  category: z.string(),
  // The Category and Type the item is listed under, "" without one: a Bar item
  // with no inventory category goes by its Bar Category.
  categoryName: z.string(),
  typeId: id.nullable(),
  typeName: z.string(),
  unit: unitSchema,
  storageOrder: z.number().nullable(),
  parLevel: z.number().nullable(),
  belowPar: z.boolean().nullable(),
  // What the section holds now.
  systemQuantity: z.number(),
  // Whether the caller may count this item.
  canCount: z.boolean(),
  counted: z
    .object({
      quantity: z.number(),
      difference: z.number(),
      reason: z.string(),
      countedBy: id.nullable(),
      countedAt: timestamp,
    })
    .nullable(),
});
export type CountLine = z.infer<typeof countLineSchema>;
export const stockCountSummarySchema = z.object({
  id,
  sectionId: id,
  sectionName: z.string(),
  status: countStatusSchema,
  countedItems: z.number(),
  startedBy: id.nullable(),
  startedAt: timestamp,
  completedAt: timestamp.nullable(),
});
export type StockCountSummary = z.infer<typeof stockCountSummarySchema>;
export const stockCountSchema = stockCountSummarySchema.extend({
  lines: z.array(countLineSchema),
});
export type StockCount = z.infer<typeof stockCountSchema>;

// Unit-cost history. FT+ only, like the cost itself.
export const costSourceSchema = z.enum(["manual", "receiving"]);
export const costSourceLabels: Record<
  z.infer<typeof costSourceSchema>,
  string
> = { manual: "Edited By Hand", receiving: "Receiving" };
export const costChangeSchema = z.object({
  id,
  previousCents: z.number().int().nullable(),
  unitCostCents: z.number().int().nullable(),
  source: costSourceSchema,
  changedBy: id.nullable(),
  changedAt: timestamp,
  // Who the price is from and what it buys one of, both as they were then. Null
  // where nobody recorded them.
  vendorId: id.nullable().default(null),
  vendorName: z.string().nullable().default(null),
  purchaseUnit: z.string().nullable().default(null),
  packCount: z.number().int().nullable().default(null),
  eachSize: z.object({ quantity: z.number(), unit: z.string() }).nullable().default(null),
});
export type CostChange = z.infer<typeof costChangeSchema>;

// What a price buys one of, e.g. a case of 12 bottles of 750 ml.
export type PricePack = Pick<CostChange, "purchaseUnit" | "packCount" | "eachSize">;
export const samePack = (a: PricePack, b: PricePack) =>
  a.purchaseUnit === b.purchaseUnit &&
  a.packCount === b.packCount &&
  a.eachSize?.quantity === b.eachSize?.quantity &&
  a.eachSize?.unit === b.eachSize?.unit;
// "case of 12 × 750 ml", "lb" or "each (each ≈ 8 oz)"; null when no purchase
// unit was recorded.
export function packLabel(pack: PricePack): string | null {
  if (!pack.purchaseUnit) return null;
  const label = (unit: string) => units[unit as Unit]?.label ?? unit;
  const size = pack.eachSize ? `${pack.eachSize.quantity} ${label(pack.eachSize.unit)}` : "";
  if (pack.purchaseUnit === "case")
    return `case of ${pack.packCount ?? "?"}${size && ` × ${size}`}`;
  return `${label(pack.purchaseUnit)}${size && ` (each ≈ ${size})`}`;
}

// The item's conversions, in the shape the units helper takes.
export const conversionsOf = (
  consumable: Pick<
    NonNullable<InventoryItem["consumable"]>,
    "packCount" | "eachSize"
  > | null,
): ItemConversions => ({
  packCount: consumable?.packCount ?? null,
  eachSize: consumable?.eachSize ?? null,
});

// A recipe using an ingredient in a unit its stock or purchase unit
// can't reach is flagged, never silently costed.
export function recipeUnitProblem(
  item: Pick<InventoryItem, "unit"> & {
    consumable: Pick<
      NonNullable<InventoryItem["consumable"]>,
      "packCount" | "eachSize" | "purchaseUnit"
    > | null;
  },
  recipeUnit: Unit,
): string | null {
  if (!item.consumable) return null;
  const conversions = conversionsOf(item.consumable);
  for (const unit of [item.consumable.purchaseUnit, item.unit]) {
    const result = convert(1, recipeUnit, unit, conversions);
    if (!result.ok) return result.message;
  }
  return null;
}
