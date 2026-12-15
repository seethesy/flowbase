import { systemStatusSchema } from "../../shared/system-health";
import { invoiceSchema } from "../../shared/invoices";
import { noteDocSchema, noteDocSummarySchema } from "../../shared/notes";
import { versionContentSchema, versionEntrySchema } from "../../shared/version-history";
import { documentTemplateSchema, proposalTemplateChoiceSchema, templateSummarySchema } from "../../shared/document-template";
import { structuredCatalogSchema, structuredContextSchema, structuredDocumentSchema, structuredDrinksSchema, structuredRentalsSchema } from "../../shared/structured-document";
import { z } from "zod";
import { skillCatalogSchema, skillCategorySchema, skillSchema, staffSkillSchema } from "../../shared/skills";
import { placeDetailsSchema, placeSuggestionsSchema } from "../../shared/places";
import { operationalReportSchema } from "../../shared/operational-reports";
import { homeDashboardSchema } from "../../shared/home-dashboard";
import { apiErrorSchema, healthSchema } from "../../shared/api";
import { connectionsSchema } from "../../shared/connections";
import { copyOverridesSchema } from "../../shared/copy";
import { orphansSchema } from "../../shared/live-edit-orphans";
import { savedLayoutSchema } from "../../shared/layout";
import { permissionsSchema } from "../../shared/role-permissions";
import { navLayoutSchema } from "../../shared/navigation-layout-schema";
import { paletteSchema } from "../../shared/layout-palette";
import { scheduleWeekSchema, sheetEventSchema, shiftRowSchema, staffingSheetSchema } from "../../shared/schedule";
import { personAvailabilitySchema, unavailableSchema } from "../../shared/availability";
import { navVisibilitySchema } from "../../shared/nav-visibility-schema";
import { authConfigSchema, trackingNoticeSchema, userSchema } from "../../shared/users";
import { versionNoticeSchema } from "../../shared/changelog";
import { appearanceSchema } from "../../shared/appearance";
import { recordSchemas } from "../../shared/records";
import {
  clientSchema,
  venueSchema,
  eventSchema,
  eventStatusChangeSchema,
  internalArchiveSchema,
} from "../../shared/core-records";
import { eventDocLinkSchema, eventDocsSchema, eventHubSchema } from "../../shared/event-hub";
import { itemAllocationSchema, requirementSchema } from "../../shared/allocation";
import { drinkPackageSchema, eventDrinksSchema } from "../../shared/drinks";
import { eventCardStateSchema } from "../../shared/event-cards";
import { beoSceneSchema, beoViewSchema, offlineBeosSchema } from "../../shared/beo";
import { beoListRowSchema } from "../../shared/beo-list";
import { beoImportResultSchema } from "../../shared/beo-import";
import { structuredBeoSaveTicketSchema, structuredBeoSchema } from "../../shared/structured-beo";
import { closeoutSchema } from "../../shared/closeout";
import { eventRosterSchema } from "../../shared/event-staff";
import { eventTimelineSchema } from "../../shared/event-timeline";
import { kitchenMenuSchema } from "../../shared/kitchen-menu";
import { planningProgressSchema, regeneratePreviewSchema } from "../../shared/planning";
import { productionListSchema, productionOverviewSchema } from "../../shared/production";
import { pullLineSchema, pullListSchema } from "../../shared/pull-list";
import { readinessCheckSchema } from "../../shared/readiness";
import { rentalRequestSchema } from "../../shared/rental-requests";
import { truckLogSchema } from "../../shared/trucks";
import { eventPaymentsSchema, paymentListRowSchema } from "../../shared/payments";
import {
  availabilitySchema,
  conflictSchema,
  reservationSchema,
} from "../../shared/reservations";
import {
  proposalDetailSchema,
  proposalLibraryFileSchema,
  proposalTemplateStatusSchema,
  proposalSchema,
  proposalUploadTicketSchema,
  proposalEditLockSchema,
  proposalDeleteResultSchema,
} from "../../shared/proposals";
import { proposalCatalogSchema, proposalMappingSchema } from "../../shared/proposal-mapping";
import { importLeadResultSchema } from "../../shared/import-file-match";
import { addendumSchema, contractListSchema, contractSchema, openAddendumSchema } from "../../shared/contracts";
import {
  itemSchema,
  sectionSchema,
  movementSchema,
  costChangeSchema,
  stockCountSchema,
  stockCountSummarySchema,
  inventoryCategorySchema,
  inventoryTypeSchema,
} from "../../shared/inventory";
import {
  leadSchema,
  leadDashboardSchema,
  leadOwnerSchema,
  leadDuplicateSchema,
  leadBeoSchema,
} from "../../shared/leads";
import { clearResultSchema, deletedRecordSchema, deleteResultSchema, purgeResultSchema } from "../../shared/deletions";
import { searchResultSchema } from "../../shared/search";
import { vendorDetailSchema, vendorSchema } from "../../shared/vendors";
import { priceItemSchema } from "../../shared/pricing";
import {
  timeReportSchema,
  activityRecordedSchema,
} from "../../shared/time-tracking";
import { attachmentSchema, uploadTicketSchema } from "../../shared/attachments";
import { documentSchema, documentUploadCancelSchema, documentUploadTicketSchema } from "../../shared/documents";
import { photoFolderSchema, photoSchema } from "../../shared/photos";
import { contentAlbumSchema, contentItemSchema, contentReviewSchema } from "../../shared/content";
import { communicationSchema } from "../../shared/communications";
import { emailFillSchema, emailTemplateSchema } from "../../shared/email-templates";
import { sopSchema, sopSummarySchema } from "../../shared/sops";
import { historyEntrySchema } from "../../shared/audit";
import { clientRecipeSchema, recipeSchema, scaledRecipeSchema } from "../../shared/recipes";
import { associatedItemViewSchema, masterItemLookupSchema } from "../../shared/associated-items";
import {
  businessDefaultsSchema,
  businessSettingsSchema,
  companyProfileSchema,
  listValueSchema,
  settingsHistoryEntrySchema,
} from "../../shared/settings";
import { staffMemberSchema } from "../../shared/staff";
import { payExceptionSchema, payrollSchema, staffPaySchema } from "../../shared/staff-pay";
import {
  notificationInboxSchema,
  notificationPreferenceSchema,
  notificationSchema,
} from "../../shared/notifications";
import {
  conversationDetailSchema,
  conversationListSchema,
  messagePageSchema,
  messagePeopleSchema,
  messageReadersSchema,
  messageSchema,
  quickPickListSchema,
} from "../../shared/messages";
import {
  applyTemplateResultSchema,
  taskDashboardSchema,
  taskAssignmentSchema,
  taskBulkArchiveResultSchema,
  taskSchema,
  taskSummarySchema,
  taskTemplateSchema,
  taskViewSchema,
} from "../../shared/tasks";
import { approvalRequestSchema } from "../../shared/approvals";
import { calendarEventSchema, calendarSchema, calendarViewsSchema } from "../../shared/calendar";
import {
  googleCalendarStatusSchema,
  googleConnectSchema,
  googleEventsSchema,
} from "../../shared/google-calendar";
import { inventoryChangeResultSchema, pendingInventoryChangeSchema } from "../../shared/inventory-changes";
import { orderLineSchema, orderListSchema } from "../../shared/order-lists";
import { salesClientSchema, salesDataSchema, salesOverviewSchema, salesReportSchema, salesViewSchema } from "../../shared/sales";
import {
  importBatchResultSchema,
  importLogSchema,
  importModuleSchema,
  importRowPlanSchema,
} from "../../shared/imports";

import { kitchenEventMenuSchema, kitchenEventMenusSchema, kitchenLineResultSchema, kitchenOverviewSchema } from "../../shared/kitchen-overview";
import { fieldAvailabilitySchema } from "../../shared/field-availability";
import { roleHolderSchema, roleInfoSchema } from "../../shared/access";
import { areaNoteListSchema, areaNoteSchema } from "../../shared/area-notes";
import { guideSchema, guideSummarySchema } from "../../shared/help-guides";
import { canvaDesignListSchema, canvaDesignSchema, socialLinksSchema } from "../../shared/marketing";
import {
  eventInfluencerListSchema,
  influencerActivityListSchema,
  influencerActivitySchema,
  influencerEventListSchema,
  influencerListSchema,
  influencerSchema,
  socialLeadListSchema,
  unpostedTagsSchema,
} from "../../shared/influencers";
import { marketingEventListSchema } from "../../shared/marketing-events";
import { marketingOrderSchema } from "../../shared/marketing-orders";

export function responseSchema(
  path: string,
  method: string,
  status: number,
  query: URLSearchParams = new URLSearchParams(),
): z.ZodType {
  if (status >= 400) return apiErrorSchema;
  const [, , resource, id, action] = path.split("/");
  if (resource === "health") return healthSchema;
  // Bulk delete and restore (FLOW-260).
  if (resource === "deletions")
    return !id ? deletedRecordSchema.array() : id === "clear" ? clearResultSchema
      : action === "restore" ? z.object({ restored: z.array(z.string()) })
      // FLOW-400/475: Delete permanently and Clear history (Admin).
      : action === "purge" ? purgeResultSchema : deleteResultSchema;
  // Admin live text editing (FLOW-240): GET and PUT answer with every override.
  // Saved edits no screen matches (FLOW-277); POST answers 204.
  if (resource === "copy" && id === "orphans") return orphansSchema;
  if (resource === "copy") return copyOverridesSchema;
  // Page layouts (FLOW-253): GET and PUT answer with the saved layout, or null
  // with none saved. DELETE answers 204.
  if (resource === "layout") return savedLayoutSchema;
  // The Admin's saved colors (FLOW-456): GET and PUT answer with them, or null.
  if (resource === "layout-palette") return z.object({ palette: paletteSchema.nullable() });
  // Which roles see each heading and tab (FLOW-284): GET and PUT answer with every list.
  if (resource === "permissions" && id === "navigation") return navVisibilitySchema;
  // The sidebar's arrangement (FLOW-405): GET and PUT answer with it, or null.
  // FLOW-672: deleting and renaming the Admin's own tabs answers with both settings.
  if (resource === "permissions" && id === "navigation-layout" && action === "tabs")
    return z.object({ layout: navLayoutSchema.nullable(), hidden: navVisibilitySchema.shape.hidden }).strict();
  if (resource === "permissions" && id === "navigation-layout") return z.object({ layout: navLayoutSchema.nullable() });
  // Roles and permissions (FLOW-269): GET and PUT answer with the matrix.
  if (resource === "permissions") return permissionsSchema;
  // Staffing › Schedule: My shifts (FLOW-410), the sheet (FLOW-617; its edits
  // answer with the event's row), the Grid (FLOW-618) and availability (FLOW-673).
  if (resource === "schedule") {
    if (id === "sheet") return action ? sheetEventSchema : staffingSheetSchema;
    if (id === "week") return scheduleWeekSchema;
    if (id === "availability") return personAvailabilitySchema;
    if (id === "unavailable") return path.split("/")[5] === "archive" ? z.unknown() : unavailableSchema;
    return shiftRowSchema.array();
  }
  if (resource === "home" && id === "dashboard") return homeDashboardSchema;
  if (resource === "home" && id === "my-shifts") return z.object({ count: z.number().int() });
  if (resource === "home" && id === "kitchen") return z.object({ menus: z.number().int(), openOrderLists: z.number().int() });
  if (resource === "home" && id === "kitchen-orders") return z.array(z.object({ id: z.string(), fromDate: z.string(), toDate: z.string(), status: z.string() }));
  if (resource === "operational-reports") return operationalReportSchema;
  if (resource === "admin" && id === "usage") return z.array(z.object({ percent: z.number().nullable() }));
  if (resource === "admin" && id === "collector-health") return z.array(z.object({ status: z.string() }));
  // Settings › Connections (FLOW-627).
  if (resource === "admin" && id === "system-status") return systemStatusSchema;
  if (resource === "admin" && id === "connections") return connectionsSchema;
  if (resource === "admin" && id === "sms-outbox") return z.array(z.object({ id: z.string(), status: z.string() }));
  // Settings › Connections › System status: Retry answers with the requeued job (FLOW-655).
  if (resource === "admin" && id === "jobs" && action) return z.object({ id: z.string(), status: z.string() });
  if (resource === "admin" && ["jobs", "ingest-receipts"].includes(id ?? "")) return z.array(z.unknown());
  if (resource === "auth")
    return id === "config" ? authConfigSchema : id === "tracking-notice" ? trackingNoticeSchema : id === "version-notice" ? versionNoticeSchema : id === "appearance" ? appearanceSchema : userSchema;
  if (resource === "demo") {
    const schema = recordSchemas[id as keyof typeof recordSchemas];
    if (schema) return method === "GET" ? schema.array() : schema;
  }
  if (resource === "admin" && id === "users")
    return method === "GET" ? userSchema.array() : userSchema;
  if (resource === "search") return searchResultSchema.array();
  if (resource === "production") {
    if (id === "overview") return productionOverviewSchema;
    if (id === "events" && action) {
      return path.split("/")[5] === "readiness"
        ? readinessCheckSchema.array()
        : productionListSchema;
    }
  }
  if (resource === "sales") {
    if (id === "reports") return salesReportSchema;
    if (id === "overview") return salesOverviewSchema;
    if (id === "views") return action || method === "POST" ? salesViewSchema : salesViewSchema.array();
    if (id === "clients") return salesClientSchema;
    return salesDataSchema;
  }
  if (resource === "time")
    return id === "report" ? timeReportSchema : activityRecordedSchema;
  if (resource === "offline-beos") return offlineBeosSchema;
  // The BEOs tab (FLOW-265).
  // Import BEO (FLOW-338).
  if (resource === "beos" && id === "import") return beoImportResultSchema;
  if (resource === "beos") return beoListRowSchema.array();
  if (resource === "attachments")
    return !id && method === "GET"
      ? attachmentSchema.array()
      : !id && method === "POST"
        ? uploadTicketSchema
        : attachmentSchema;
  if (resource === "documents")
    return !id && method === "GET" ? documentSchema.array()
      : !id && method === "POST" ? documentUploadTicketSchema
        : action === "cancel" ? documentUploadCancelSchema
        : action === "archive" || action === "restore"
          ? z.object({ id: z.string(), restored: z.boolean() }) : documentSchema;
  // Photo galleries (FLOW-271, FLOW-298).
  if (resource === "photos")
    return id === "folders" ? (action || method !== "GET" ? photoFolderSchema : photoFolderSchema.array())
      : !id ? photoSchema.array()
      : action === "archive" || action === "restore"
        ? z.object({ id: z.string(), restored: z.boolean() }) : photoSchema;
  // The content library (FLOW-788).
  if (resource === "content")
    return id === "albums" ? contentAlbumSchema.array()
      // Marketing › Overview's "Content to review" card.
      : id === "review" ? contentReviewSchema
      : id === "uploads" ? (action === "complete" ? contentItemSchema : uploadTicketSchema)
      : contentItemSchema.array();
  if (resource === "communications")
    return method === "GET" ? communicationSchema.array() : communicationSchema;
  if (resource === "leads") {
    if (id === "dashboard") return leadDashboardSchema;
    // Lead owners (FLOW-250).
    if (id === "owners")
      return leadOwnerSchema.array();
    // The BEO of each linked event (FLOW-264).
    if (action === "beos") return leadBeoSchema.array();
    if (id === "duplicates")
      return action ? leadSchema : leadDuplicateSchema.array();
    if (id === "assign") return leadSchema.array();
    if (action === "history") return historyEntrySchema.array();
    // POST /api/leads is a manual lead (FLOW-101); GET is the list.
    return !id && method === "GET" ? leadSchema.array() : leadSchema;
  }
  if (resource === "inventory") {
    const tail = path.split("/")[5];
    if (id === "master-items") return masterItemLookupSchema;
    if (tail === "associated-items") return associatedItemViewSchema.array();
    // FLOW-747: PUT .../categories/order answers with the whole catalog too.
    if (id === "categories") return (!action && method === "GET") || action === "order"
      ? z.object({ categories: inventoryCategorySchema.array(), types: inventoryTypeSchema.array() })
      : inventoryCategorySchema;
    if (id === "types") return inventoryTypeSchema;
    if (id === "items" && action === "changes") return inventoryChangeResultSchema;
    if (id === "items" && action === "pending") return pendingInventoryChangeSchema.array();
    if (id === "sections")
      return !action && method === "GET"
        ? sectionSchema.array()
        : sectionSchema;
    if (id === "counts")
      return !action && method === "GET"
        ? stockCountSummarySchema.array()
        : stockCountSchema;
    if (id === "movements") return movementSchema.array();
    if (tail === "cost-history") return costChangeSchema.array();
    if (tail === "history") return historyEntrySchema.array();
    // Availability, conflicts and allocations of an item (FLOW-76/77/85).
    if (tail === "availability") return availabilitySchema;
    if (tail === "conflicts") return conflictSchema.array();
    if (tail === "allocations") return itemAllocationSchema.array();
    if (tail === "movements" && method === "GET") return movementSchema.array();
    return !action && method === "GET" ? itemSchema.array() : itemSchema;
  }
  if (resource === "recipes") {
    if (action === "associated-items") return associatedItemViewSchema.array();
    if (id === "client") return clientRecipeSchema.array();
    // The stored client recipe book (FLOW-301).
    if (id === "client-book") return documentSchema;
    if (action === "history") return historyEntrySchema.array();
    if (action === "scale") return scaledRecipeSchema;
    return !id && method === "GET" ? recipeSchema.array() : recipeSchema;
  }
  // Sales › Pricing's price list (FLOW-329): the list, otherwise one price.
  if (resource === "pricing") return !id && method === "GET" ? priceItemSchema.array() : priceItemSchema;
  if (resource === "drink-packages") return !id && method === "GET" ? drinkPackageSchema.array() : drinkPackageSchema;
  // Vendor directory (FLOW-84): the list, otherwise the vendor with its items.
  if (resource === "vendors") {
    if (action === "history") return historyEntrySchema.array();
    return !id && method === "GET" ? vendorSchema.array() : vendorDetailSchema;
  }
  if (["clients", "venues", "events"].includes(resource)) {
    if (resource === "events" && id === "payments" && action === "all") return paymentListRowSchema.array();
    if (action === "history") return historyEntrySchema.array();
    if (action === "status-history") return eventStatusChangeSchema.array();
    // The Notes card's History (FLOW-813); Restore answers with the event.
    if (resource === "events" && action === "notes-history") return versionEntrySchema.array();
    if (resource === "events" && action === "notes-versions") return path.endsWith("/restore") ? eventSchema : versionContentSchema;
    if (action === "hub") return eventHubSchema;
    // FLOW-775: what turning Internal on would archive, for the confirm.
    if (resource === "events" && action === "internal-archive") return internalArchiveSchema;
    // FLOW-790: the poster answers with the event.
    if (resource === "events" && action === "poster") return eventSchema;
    // The Event Details "Docs" card (FLOW-379).
    if (resource === "events" && action === "docs") {
      // The Documents menu's "Not created yet" (FLOW-681) answers with the one document's link.
      return path.split("/")[6] === "ensure" ? eventDocLinkSchema : eventDocsSchema;
    }
    // Staff roster (FLOW-140) and the event Staffing card (FLOW-668): every call answers with the whole roster.
    if (["roster", "shifts", "slots", "staffing"].includes(action)) return eventRosterSchema;
    // Timeline (FLOW-126) and payments (FLOW-131): whole-page answers.
    if (action === "timeline") return eventTimelineSchema;
    // FLOW-784: the event's tagged influencers, whole list on every change.
    if (action === "influencers") return eventInfluencerListSchema;
    if (action === "payments") return eventPaymentsSchema;
    if (action === "rental-requests") return rentalRequestSchema.array();
    // Preparation progress (FLOW-606: retry a failed step), pull list and kitchen menu
    // (FLOW-133/134/137). The path is /api/events/<id>/<action>/..., so the
    // regenerate preview is told apart by its tail.
    if (action === "planning") return path.includes("/planning/outputs/") ? regeneratePreviewSchema : planningProgressSchema;
    if (action === "trucks") return truckLogSchema;
    if (action === "closeout") return closeoutSchema;
    // FLOW-670: a pull line's edit and check answer with that line.
    if (action === "pull-list" && /\/pull-list\/lines\/[^/]+(\/status)?$/.test(path) && ["PATCH", "POST"].includes(method))
      return pullLineSchema;
    if (action === "pull-list" || action === "kitchen-menu")
      return path.endsWith("/regenerate/preview")
        ? regeneratePreviewSchema
        : action === "pull-list"
          ? pullListSchema
          : kitchenMenuSchema;
    // Banquet event order (FLOW-143/144/148): every call answers with the whole BEO.
    // FLOW-521: a structured BEO's editor data, Review changes and Save.
    if (action === "beo" && path.includes("/beo/structured")) {
      if (path.endsWith("/structured/resync")) return z.object({ document: structuredDocumentSchema });
      if (path.endsWith("/structured/save")) return structuredBeoSaveTicketSchema;
      if (path.endsWith("/structured/edit-lock")) return proposalEditLockSchema;
      return structuredBeoSchema;
    }
    if (action === "beo") return path.endsWith("/scene") && method === "GET" ? beoSceneSchema : beoViewSchema;
    // Holds, conflicts and consumable needs (FLOW-76/77/85).
    if (action === "reservations")
      return method === "GET" ? reservationSchema.array() : reservationSchema;
    if (action === "conflicts") return conflictSchema.array();
    if (action === "requirements") return requirementSchema.array();
    // The Drinks card (FLOW-487) and the event's Cards menu (FLOW-483).
    if (action === "drinks") return eventDrinksSchema;
    if (action === "cards") return eventCardStateSchema;
    const schema =
      resource === "clients"
        ? clientSchema
        : resource === "venues"
          ? venueSchema
          : eventSchema;
    return !id && method === "GET" ? schema.array() : schema;
  }
  if (resource === "reservations") return reservationSchema;
  if (resource === "reservation-conflicts") return conflictSchema;
  // Proposals (FLOW-122/123): the event's list, the upload ticket, and otherwise
  // the proposal with its versions and stage history.
  if (resource === "proposals") {
    if (id === "contracts" && action === "all") return contractListSchema.array();
    if (id === "addendums" && action === "open") return openAddendumSchema.array();
    // The Proposals library (FLOW-276).
    if (id === "files" && !action) return proposalLibraryFileSchema.array();
    // FLOW-376 AC4: whether a proposal template exists.
    if (id === "template" && !action) return proposalTemplateStatusSchema;
    // FLOW-511: the whole catalog, for the bulk import's reviews.
    if (id === "catalog" && !action) return proposalCatalogSchema;
    if (id === "event") {
      const tail = path.split("/");
      if (tail.includes("contracts")) return contractSchema.array();
      if (tail.includes("addendums")) return method === "GET" ? addendumSchema.array() : addendumSchema;
    }
    if (!id && method === "GET") return proposalSchema.array();
    // FLOW-401: the document editor's lock.
    if (action === "edit-lock") return proposalEditLockSchema;
    // FLOW-517: the structured editor's data (current version or New from template).
    // FLOW-518: the priced sections' search options and the associated rentals.
    if (action === "structured" && path.split("/")[5] === "catalog") return structuredCatalogSchema;
    if (action === "structured" && path.split("/")[5] === "rentals") return structuredRentalsSchema;
    // FLOW-519: the Drinks section for drinks not saved yet.
    if (action === "structured" && path.split("/")[5] === "drinks") return structuredDrinksSchema;
    // New from template's choices: company proposal templates and the person's own.
    if (action === "structured" && path.split("/")[5] === "templates") return proposalTemplateChoiceSchema.array();
    if (action === "structured") return structuredContextSchema;
    // FLOW-400: Delete.
    if (method === "DELETE" && !action) return proposalDeleteResultSchema;
    if (action === "mapping") return proposalMappingSchema.nullable();
    if (action === "previous-mapping") return proposalMappingSchema.nullable();
    if (action === "catalog") return proposalCatalogSchema;
    if (action === "contracts") return contractSchema;
    // Generate BEO from a proposal (FLOW-337).
    if (action === "beo") return beoViewSchema;
    if (action === "versions" && !path.split("/")[5])
      return proposalUploadTicketSchema;
    return proposalDetailSchema;
  }
  if (resource === "settings") {
    if (!id) return businessSettingsSchema;
    if (id === "history") return settingsHistoryEntrySchema.array();
    if (id === "company") return companyProfileSchema;
    if (id === "defaults") return businessDefaultsSchema;
    // Settings › Fields (FLOW-387).
    if (id === "fields") return fieldAvailabilitySchema;
    if (id === "lists" && path.split("/")[5] === "order")
      return listValueSchema.array();
    return listValueSchema;
  }
  if (resource === "imports") {
    if (id === "modules")
      return action ? importModuleSchema : importModuleSchema.array();
    if (id === "dry-run") return importRowPlanSchema.array();
    // FLOW-511: a bulk-imported file's new lead.
    if (id === "leads") return importLeadResultSchema;
    if (action === "rows") return importBatchResultSchema;
    return !id && method === "GET" ? importLogSchema.array() : importLogSchema;
  }
  // A person's whole set of skills (FLOW-805).
  if (resource === "staff" && action === "skills") return staffSkillSchema.array();
  if (resource === "staff")
    return !id && method === "GET" ? staffMemberSchema.array() : staffMemberSchema;
  // Skills and their categories (FLOW-805), and position suggestions (FLOW-806).
  if (resource === "skills") {
    if (id === "categories") return action === "order" ? skillCatalogSchema : skillCategorySchema;
    if (id === "bulk") return z.object({ changed: z.number().int() });
    if (!id && method === "POST") return skillSchema;
    if (!id || id === "order" || id === "positions") return skillCatalogSchema;
    return skillSchema.partial({ people: true });
  }
  // Staff pay and the Payroll tab (FLOW-270).
  if (resource === "staff-pay") {
    if (id === "exceptions")
      return method === "DELETE" ? z.object({ archived: z.string() }) : payExceptionSchema;
    return method === "GET" ? payrollSchema : staffPaySchema;
  }
  // Messages (FLOW-802..804).
  if (resource === "messages") {
    const [, , , , , messageId, sub] = path.split("/");
    if (!id) return conversationListSchema;
    if (id === "people") return messagePeopleSchema;
    if (id === "quick-picks") return quickPickListSchema;
    if (id === "direct" || id === "groups") return conversationDetailSchema;
    if (action === "read") return z.object({ ok: z.literal(true) });
    if (action === "members") return method === "DELETE" ? z.object({ ok: z.literal(true) }) : conversationDetailSchema;
    if (action === "messages") {
      if (!messageId) return method === "GET" ? messagePageSchema : messageSchema;
      if (sub === "readers") return messageReadersSchema;
      return messageSchema;
    }
    return conversationDetailSchema;
  }
  // Notification center and email settings (FLOW-43).
  if (resource === "notifications") {
    if (id === "preferences") return notificationPreferenceSchema.array();
    if (action === "read") return notificationSchema;
    return notificationInboxSchema;
  }
  // Tasks (FLOW-58): every write answers with the whole task. The dashboard
  // (FLOW-61), saved views (FLOW-59) and templates (FLOW-62) have their own.
  if (resource === "tasks") {
    if (id === "dashboard") return taskDashboardSchema;
    if (id === "views") return method === "GET" ? taskViewSchema.array() : taskViewSchema;
    if (id === "templates") {
      if (path.split("/")[5] === "apply") return applyTemplateResultSchema;
      return !action && method === "GET" ? taskTemplateSchema.array() : taskTemplateSchema;
    }
    if (action === "assignments") return taskAssignmentSchema.array();
    // FLOW-670: many tasks archived or restored in one request.
    if ((id === "archive" || id === "restore") && !action) return taskBulkArchiveResultSchema;
    if (action === "archive" || action === "restore") return z.object({ id: z.string(), archived: z.boolean() });
    // FLOW-670: a list's edit asks for the row it shows.
    if (!action && method === "PATCH" && query.get("view") === "summary") return taskSummarySchema;
    return !id && method === "GET" ? taskSummarySchema.array() : taskSchema;
  }
  if (resource === "sops")
    return !id && method === "GET" ? sopSummarySchema.array() : sopSchema;
  // Help guides (FLOW-800): Help's list, Manage guides' reorder, one guide.
  if (resource === "help-guides") {
    if (action === "archive" || action === "restore") return z.object({ id: z.string(), archived: z.boolean() });
    return (!id && method === "GET") || id === "reorder" ? guideSummarySchema.array() : guideSchema;
  }
  // Basic calendar (FLOW-63), its default views (FLOW-66) and one event for the
  // side panel (FLOW-409).
  if (resource === "calendar") {
    if (id === "views") return calendarViewsSchema;
    if (id === "events") return calendarEventSchema;
    return calendarSchema;
  }
  // Address autofill (FLOW-696): the Google Places proxy.
  if (resource === "places") return id === "details" ? placeDetailsSchema : placeSuggestionsSchema;
  // The viewer's own Google Calendar (FLOW-268).
  if (resource === "google-calendar") {
    if (id === "events") return googleEventsSchema;
    if (id === "connect") return googleConnectSchema;
    return googleCalendarStatusSchema;
  }
  // Approval requests (FLOW-44): every decision answers with the whole request.
  if (resource === "approvals")
    return !id ? approvalRequestSchema.array() : approvalRequestSchema;
  // Kitchen › Overview (FLOW-293, FLOW-621), an event's kitchen menu page, and
  // a line's Who, Progress and Notes (FLOW-404).
  if (resource === "kitchen")
    return id === "overview" ? kitchenOverviewSchema : id === "menus" ? kitchenEventMenusSchema : id === "events" ? kitchenEventMenuSchema : kitchenLineResultSchema;
  // FLOW-832: Add items in the page's Edit answers with the lines to add.
  if (resource === "order-lists")
    return !id && method === "GET" ? orderListSchema.array() : id === "suggested-lines" ? orderLineSchema.array() : orderListSchema;
  // Shared Marketing notes (FLOW-341 A2); FLOW-853: the list of those with text.
  if (resource === "area-notes") return id ? areaNoteSchema : areaNoteListSchema;
  // Marketing's social links (FLOW-780) and Canva designs (FLOW-781).
  if (resource === "marketing") {
    if (id === "socials") return socialLinksSchema;
    // FLOW-783: the Social leads view.
    if (id === "social-leads") return socialLeadListSchema;
    // FLOW-790: the Events tab's rows; FLOW-792: orders (the list, or one order).
    if (id === "events") return marketingEventListSchema;
    if (id === "orders") return !action && method === "GET" ? marketingOrderSchema.array() : marketingOrderSchema;
    const [, , , , , designAction] = path.split("/");
    if (designAction === "archive" || designAction === "restore") return z.object({ id: z.string().uuid() });
    return method === "GET" ? canvaDesignListSchema : canvaDesignSchema;
  }
  // Stored roles (FLOW-393).
  if (resource === "roles") return id === "holders" ? roleHolderSchema.array() : !id && method === "GET" ? roleInfoSchema.array() : roleInfoSchema;
  // Notes docs (FLOW-355/356).
  if (resource === "notes") {
    if (!id && method === "GET") return noteDocSummarySchema.array();
    if (id === "pinned") return noteDocSchema.nullable();
    // History (FLOW-812): sittings, a version's text; Restore answers with the doc.
    if (action === "history") return versionEntrySchema.array();
    if (action === "versions") return path.endsWith("/restore") ? noteDocSchema : versionContentSchema;
    if (path.endsWith("/archive") || path.endsWith("/restore")) return noteDocSummarySchema;
    return noteDocSchema;
  }
  // Settings › Templates (FLOW-515).
  if (resource === "invoices") {
    // The invoice page's History card (FLOW-610).
    if (action === "history") return historyEntrySchema.array();
    return !id && method === "GET" ? invoiceSchema.array() : invoiceSchema;
  }
  if (resource === "document-templates") {
    if (action === "archive") return z.null();
    return !id && method === "GET" ? templateSummarySchema.array() : documentTemplateSchema;
  }
  // Influencers (FLOW-782), their events and activity (FLOW-784/809).
  if (resource === "influencers") {
    // Marketing › Overview's "Tagged, not posted yet" card.
    if (id === "unposted") return unpostedTagsSchema;
    if (action === "archive" || action === "restore") return z.object({ id: z.string().uuid() });
    if (action === "events") return influencerEventListSchema;
    if (action === "activity") return influencerActivityListSchema;
    return !id && method === "GET" ? influencerListSchema : influencerSchema;
  }
  // Email templates and drafting from an event or an influencer (FLOW-807/809).
  if (resource === "email-templates") {
    if (id === "fill") return emailFillSchema;
    if (action === "used") return z.union([communicationSchema, influencerActivitySchema]);
    return !id && method === "GET" ? emailTemplateSchema.array() : emailTemplateSchema;
  }
  throw new Error(`Missing shared response contract for ${method} ${path}`);
}
