import { deletableLabels } from "../deletions";
import { recentChangeActionLabels } from "../recent-changes";
import type { SourceDef } from "./types";

export const deletedRecordFields: SourceDef = {
  key: "settings-deleted", label: "Deleted Records", readAction: "settings.manage",
  listPath: "/api/deletions", detailPath: () => "/api/deletions",
  recordRoute: () => null, titleField: "name",
  fields: [
    { key: "name", label: "Name", type: "text", required: true, sortable: true, filterable: true },
    { key: "entityType", label: "Type", type: "status", sortable: true, filterable: true,
      options: { labels: deletableLabels, copyId: "labels.deletable-entity" } },
    { key: "deletedAt", label: "Deleted", type: "datetime", sortable: true, filterable: true },
    { key: "deletedBy", label: "Deleted By", type: "text", sortable: true },
  ],
};

export const settingsHistoryFields: SourceDef = {
  key: "settings-history", label: "Recent Changes", readAction: "settings.read",
  listPath: "/api/settings/history", detailPath: () => "/api/settings/history",
  recordRoute: () => null, titleField: "subject",
  fields: [
    { key: "at", label: "When", type: "datetime", sortable: true, filterable: true },
    { key: "actorName", label: "Who", type: "text", sortable: true, filterable: true },
    { key: "subject", label: "What", type: "text", required: true, sortable: true, filterable: true },
    { key: "action", label: "Action", type: "status", sortable: true, filterable: true,
      options: { labels: recentChangeActionLabels, copyId: "labels.recent-change-action" } },
    { key: "changes", label: "Changes", type: "text" },
  ],
};

export const locationFields: SourceDef = {
  key: "settings-locations", label: "Locations", readAction: "settings.read",
  listPath: "/api/inventory/sections", detailPath: () => "/api/inventory/sections",
  recordRoute: () => null, titleField: "name",
  fields: [
    { key: "name", label: "Location", type: "text", required: true, sortable: true, filterable: true },
    { key: "kind", label: "List", type: "text", sortable: true, filterable: true },
    { key: "totalQuantity", label: "In Stock", type: "number", sortable: true, filterable: true },
    { key: "archived", label: "Archived", type: "boolean", filterable: true },
  ],
};

export const categoryFields: SourceDef = {
  key: "settings-categories", label: "Categories and Types", readAction: "settings.read",
  listPath: "/api/inventory/categories", detailPath: () => "/api/inventory/categories",
  recordRoute: () => null, titleField: "name",
  fields: [
    { key: "name", label: "Category", type: "text", required: true, sortable: true, filterable: true },
    { key: "kind", label: "Kind", type: "text", sortable: true, filterable: true },
    { key: "sortOrder", label: "Order", type: "number", sortable: true },
  ],
};

export const importLogFields: SourceDef = {
  key: "settings-imports", label: "Import Log", readAction: "imports.run",
  listPath: "/api/imports", detailPath: () => "/api/imports",
  recordRoute: () => null, titleField: "fileName",
  fields: [
    { key: "createdAt", label: "Date", type: "datetime", sortable: true, filterable: true },
    { key: "module", label: "Importer", type: "text", sortable: true, filterable: true },
    { key: "fileName", label: "File", type: "text", required: true, sortable: true, filterable: true },
    { key: "created", label: "New", type: "number", sortable: true },
    { key: "updated", label: "Updated", type: "number", sortable: true },
    { key: "failed", label: "Errors", type: "number", sortable: true },
    { key: "createdByName", label: "By", type: "text", sortable: true, filterable: true },
  ],
};
