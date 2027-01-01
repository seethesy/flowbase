import { Hono } from "hono";
import { associatedItemsInputSchema } from "../../../shared/associated-items";
import { getAssociatedItems, masterItemLookup, putAssociatedItems } from "../../records/inventory/associated-items";
import { z } from "zod";
import { fullView } from "../../audit/log";
import { bulkEditSchema, bulkUndoSchema } from "../../../shared/inventory-bulk";
import { inventoryChangesSchema } from "../../../shared/inventory-changes";
import {
  barContainerSchema,
  correctionInputSchema,
  countInputSchema,
  countLineInputSchema,
  countStatusSchema,
  inventoryListOf,
  inventoryListSchema,
  itemInputSchema,
  itemKindSchema,
  type InventoryList,
  classificationInputSchema,
  locationChangeSchema,
  movementInputSchema,
  sectionInputSchema,
  sectionKindSchema,
  sectionOrderSchema,
  sectionRenameSchema,
  startCountInputSchema,
  transferInputSchema,
} from "../../../shared/inventory";
import { quickItemSchema } from "../../../shared/quick-item";
import { id as uuid, withVersion } from "../../../shared/schema-primitives";
import { unitSchema } from "../../../shared/units";
import { requireActor, requireAnyPermission, requirePermission, type ResolveActor } from "../../auth";
import { can } from "../../policy";
import {
  ApiError,
  archiveRoutes,
  historyRoute,
  idParam,
  pageRequest,
  parseBody,
  queryList,
  queryParam,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import { bulkEditItems, undoBulkEdit } from "../../records/inventory/bulk-edit";
import { changeItemsLocation } from "../../records/inventory/change-location";
import { listAction } from "../../records/inventory/inventory-common";
import { addQuickItem } from "../../records/inventory/quick-item";
import { pendingInventoryChanges, submitInventoryChanges } from "../../records/inventory/inventory-approvals";
import {
  addMovement,
  completeCount,
  correctMovement,
  countStock,
  createItem,
  findItem,
  createSection,
  getCount,
  getItem,
  itemHistory,
  listCostHistory,
  listCounts,
  listItems,
  listMovements,
  listSections,
  recordCountLine,
  renameSection,
  reorderSections,
  setItemArchived,
  setSectionArchived,
  startCount,
  transferStock,
  updateItem,
} from "../../records/inventory/inventory";
import {
  createInventoryCategory, createInventoryType, listInventoryCategories,
  orderInventoryCategories, updateInventoryCategory, updateInventoryType,
} from "../../records/inventory/inventory-categories";
import { vendorNamed } from "../../records/inventory/vendors";

const categoryCreateSchema = classificationInputSchema.extend({ kind: z.enum(["rental", "service", "ingredient", "bar", "supply"]) });
const categoryOrderSchema = z.object({ kind: categoryCreateSchema.shape.kind, ids: z.array(uuid).max(500) });
const classificationChangeSchema = classificationInputSchema.partial().extend({ archived: z.boolean().optional() });
const typeCreateSchema = classificationInputSchema.extend({ categoryId: uuid });
const inlineSchema = z.object({
  field: z.enum(["name", "item", "subitem", "code", "description", "group", "color", "tier", "categoryId", "typeId", "legacyCategory", "bar.brand", "bar.subcategory", "consumable.preferredVendor", "consumable.parLevel",
    "consumable.purchaseUnit", "consumable.packCount", "consumable.eachSize.quantity", "consumable.eachSize.unit", "consumable.recipeUnit", "consumable.storageSectionId", "bar.container"]),
  value: z.string().max(5000),
  updatedAt: z.string().datetime(),
});

const requireList = (c: AppContext, list: InventoryList, access: "read" | "write") => {
  if (!can(c.get("actor"), listAction(list, access)))
    throw new ApiError(403, "FORBIDDEN", "You don't have access to this.");
};

// Inventory API, mounted at /api/inventory. Every route
// needs a signed-in user; item writes need the list's write permission (listAction),
// location changes inventory.sections (Admin). Movements need inventory.move and counts
// inventory.count, and each item is then checked against who may move or count it
// (canMoveItem, canCountItem). There is no route that
// sets a quantity: every change is a movement.
export function inventoryRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const flag = (c: AppContext, key: string) => c.req.query(key) === "true";

  routes.get("/master-items", requireAnyPermission("inventory.read", "recipes.read"), async (c) =>
    c.json(await record(c, (db) => masterItemLookup(db))),
  );
  routes.get("/items/:id/associated-items", requirePermission("inventory.read"), async (c) =>
    c.json(await record(c, (db) => getAssociatedItems(db, "bar", idParam(c, "Bar item")))),
  );
  routes.put("/items/:id/associated-items", requirePermission("inventory.write"), async (c) => {
    const id = idParam(c, "Bar item");
    const input = await parseBody(c, associatedItemsInputSchema);
    return c.json(await record(c, (db, actor) => putAssociatedItems(db, actor, "bar", id, input)));
  });

  routes.get("/categories", requirePermission("inventory.read"), async (c) =>
    c.json(await record(c, (db) => listInventoryCategories(db))));
  routes.post("/categories", requirePermission("inventory.sections"), async (c) => {
    const input = await parseBody(c, categoryCreateSchema);
    return c.json(await record(c, (db, actor) => createInventoryCategory(db, actor, input.kind, input.name)), 201);
  });
  routes.put("/categories/order", requirePermission("inventory.sections"), async (c) => {
    const input = await parseBody(c, categoryOrderSchema);
    return c.json(await record(c, (db, actor) => orderInventoryCategories(db, actor, input.kind, input.ids)));
  });
  routes.patch("/categories/:id", requirePermission("inventory.sections"), async (c) => {
    const id = idParam(c, "Category");
    const input = await parseBody(c, classificationChangeSchema);
    return c.json(await record(c, (db, actor) => updateInventoryCategory(db, actor, id, input)));
  });
  routes.post("/types", requirePermission("inventory.sections"), async (c) => {
    const input = await parseBody(c, typeCreateSchema);
    return c.json(await record(c, (db, actor) => createInventoryType(db, actor, input.categoryId, input.name)), 201);
  });
  routes.patch("/types/:id", requirePermission("inventory.sections"), async (c) => {
    const id = idParam(c, "Type");
    const input = await parseBody(c, classificationChangeSchema);
    return c.json(await record(c, (db, actor) => updateInventoryType(db, actor, id, input)));
  });

  // One list's items (?list=master, bar or kitchen), or every list's.
  routes.get("/items", requireAnyPermission("inventory.read", "recipes.read"), async (c) => {
    const list = inventoryListSchema.safeParse(c.req.query("list"));
    requireList(c, list.success ? list.data : "master", "read");
    const kind = itemKindSchema.safeParse(c.req.query("kind"));
    // A list filter repeats its parameter. Ids that aren't ids match nothing.
    const ids = (key: string) => queryList(c, key, uuid);
    const sectionId = ids("sectionId");
    const categoryId = ids("categoryId");
    const typeId = ids("typeId");
    if ((queryParam(c, "sectionId") && !sectionId) || (queryParam(c, "categoryId") && !categoryId) || (queryParam(c, "typeId") && !typeId))
      return sendPage(c, { rows: [], next: null });
    const texts = (key: string) => queryList(c, key, z.string().min(1));
    return sendPage(
      c,
      await record(c, (db, actor) =>
        listItems(db, actor, {
          list: list.success ? list.data : undefined,
          archived: flag(c, "archived"),
          kind: kind.success ? kind.data : undefined,
          subtype: queryParam(c, "subtype"),
          excludeSubtypes: queryParam(c, "excludeSubtypes")?.split(",").filter(Boolean),
          category: texts("category"),
          categoryId,
          typeId,
          sectionId,
          vendor: texts("vendor"),
          belowPar: flag(c, "belowPar"),
          orderable: flag(c, "orderable"),
          search: queryParam(c, "search"),
          tier: texts("tier"),
          subcategory: texts("subcategory"),
        }, pageRequest(c)),
      ),
    );
  });
  // An item added from the list that picks one, on a recipe.
  routes.post("/items/quick", requireAnyPermission("inventory.write", "recipes.write"), async (c) => {
    const input = await parseBody(c, quickItemSchema);
    requireList(c, input.list, "write");
    return c.json(await record(c, (db, actor) => addQuickItem(db, actor, input)), 201);
  });
  routes.post("/items/changes", requirePermission("inventory.changes.request"), async (c) => {
    const input = await parseBody(c, inventoryChangesSchema);
    const result = await record(c, (db, actor) => submitInventoryChanges(db, actor, input.changes));
    return c.json(result, result.applied ? 200 : 202);
  });
  // Change Location on the selected items; each item's list is checked with it.
  routes.post("/items/location", requireAnyPermission("inventory.write", "recipes.write"), async (c) => {
    const input = await parseBody(c, locationChangeSchema);
    return c.json(await record(c, (db, actor) => changeItemsLocation(db, actor, input)));
  });
  // Edit on the selected items, and its Undo; each item is checked with it, and
  // a rental's change may need approval.
  const requireEditor = requireAnyPermission("inventory.write", "recipes.write", "inventory.changes.request");
  routes.post("/items/bulk", requireEditor, async (c) => {
    const input = await parseBody(c, bulkEditSchema);
    return c.json(await record(c, (db, actor) => bulkEditItems(db, actor, input)));
  });
  routes.post("/items/bulk/undo", requireEditor, async (c) => {
    const input = await parseBody(c, bulkUndoSchema);
    return c.json(await record(c, (db, actor) => undoBulkEdit(db, actor, input)));
  });
  routes.get("/items/pending", requirePermission("inventory.read"), async (c) => {
    const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean);
    if (ids.length > 100 || ids.some((id) => !uuid.safeParse(id).success))
      throw new ApiError(400, "INVALID_REQUEST", "Invalid item ids.");
    return c.json(await record(c, (db) => pendingInventoryChanges(db, ids)));
  });
  routes.get("/items/:id", requireAnyPermission("inventory.read", "recipes.read"), async (c) => {
    const id = idParam(c, "Item");
    return c.json(await record(c, async (db, actor) => {
      const item = await getItem(db, actor, id);
      requireList(c, item.list, "read");
      return item;
    }));
  });
  routes.post("/items", requireAnyPermission("inventory.write", "recipes.write"), async (c) => {
    const input = await parseBody(c, itemInputSchema);
    requireList(c, inventoryListOf(input), "write");
    if (input.kind !== "consumable" && !can(c.get("actor"), "rentals.apply_directly"))
      throw new ApiError(409, "APPROVAL_REQUIRED", "Submit this Master inventory change for approval.");
    return c.json(
      await record(c, (db, actor) => createItem(db, actor, input)),
      201,
    );
  });
  routes.put("/items/:id", requireAnyPermission("inventory.write", "recipes.write"), async (c) => {
    const id = idParam(c, "Item");
    // The item's own list decides who may change it, before the body is read.
    requireList(c, inventoryListOf(await record(c, (db) => findItem(db, id))), "write");
    const input = await parseBody(c, withVersion(itemInputSchema));
    requireList(c, inventoryListOf(input), "write");
    if (input.kind !== "consumable" && !can(c.get("actor"), "rentals.apply_directly"))
      throw new ApiError(409, "APPROVAL_REQUIRED", "Submit this Master inventory change for approval.");
    return c.json(
      await record(c, (db, actor) => updateItem(db, actor, id, input)),
    );
  });
  routes.patch("/items/:id/inline", requireAnyPermission("inventory.write", "recipes.write"), async (c) => {
    const id = idParam(c, "Item");
    const { field, value, updatedAt } = await parseBody(c, inlineSchema);
    return c.json(await record(c, async (db, actor) => {
      const stored = await getItem(db, fullView, id);
      requireList(c, stored.list, "write");
      if (stored.kind !== "consumable" && !can(actor, "rentals.apply_directly"))
        throw new ApiError(409, "APPROVAL_REQUIRED", "Submit this Master inventory change for approval.");
      const input = itemInputSchema.parse({
        ...stored,
        // Without its notes: they are the Notes card's, a save ignores them,
        // and their text may be longer than a form's Notes may be.
        rental: stored.rental ? { ...stored.rental, notes: "" } : undefined,
        service: stored.service ?? undefined,
        // Inline edits never touch the cost. Left out, the save keeps it, and
        // someone who can't see costs can still edit the rest.
        consumable: stored.consumable ? { ...stored.consumable, unitCostCents: undefined } : undefined,
        bar: stored.bar ?? undefined,
      });
      if (field === "categoryId" || field === "typeId") {
        if (value && !uuid.safeParse(value).success) throw new ApiError(400, "INVALID_REQUEST", "Invalid classification id.");
        if (field === "categoryId") { input.categoryId = value || null; input.typeId = null; }
        else input.typeId = value || null;
      } else if (field === "legacyCategory") {
        input.category = value;
      }
      else if (field === "bar.brand" || field === "bar.subcategory" || field === "bar.container") {
        if (!input.bar) throw new ApiError(400, "INVALID_FIELD", "This is not a Bar item.");
        if (field === "bar.brand") input.bar.brand = value;
        else if (field === "bar.subcategory") input.bar.subcategory = value;
        else {
          // Bottle, Can, Keg or none.
          const container = barContainerSchema.safeParse(value);
          if (value && !container.success) throw new ApiError(400, "INVALID_REQUEST", "Pick bottle, can or keg.");
          input.bar.container = value ? container.data! : null;
        }
      } else if (field.startsWith("consumable.")) {
        if (!input.consumable) throw new ApiError(400, "INVALID_FIELD", "This is not a consumable item.");
        if (field === "consumable.preferredVendor") Object.assign(input.consumable, await vendorNamed(db, value));
        else if (field === "consumable.parLevel") input.consumable.parLevel = value === "" ? null : Number(value);
        // How it is bought. A bad value is a 400, not a 500.
        else if (field === "consumable.purchaseUnit") {
          const unit = unitSchema.safeParse(value);
          if (!unit.success) throw new ApiError(400, "INVALID_REQUEST", "Pick how it is bought.");
          input.consumable.purchaseUnit = unit.data;
        } else if (field === "consumable.packCount") {
          const count = z.coerce.number().int().positive().safeParse(value);
          if (value && !count.success) throw new ApiError(400, "INVALID_REQUEST", "Pack count must be a whole number above 0.");
          input.consumable.packCount = value ? count.data! : null;
        } else if (field === "consumable.eachSize.quantity") {
          const quantity = z.coerce.number().positive().safeParse(value);
          if (value && !quantity.success) throw new ApiError(400, "INVALID_REQUEST", "Each size must be above 0.");
          const unit = input.consumable.eachSize?.unit ?? input.consumable.recipeUnit ?? "each";
          input.consumable.eachSize = value ? { quantity: quantity.data!, unit } : null;
        } else if (field === "consumable.eachSize.unit") {
          const unit = unitSchema.safeParse(value);
          if (!unit.success) throw new ApiError(400, "INVALID_REQUEST", "Pick a unit.");
          input.consumable.eachSize = { quantity: input.consumable.eachSize?.quantity ?? 1, unit: unit.data };
        } else if (field === "consumable.recipeUnit") {
          const unit = unitSchema.safeParse(value);
          if (value && !unit.success) throw new ApiError(400, "INVALID_REQUEST", "Pick a recipe unit.");
          input.consumable.recipeUnit = value ? unit.data! : null;
        } else {
          if (value && !uuid.safeParse(value).success) throw new ApiError(400, "INVALID_REQUEST", "Invalid location id.");
          input.consumable.storageSectionId = value || null;
        }
      } else if (field === "item" || field === "subitem") {
        if (stored.list !== "master") throw new ApiError(400, "INVALID_FIELD", "Item and Subitem belong to Master inventory.");
        input[field] = value;
      } else if (field === "name") {
        input.name = value;
        input.item = value;
        input.subitem = "";
      } else input[field as "code" | "description" | "group" | "color" | "tier"] = value;
      // The changed item is checked like a full save (a Bar tier must be
      // rail, mid, high or premium; a name can't be blank).
      const checked = itemInputSchema.safeParse(input);
      if (!checked.success)
        throw new ApiError(400, "INVALID_REQUEST", checked.error.issues[0]?.message ?? "Invalid value.");
      return updateItem(db, actor, id, { ...checked.data, updatedAt });
    }));
  });
  routes.post(
    "/items/:id/transfers",
    requirePermission("inventory.move"),
    async (c) => {
      const id = idParam(c, "Item");
      const input = await parseBody(c, transferInputSchema);
      return c.json(
        await record(c, (db, actor) => transferStock(db, actor, id, input)),
        201,
      );
    },
  );
  routes.post(
    "/items/:id/counts",
    requirePermission("inventory.count"),
    async (c) => {
      const id = idParam(c, "Item");
      const input = await parseBody(c, countInputSchema);
      return c.json(
        await record(c, async (db, actor) => {
          const item = await findItem(db, id);
          if (item.kind === "rental" && !can(actor, "rentals.apply_directly"))
            throw new ApiError(409, "APPROVAL_REQUIRED", "Submit this Master inventory quantity for approval.");
          return countStock(db, actor, id, input);
        }),
        201,
      );
    },
  );
  routes.get(
    "/items/:id/movements",
    requirePermission("inventory.read"),
    async (c) => {
      const id = idParam(c, "Item");
      return sendPage(
        c,
        await record(c, (db) => listMovements(db, id, pageRequest(c))),
      );
    },
  );
  routes.post(
    "/items/:id/movements",
    requirePermission("inventory.move"),
    async (c) => {
      const id = idParam(c, "Item");
      const input = await parseBody(c, movementInputSchema);
      return c.json(
        await record(c, (db, actor) => addMovement(db, actor, id, input)),
        201,
      );
    },
  );
  routes.post(
    "/movements/:id/corrections",
    requirePermission("inventory.move"),
    async (c) => {
      const id = idParam(c, "Movement");
      const input = await parseBody(c, correctionInputSchema);
      return c.json(
        await record(c, (db, actor) => correctMovement(db, actor, id, input)),
        201,
      );
    },
  );
  // Item history: read-only; costs hidden from those who may not see them.
  historyRoute(routes, record, { path: "/items/:id", what: "Item", guard: requirePermission("inventory.read"), read: itemHistory });
  routes.get(
    "/items/:id/cost-history",
    requirePermission("inventory.read"),
    async (c) => {
      const id = idParam(c, "Item");
      return sendPage(
        c,
        await record(c, (db, actor) =>
          listCostHistory(db, actor, id, pageRequest(c)),
        ),
      );
    },
  );

  routes.get("/counts", requirePermission("inventory.count"), async (c) => {
    const status = countStatusSchema.safeParse(c.req.query("status"));
    return sendPage(
      c,
      await record(c, (db) =>
        listCounts(
          db,
          { status: status.success ? status.data : undefined },
          pageRequest(c),
        ),
      ),
    );
  });
  routes.post("/counts", requirePermission("inventory.count"), async (c) => {
    const input = await parseBody(c, startCountInputSchema);
    const { count, created } = await record(c, (db, actor) =>
      startCount(db, actor, input.sectionId),
    );
    return c.json(count, created ? 201 : 200);
  });
  routes.get("/counts/:id", requirePermission("inventory.count"), async (c) => {
    const id = idParam(c, "Count");
    return c.json(await record(c, (db, actor) => getCount(db, actor, id)));
  });
  routes.post(
    "/counts/:id/lines",
    requirePermission("inventory.count"),
    async (c) => {
      const id = idParam(c, "Count");
      const input = await parseBody(c, countLineInputSchema);
      return c.json(
        await record(c, (db, actor) => recordCountLine(db, actor, id, input)),
      );
    },
  );
  routes.post(
    "/counts/:id/complete",
    requirePermission("inventory.count"),
    async (c) => {
      const id = idParam(c, "Count");
      return c.json(
        await record(c, (db, actor) => completeCount(db, actor, id)),
      );
    },
  );

  routes.get("/sections", requirePermission("inventory.read"), async (c) => {
    const kind = sectionKindSchema.safeParse(c.req.query("kind"));
    return c.json(
      await record(c, (db) =>
        listSections(db, {
          archived: flag(c, "archived"),
          kind: kind.success ? kind.data : undefined,
        }),
      ),
    );
  });
  routes.post(
    "/sections",
    requirePermission("inventory.sections"),
    async (c) => {
      const input = await parseBody(c, sectionInputSchema);
      return c.json(
        await record(c, (db, actor) => createSection(db, actor, input)),
        201,
      );
    },
  );
  // Admin's order of one list.
  routes.post(
    "/sections/order",
    requirePermission("inventory.sections"),
    async (c) => {
      const input = await parseBody(c, sectionOrderSchema);
      return c.json(
        await record(c, (db, actor) =>
          reorderSections(db, actor, input.kind, input.ids),
        ),
      );
    },
  );
  routes.put(
    "/sections/:id",
    requirePermission("inventory.sections"),
    async (c) => {
      const id = idParam(c, "Section");
      const input = await parseBody(c, sectionRenameSchema);
      return c.json(
        await record(c, (db, actor) =>
          renameSection(db, actor, id, input.name),
        ),
      );
    },
  );

  archiveRoutes(routes, record, {
    path: "/items/:id",
    what: "Item",
    guard: requireAnyPermission("inventory.write", "recipes.write"),
    check: async (c, db, actor, id) => {
      const item = await findItem(db, id);
      requireList(c, inventoryListOf(item), "write");
      if (item.kind !== "consumable" && !can(actor, "rentals.apply_directly"))
        throw new ApiError(409, "APPROVAL_REQUIRED", "Submit this Master inventory archive for approval.");
    },
    set: setItemArchived,
  });
  archiveRoutes(routes, record, { path: "/sections/:id", what: "Section", guard: requirePermission("inventory.sections"), set: setSectionArchived });
  return routes;
}
