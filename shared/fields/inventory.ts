import { type SourceDef } from "./types";
import { canSeeRentalCosts } from "../visibility";

export const inventoryFields: SourceDef = {
  key: "inventory",
  label: "Inventory",
  readAction: "inventory.read",
  listPath: "/api/inventory/items",
  detailPath: (id) => `/api/inventory/items/${encodeURIComponent(id)}`,
  recordRoute: (row) => (typeof row.id === "string" ? `/inventory/${row.id}` : null),
  titleField: "name",
  fields: [
    { key: "name", label: "Name", type: "text", required: true, sortable: true, filterable: true },
    { key: "item", label: "Item", type: "text", sortable: true, filterable: true },
    { key: "subitem", label: "Subitem", type: "text", sortable: true, filterable: true },
    { key: "code", label: "Code", type: "text", sortable: true, filterable: true },
    {
      key: "kind",
      label: "Kind",
      type: "status",
      options: {
        labels: { rental: "Rental", consumable: "Consumable", service: "Service" },
        copyId: "labels.item-kind",
      },
      sortable: true,
      filterable: true,
    },
    { key: "subtype", label: "Subtype", type: "text", sortable: true, filterable: true },
    // The old free-text category, named Category: Bar's own Bar
    // category; elsewhere it follows the item's Category, and the Inventory and
    // Ingredients tables don't offer it (layoutTables hiddenFields).
    { key: "category", label: "Category", type: "text", sortable: true, filterable: true },
    { key: "subcategory", label: "Subcategory", type: "text", sortable: true, filterable: true },
    { key: "group", label: "Group", type: "text", sortable: true, filterable: true },
    { key: "description", label: "Description", type: "text", filterable: true },
    { key: "unit", label: "Unit", type: "text", sortable: true, filterable: true },
    { key: "color", label: "Color", type: "text", sortable: true, filterable: true },
    { key: "tier", label: "Tier", type: "text", sortable: true, filterable: true },
    { key: "totalQuantity", label: "On Hand", type: "number", sortable: true, filterable: true },
    { key: "belowPar", label: "Below Par", type: "boolean", filterable: true },
    { key: "active", label: "Active", type: "boolean", filterable: true },
    { key: "updatedAt", label: "Last Updated", type: "datetime", sortable: true, filterable: true },
    // At a glance facts the item page works out (no stored column).
    { key: "freeThisMonth", label: "Free This Month", type: "number" },
    { key: "outOnEvents", label: "Out on Events", type: "number" },
    { key: "rentalPrice", label: "Rental Price", type: "money" },
    { key: "replacementCost", label: "Replacement", type: "money", read: (actor) => canSeeRentalCosts(actor) },
    { key: "itemType", label: "Type", type: "text" },
  ],
};
