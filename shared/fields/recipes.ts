import { type SourceDef } from "./types";

export const recipesFields: SourceDef = {
  key: "recipes", label: "Recipes", readAction: "recipes.read",
  listPath: "/api/recipes",
  detailPath: (id) => `/api/recipes/${encodeURIComponent(id)}`,
  recordRoute: (row) => typeof row.id === "string" ? `/recipes/${row.id}` : null,
  titleField: "name",
  fields: [
    { key: "name", label: "Dish", type: "text", sortable: true, filterable: true, required: true },
    { key: "category", label: "Category", type: "text", sortable: true, filterable: true },
    { key: "description", label: "Description", type: "text", sortable: true, filterable: true },
    { key: "allergens", label: "Allergens", type: "text", sortable: true, filterable: true },
    { key: "dietaryTags", label: "Dietary Tags", type: "text", sortable: true, filterable: true },
    { key: "active", label: "Active", type: "boolean", sortable: true, filterable: true },
    { key: "updatedAt", label: "Last Updated", type: "datetime", sortable: true, filterable: true },
    // At a glance facts the recipe page works out (no stored column).
    { key: "yield", label: "Yield", type: "text" },
    { key: "portionSize", label: "Portion Size", type: "text" },
    { key: "piecesPerGuest", label: "Pieces Per Guest", type: "number" },
    { key: "costPerServing", label: "Cost Per Serving", type: "money" },
  ],
};
