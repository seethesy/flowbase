import { foodPackageSchema } from "../../shared/food-packages";
import { systemStatusSchema } from "../../shared/system-health";
import { invoiceRowSchema, invoiceSchema } from "../../shared/invoices";
import { invoiceSendPreviewSchema } from "../../shared/invoice-email";
import { noteDocSchema, noteDocSummarySchema, placeNotesSchema, tabNoteCountsSchema } from "../../shared/notes";
import { versionContentSchema, versionEntrySchema } from "../../shared/version-history";
import { beoTemplateChoicesSchema, beoTemplateSchema, documentTemplateSchema, proposalTemplateChoiceSchema, templateSummarySchema } from "../../shared/document-template";
import { structuredCatalogSchema, structuredContextSchema, structuredDocumentSchema, structuredDrinksSchema, structuredRentalsSchema } from "../../shared/structured-document";
import { z } from "zod";
import { deletedSkillsSchema, skillCatalogSchema, skillCategorySchema, skillSchema, staffSkillSchema } from "../../shared/skills";
import { placeDetailsSchema, placeSuggestionsSchema } from "../../shared/places";
import { transcriptionSchema } from "../../shared/transcription";
import { usageBatchResultSchema, usageStatusSchema } from "../../shared/app-usage";
import { usageReportSchema } from "../../shared/app-usage-reports";
import { operationalReportSchema } from "../../shared/operational-reports";
import { homeDashboardSchema, dashboardPartSchemas, isDashboardPart } from "../../shared/home-dashboard";
import { savedDashboardLayoutSchema } from "../../shared/dashboard-layout";
import { dashboardCardsSchema } from "../../shared/dashboard-cards";
import { savedPinSchema } from "../../shared/action-bar-pin";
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
import { authConfigSchema, staffAccessSchema, trackingNoticeSchema, userSchema } from "../../shared/users";
import { versionNoticeSchema } from "../../shared/changelog";
import { appearanceSchema } from "../../shared/appearance";
import { soundsSchema } from "../../shared/sounds";
import { animationsSchema } from "../../shared/animations";
import { pictureSavedSchema, profilePicturesSchema } from "../../shared/profile-pictures";
import { shortcutsSchema } from "../../shared/shortcuts";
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
import { eventTabStateSchema } from "../../shared/event-tabs";
import { beoSceneSchema, beoViewSchema } from "../../shared/beo";
import { offlineBeosSchema } from "../../shared/offline-beos";
import { beoListRowSchema } from "../../shared/beo-list";
import { beoImportResultSchema } from "../../shared/beo-import";
import { structuredBeoSchema } from "../../shared/structured-beo";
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
import { eventFinancialsSchema } from "../../shared/event-financials";
import { eventPaymentsSchema, paymentListRowSchema } from "../../shared/payments";
import {
  availabilitySchema,
  conflictSchema,
  reservationSchema,
} from "../../shared/reservations";
import {
  createdProposalSchema,
  proposalDetailSchema,
  proposalLibraryFileSchema,
  proposalTemplateStatusSchema,
  proposalSchema,
  proposalUploadTicketSchema,
  proposalEditLockSchema,
  proposalDeleteResultSchema,
  proposalCopyChoicesSchema,
  proposalImportTicketSchema,
} from "../../shared/proposals";
import { appliedOptionSchema, proposalOptionEditorSchema, proposalOptionsSchema } from "../../shared/proposal-options";
import { signatureTicketSchema } from "../../shared/signatures";
import { proposalCatalogSchema, proposalMappingSchema } from "../../shared/proposal-mapping";
import { importLeadResultSchema } from "../../shared/import-file-match";
import { addendumSchema, contractListSchema, contractSchema } from "../../shared/contracts";
import {
  itemSchema,
  sectionSchema,
  movementSchema,
  costChangeSchema,
  stockCountSchema,
  stockCountSummarySchema,
  inventoryCategorySchema,
  inventoryTypeSchema,
  locationChangeResultSchema,
} from "../../shared/inventory";
import {
  leadSchema,
  leadDashboardSchema,
  leadOwnerSchema,
  leadDuplicateSchema,
  leadBeoSchema,
  leadStatusChangeEntrySchema,
} from "../../shared/leads";
import { clearResultSchema, deletedCountSchema, deletedRecordSchema, deleteResultSchema, purgeResultSchema } from "../../shared/deletions";
import { searchResultSchema } from "../../shared/search";
import { vendorDetailSchema, vendorSchema } from "../../shared/vendors";
import { priceItemSchema } from "../../shared/pricing";
import {
  timeReportSchema,
  activityRecordedSchema,
} from "../../shared/time-tracking";
import { attachmentCoversSchema, attachmentNameSchema, attachmentSchema, uploadTicketSchema } from "../../shared/attachments";
import { documentRowSchema, documentSchema, documentUploadCancelSchema, documentUploadTicketSchema, madeDocumentsSchema } from "../../shared/documents";
import { photoMarkupSchema } from "../../shared/photo-markup";
import { photoFolderSchema, photoSchema } from "../../shared/photos";
import { contentAlbumSchema, contentChangedSchema, contentItemSchema, contentReviewSchema, eventContentItemSchema, eventContentSchema } from "../../shared/content";
import { communicationSchema } from "../../shared/communications";
import { emailFillSchema, emailTemplateSchema } from "../../shared/email-templates";
import {
  automatedEmailsSchema, clientEmailSchema, proposalSendPdfTicketSchema, proposalSendResultSchema, proposalSendSchema, testEmailSentSchema,
} from "../../shared/client-emails";
import { sopSchema, sopSummarySchema } from "../../shared/sops";
import { historyEntrySchema } from "../../shared/audit";
import { eventActivitySchema } from "../../shared/event-activity";
import { clientRecipeSchema, recipeCountsSchema, recipeSchema, scaledRecipeSchema } from "../../shared/recipes";
import { associatedItemViewSchema, masterItemLookupSchema } from "../../shared/associated-items";
import {
  businessDefaultsSchema,
  businessSettingsSchema,
  companyProfileSchema,
  listDeleteResultSchema,
  listValueSchema,
} from "../../shared/settings";
import { recentChangeSchema } from "../../shared/recent-changes";
import { completedTasksSchema } from "../../shared/completed-tasks";
import { staffMemberSchema } from "../../shared/staff";
import { payExceptionSchema } from "../../shared/staff-pay";
import { earningsSchema, myHoursSchema, pastPaycheckSchema, payrollViewSchema, staffHoursSchema } from "../../shared/compensation";
import { approvalsSchema } from "../../shared/hours-approvals";
import { hoursRowSchema } from "../../shared/work-hours";
import { payRatesSchema, positionPaySchema, staffRateSchema } from "../../shared/pay-rates";
import { paySettingsScheduleSchema } from "../../shared/pay-periods";
import {
  notificationInboxSchema,
  notificationPreferencesSchema,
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
  taskCreateManyResultSchema,
  taskDashboardSchema,
  taskDashboardSectionSchema,
  taskAssignmentSchema,
  taskBulkArchiveResultSchema,
  taskSchema,
  taskSummarySchema,
  taskTemplateSchema,
  taskSuggestionsSchema,
  taskViewSchema,
} from "../../shared/tasks";
import { approvalRequestSchema } from "../../shared/approvals";
import { calendarEventSchema, calendarSchema, calendarViewsSchema } from "../../shared/calendar";
import {
  googleCalendarStatusSchema,
  googleConnectSchema,
  googleEventsSchema,
} from "../../shared/google-calendar";
import { bulkEditResultSchema, bulkUndoResultSchema } from "../../shared/inventory-bulk";
import { inventoryChangeResultSchema, pendingInventoryChangeSchema } from "../../shared/inventory-changes";
import { orderLineSchema, orderListSchema } from "../../shared/order-lists";
import { figuresReportSchema } from "../../shared/analytics";
import { clientsReportSchema } from "../../shared/analytics-clients";
import { partnersReportSchema } from "../../shared/analytics-partners";
import { vendorPriceItemSchema, vendorPricesSchema } from "../../shared/vendor-prices";
import { pricingBaselineSchema, simulatorProposalSchema } from "../../shared/pricing-simulator";
import { journeyReportSchema, leadTimesReportSchema, lostReportSchema, replyTimesReportSchema } from "../../shared/sales-reports";
import { targetsSchema } from "../../shared/analytics-targets";
import { cashFlowReportSchema } from "../../shared/cash-flow";
import { revenueForecastSchema } from "../../shared/revenue-forecast";
import { scorecardSchema } from "../../shared/scorecard";
import { salesClientSchema, salesOverviewSchema, salesReportSchema, salesRowSchema, salesViewSchema } from "../../shared/sales";
import {
  importBatchResultSchema,
  importLogSchema,
  importModuleSchema,
  importRowPlanSchema,
} from "../../shared/imports";

import { kitchenEventMenuSchema, kitchenEventMenusSchema, kitchenLineResultSchema, kitchenOverviewSchema } from "../../shared/kitchen-overview";
import { fieldAvailabilitySchema } from "../../shared/field-availability";
import { roleHolderSchema, roleInfoSchema } from "../../shared/access";
import { guideSchema, guideSummarySchema } from "../../shared/help-guides";
import { canvaDesignListSchema, canvaDesignSchema, designCountsSchema, designPictureSchema, socialLinksSchema } from "../../shared/marketing";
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
import { marketingEventListSchema, marketingEventRowSchema } from "../../shared/marketing-events";
import { marketingOrderSchema, openOrdersSchema } from "../../shared/marketing-orders";

// Compensation's routes; null for a path of another area.
function compensationContract(path: string, method: string): z.ZodType | null {
  const [, , resource, id] = path.split("/");
  if (resource === "hours") {
    if (id === "approvals" && method === "GET") return approvalsSchema;
    if (id === "submit") return z.object({ submitted: z.number() });
    // Confirming, approving and sending back answer that it is done.
    if (id === "cards" || id === "approvals" || method === "DELETE") return z.object({}).loose();
    return !id && method === "GET" ? myHoursSchema : hoursRowSchema;
  }
  if (resource === "earnings") return id === "past" ? pastPaycheckSchema.array() : earningsSchema;
  if (resource === "staff-hours") {
    if (id === "save") return z.object({ saved: z.number() });
    return id === "approve" ? z.object({ approved: z.number() }) : staffHoursSchema;
  }
  if (resource === "payroll") return payrollViewSchema;
  if (resource === "staff-pay") {
    if (method === "GET") return payExceptionSchema.array();
    return method === "DELETE" ? z.object({ archived: z.string() }) : payExceptionSchema;
  }
  return null;
}

export function responseSchema(
  path: string,
  method: string,
  status: number,
  query: URLSearchParams = new URLSearchParams(),
): z.ZodType {
  if (status >= 400) return apiErrorSchema;
  const [, , resource, id, action] = path.split("/");
  if (resource === "health") return healthSchema;
  // Bulk delete and restore.
  if (resource === "deletions")
    return !id ? deletedRecordSchema.array() : id === "clear" ? clearResultSchema : id === "count" ? deletedCountSchema
      : action === "restore" ? z.object({ restored: z.array(z.string()) })
      // Delete permanently and Clear history (Admin).
      : action === "purge" ? purgeResultSchema : deleteResultSchema;
  // Admin live text editing: GET and PUT answer with every override.
  // Saved edits no screen matches; POST answers 204.
  if (resource === "copy" && id === "orphans") return orphansSchema;
  if (resource === "copy") return copyOverridesSchema;
  // Page layouts: GET and PUT answer with the saved layout, or null
  // with none saved. DELETE answers 204.
  if (resource === "layout") return savedLayoutSchema;
  // The Admin's saved colors: GET and PUT answer with them, or null.
  if (resource === "layout-palette") return z.object({ palette: paletteSchema.nullable() });
  // Which roles see each heading and tab: GET and PUT answer with every list.
  if (resource === "permissions" && id === "navigation") return navVisibilitySchema;
  // The sidebar's arrangement: GET and PUT answer with it, or null.
  // Deleting and renaming the Admin's own tabs answers with both settings.
  if (resource === "permissions" && id === "navigation-layout" && action === "tabs")
    return z.object({ layout: navLayoutSchema.nullable(), hidden: navVisibilitySchema.shape.hidden }).strict();
  if (resource === "permissions" && id === "navigation-layout") return z.object({ layout: navLayoutSchema.nullable() });
  // Roles and permissions: GET and PUT answer with the matrix.
  if (resource === "permissions") return permissionsSchema;
  // Staffing › Schedule: My shifts, the sheet (its edits
  // answer with the event's row), the Grid and availability.
  if (resource === "schedule") {
    if (id === "sheet") return action ? sheetEventSchema : staffingSheetSchema;
    if (id === "week") return scheduleWeekSchema;
    if (id === "availability") return personAvailabilitySchema;
    if (id === "unavailable") return path.split("/")[5] === "archive" ? z.unknown() : unavailableSchema;
    return shiftRowSchema.array();
  }
  // The whole Dashboard, or one built-in card's part.
  if (resource === "home" && id === "dashboard") return action && isDashboardPart(action) ? dashboardPartSchemas[action] : homeDashboardSchema;
  // A person's own Dashboard arrangement: GET answers with it or null, PUT
  // with what was saved. DELETE answers 204.
  if (resource === "home" && id === "dashboard-layout") return savedDashboardLayoutSchema;
  // Every card this person can put on it.
  if (resource === "home" && id === "dashboard-cards") return dashboardCardsSchema;
  // A person's own action bar pin: GET answers with the pinned record or null,
  // PUT with the pinned record. DELETE answers 204.
  if (resource === "home" && id === "action-bar-pin") return savedPinSchema;
  if (resource === "home" && id === "my-shifts") return z.object({ count: z.number().int() });
  if (resource === "home" && id === "kitchen") return z.object({ menus: z.number().int(), openOrderLists: z.number().int() });
  if (resource === "home" && id === "kitchen-orders") return z.array(z.object({ id: z.string(), fromDate: z.string(), toDate: z.string(), status: z.string() }));
  if (resource === "operational-reports") return operationalReportSchema;
  if (resource === "admin" && id === "usage") return z.array(z.object({ percent: z.number().nullable() }));
  if (resource === "admin" && id === "collector-health") return z.array(z.object({ status: z.string() }));
  // Developer › Connections.
  if (resource === "admin" && id === "system-status") return systemStatusSchema;
  if (resource === "admin" && id === "connections") return connectionsSchema;
  if (resource === "admin" && id === "sms-outbox") return z.array(z.object({ id: z.string(), status: z.string() }));
  // Developer › Connections › System status: Retry answers with the requeued job.
  if (resource === "admin" && id === "jobs" && action) return z.object({ id: z.string(), status: z.string() });
  if (resource === "admin" && ["jobs", "ingest-receipts"].includes(id ?? "")) return z.array(z.unknown());
  if (resource === "auth")
    return id === "config" ? authConfigSchema : id === "tracking-notice" ? trackingNoticeSchema : id === "version-notice" ? versionNoticeSchema : id === "appearance" ? appearanceSchema : id === "sounds" ? soundsSchema : id === "animations" ? animationsSchema : id === "profile-pictures" ? profilePicturesSchema : id === "shortcuts" ? shortcutsSchema : userSchema;
  if (resource === "admin" && id === "users")
    return method === "GET" ? staffAccessSchema.array() : userSchema;
  if (resource === "search") return searchResultSchema.array();
  if (resource === "production") {
    if (id === "overview") return productionOverviewSchema;
    if (id === "events" && action) {
      return path.split("/")[5] === "readiness"
        ? readinessCheckSchema.array()
        : productionListSchema;
    }
  }
  if (resource === "analytics") {
    // Overview's reports.
    if (id === "scorecard") return scorecardSchema;
    // GET, and PUT /api/analytics/targets/<year>.
    if (id === "targets") return targetsSchema;
    if (id === "forecast") return revenueForecastSchema;
    if (id === "cash-flow") return cashFlowReportSchema;
    // Vendor Price History: the items to pick from, otherwise one item's prices.
    if (id === "vendor-prices") return action === "items" ? vendorPriceItemSchema.array() : vendorPricesSchema;
    // What the Pricing Simulator starts from.
    if (id === "pricing-simulator") return action === "proposals" ? simulatorProposalSchema.array() : pricingBaselineSchema;
    // Client Lifetime Value, and Venues and Referral Partners.
    if (id === "clients") return clientsReportSchema;
    if (id === "partners") return partnersReportSchema;
    // The Sales tab's reports.
    if (id === "journey") return journeyReportSchema;
    if (id === "reply-times") return replyTimesReportSchema;
    if (id === "lost") return lostReportSchema;
    if (id === "lead-times") return leadTimesReportSchema;
    // The business figures behind the other reports.
    return figuresReportSchema;
  }
  if (resource === "sales") {
    if (id === "reports") return salesReportSchema;
    if (id === "overview") return salesOverviewSchema;
    if (id === "views") return action || method === "POST" ? salesViewSchema : salesViewSchema.array();
    if (id === "clients") return salesClientSchema;
    return salesRowSchema.array();
  }
  if (resource === "time")
    return id === "report" ? timeReportSchema : activityRecordedSchema;
  if (resource === "offline-beos") return offlineBeosSchema;
  // The BEOs tab.
  // Import BEO.
  if (resource === "beos" && id === "import") return beoImportResultSchema;
  if (resource === "beos") return beoListRowSchema.array();
  if (resource === "attachments")
    return id === "names" ? attachmentNameSchema.array()
      : id === "covers" ? attachmentCoversSchema
      : !id && method === "GET"
      ? attachmentSchema.array()
      : !id && method === "POST"
        ? uploadTicketSchema
        : attachmentSchema;
  if (resource === "documents")
    return !id && method === "GET" ? documentRowSchema.array()
      : id === "made" ? madeDocumentsSchema
      : !id && method === "POST" ? documentUploadTicketSchema
        : action === "cancel" ? documentUploadCancelSchema
        : action === "archive" || action === "restore"
          ? z.object({ id: z.string(), restored: z.boolean() }) : documentSchema;
  // Photo galleries.
  if (resource === "photos")
    return id === "folders" ? method === "DELETE" ? z.object({ id: z.string() }) : (action || method !== "GET" ? photoFolderSchema : photoFolderSchema.array())
      : !id ? photoSchema.array()
      : action === "archive" || action === "restore"
        ? z.object({ id: z.string(), restored: z.boolean() })
        // A save of the markup answers the photo.
        : action === "markup" && method === "GET" ? photoMarkupSchema : photoSchema;
  // The content library.
  if (resource === "content" && id === "events")
    return method === "GET" ? eventContentSchema : method === "PATCH" ? eventContentItemSchema : z.object({ id: z.string(), restored: z.boolean() });
  if (resource === "content")
    return id === "albums" ? (action ? contentAlbumSchema : contentAlbumSchema.array())
      : id === "status" || id === "move" ? contentChangedSchema
      // Marketing › Overview's "Content to review" card.
      : id === "review" ? contentReviewSchema
      : id === "uploads" ? (action === "complete" ? contentItemSchema : uploadTicketSchema)
      : contentItemSchema.array();
  if (resource === "communications")
    return method === "GET" ? communicationSchema.array() : communicationSchema;
  if (resource === "leads") {
    if (id === "dashboard") return leadDashboardSchema;
    // Lead owners.
    if (id === "owners")
      return leadOwnerSchema.array();
    if (id === "competitors") return z.string().array();
    // The BEO of each linked event.
    if (action === "beos") return leadBeoSchema.array();
    // The emails the app sent the lead's client; Fix and Resend answers the new one.
    if (action === "emails") return method === "GET" ? clientEmailSchema.array() : clientEmailSchema;
    // The lead's proposals and its status changes.
    if (action === "proposals") return proposalSchema.array();
    if (action === "status-changes") return leadStatusChangeEntrySchema.array();
    if (id === "duplicates")
      return action ? leadSchema : leadDuplicateSchema.array();
    if (id === "assign") return leadSchema.array();
    if (action === "history") return historyEntrySchema.array();
    // POST /api/leads is a manual lead; GET is the list.
    return !id && method === "GET" ? leadSchema.array() : leadSchema;
  }
  if (resource === "inventory") {
    const tail = path.split("/")[5];
    if (id === "master-items") return masterItemLookupSchema;
    if (tail === "associated-items") return associatedItemViewSchema.array();
    // PUT .../categories/order answers with the whole catalog too.
    if (id === "categories") return (!action && method === "GET") || action === "order"
      ? z.object({ categories: inventoryCategorySchema.array(), types: inventoryTypeSchema.array() })
      : inventoryCategorySchema;
    if (id === "types") return inventoryTypeSchema;
    if (id === "items" && action === "changes") return inventoryChangeResultSchema;
    if (id === "items" && action === "bulk") return tail === "undo" ? bulkUndoResultSchema : bulkEditResultSchema;
    if (id === "items" && action === "location") return locationChangeResultSchema;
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
    // Availability, conflicts and allocations of an item.
    if (tail === "availability") return availabilitySchema;
    if (tail === "conflicts") return conflictSchema.array();
    if (tail === "allocations") return itemAllocationSchema.array();
    if (tail === "movements" && method === "GET") return movementSchema.array();
    return !action && method === "GET" ? itemSchema.array() : itemSchema;
  }
  if (resource === "recipes") {
    if (action === "associated-items") return associatedItemViewSchema.array();
    if (id === "client") return clientRecipeSchema.array();
    // The stored client recipe book.
    if (id === "client-book") return documentSchema;
    // How many recipes and menu items the list's filters match.
    if (id === "counts") return recipeCountsSchema;
    if (action === "history") return historyEntrySchema.array();
    if (action === "scale") return scaledRecipeSchema;
    return !id && method === "GET" ? recipeSchema.array() : recipeSchema;
  }
  // Sales › Pricing's price list: the list, otherwise one price.
  if (resource === "pricing") return !id && method === "GET" ? priceItemSchema.array() : priceItemSchema;
  if (resource === "drink-packages") return !id && method === "GET" ? drinkPackageSchema.array() : drinkPackageSchema;
  if (resource === "food-packages") return !id && method === "GET" ? foodPackageSchema.array() : foodPackageSchema;
  // Vendor directory: the list, otherwise the vendor with its items.
  if (resource === "vendors") {
    if (action === "history") return historyEntrySchema.array();
    return !id && method === "GET" ? vendorSchema.array() : vendorDetailSchema;
  }
  if (["clients", "venues", "events"].includes(resource)) {
    if (resource === "events" && id === "payments" && action === "all") return paymentListRowSchema.array();
    if (action === "history") return historyEntrySchema.array();
    if (action === "status-history") return eventStatusChangeSchema.array();
    if (action === "activity") return eventActivitySchema.array();
    if (action === "hub") return eventHubSchema;
    // What turning Internal on would archive, for the confirm.
    if (resource === "events" && action === "internal-archive") return internalArchiveSchema;
    // The poster, the guest restrictions, the Marketing flag and the payment method answer with the event.
    if (resource === "events" && ["poster", "guest-restrictions", "marketing", "payment-method"].includes(action ?? "")) return eventSchema;
    // The event's documents.
    if (resource === "events" && action === "docs") {
      // The Documents menu's "Not created yet" answers with the one document's link.
      return path.split("/")[6] === "ensure" ? eventDocLinkSchema : eventDocsSchema;
    }
    // Staff roster and the event Staffing card: every call answers with the whole roster.
    if (["roster", "shifts", "slots", "staffing"].includes(action)) return eventRosterSchema;
    // Timeline and payments: whole-page answers.
    if (action === "timeline") return eventTimelineSchema;
    // The event's tagged influencers, whole list on every change.
    if (action === "influencers") return eventInfluencerListSchema;
    if (action === "payments") return eventPaymentsSchema;
    // A Finished event's revenue and costs, whole on every change.
    if (action === "financials") return eventFinancialsSchema;
    if (action === "rental-requests") return rentalRequestSchema.array();
    // Preparation progress (retry a failed step), pull list and kitchen menu.
    // The path is /api/events/<id>/<action>/..., so the
    // regenerate preview is told apart by its tail.
    if (action === "planning") return path.includes("/planning/outputs/") ? regeneratePreviewSchema : planningProgressSchema;
    if (action === "trucks") return truckLogSchema;
    if (action === "closeout") return closeoutSchema;
    // A pull line's edit and check answer with that line; its move and every
    // change to the lists' sections with the whole list.
    if (action === "pull-list" && /\/pull-list\/lines\/[^/]+(\/status)?$/.test(path) && ["PATCH", "POST"].includes(method))
      return pullLineSchema;
    if (action === "pull-list" || action === "kitchen-menu")
      return path.endsWith("/regenerate/preview")
        ? regeneratePreviewSchema
        : action === "pull-list"
          ? pullListSchema
          : kitchenMenuSchema;
    // Banquet event order: every call answers with the whole BEO.
    // A structured BEO's editor data, Review changes and Save.
    if (action === "beo" && path.includes("/beo/structured")) {
      if (path.endsWith("/structured/resync")) return z.object({ document: structuredDocumentSchema });
      if (path.endsWith("/structured/edit-lock")) return proposalEditLockSchema;
      return structuredBeoSchema;
    }
    // The templates it can have, and one of them.
    if (action === "beo" && path.includes("/beo/templates")) return path.endsWith("/templates") ? beoTemplateChoicesSchema : beoTemplateSchema;
    if (action === "beo") return path.endsWith("/scene") && method === "GET" ? beoSceneSchema : beoViewSchema;
    // Holds, conflicts and consumable needs.
    if (action === "reservations")
      return method === "GET" ? reservationSchema.array() : reservationSchema;
    if (action === "conflicts") return conflictSchema.array();
    if (action === "requirements") return requirementSchema.array();
    // The Drinks tab and the event's Cards menu.
    if (action === "drinks") return eventDrinksSchema;
    if (action === "cards") return eventCardStateSchema;
    // A tab of its Menu or Pull List card.
    if (action === "tabs") return eventTabStateSchema.array();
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
  // Proposals: the event's list, the upload ticket, and otherwise
  // the proposal with its versions and stage history.
  if (resource === "proposals") {
    if (id === "contracts" && action === "all") return contractListSchema.array();
    // The Proposals library.
    if (id === "files" && !action) return proposalLibraryFileSchema.array();
    // Whether a proposal template exists.
    if (id === "template" && !action) return proposalTemplateStatusSchema;
    // The whole catalog, for the bulk import's reviews.
    if (id === "catalog" && !action) return proposalCatalogSchema;
    // The Create Proposal dialog.
    if (id === "templates" && !action) return proposalTemplateChoiceSchema.array();
    if (id === "copy-choices" && !action) return proposalCopyChoicesSchema;
    if (id === "imports" && !action) return proposalImportTicketSchema;
    if (id === "event") {
      const tail = path.split("/");
      if (tail.includes("contracts")) return contractSchema.array();
      if (tail.includes("addendums")) return method === "GET" ? addendumSchema.array() : addendumSchema;
    }
    if (!id) return method === "GET" ? proposalSchema.array() : createdProposalSchema;
    // Where the PDF to sign goes; sending it answers the proposal.
    if (action === "signatures" && !path.endsWith("/send")) return signatureTicketSchema;
    // Send Proposal: what the dialog opens with, where a browser-made PDF goes,
    // and the send, which answers the proposal and its email.
    if (action === "send" && path.endsWith("/pdf")) return proposalSendPdfTicketSchema;
    if (action === "send") return method === "GET" ? proposalSendSchema : proposalSendResultSchema;
    // The document editor's lock.
    if (action === "edit-lock") return proposalEditLockSchema;
    // The structured editor's data (current version or New from template).
    // The priced sections' search options and the associated rentals.
    if (action === "structured" && path.split("/")[5] === "catalog") return structuredCatalogSchema;
    if (action === "structured" && path.split("/")[5] === "rentals") return structuredRentalsSchema;
    // The Drinks section for drinks not saved yet.
    if (action === "structured" && path.split("/")[5] === "drinks") return structuredDrinksSchema;
    // New from template's choices: company proposal templates and the person's own.
    if (action === "structured" && path.split("/")[5] === "templates") return proposalTemplateChoiceSchema.array();
    if (action === "structured") return structuredContextSchema;
    // Compare Options: the page (a change of an option answers it too), an option in
    // its editor, and the version an applied one is.
    if (action === "options" && path.endsWith("/apply")) return appliedOptionSchema;
    if (action === "options" && method === "GET" && path.split("/")[5]) return proposalOptionEditorSchema;
    if (action === "options") return proposalOptionsSchema;
    // Delete.
    if (method === "DELETE" && !action) return proposalDeleteResultSchema;
    if (action === "mapping") return proposalMappingSchema.nullable();
    if (action === "previous-mapping") return proposalMappingSchema.nullable();
    if (action === "catalog") return proposalCatalogSchema;
    if (action === "contracts") return contractSchema;
    // Generate BEO from a proposal.
    if (action === "beo") return beoViewSchema;
    if (action === "versions" && !path.split("/")[5])
      return proposalUploadTicketSchema;
    return proposalDetailSchema;
  }
  if (resource === "settings") {
    if (!id) return businessSettingsSchema;
    if (id === "history") return recentChangeSchema.array();
    if (id === "company") return companyProfileSchema;
    if (id === "defaults") return businessDefaultsSchema;
    // Company settings › Setup › Events › Fields.
    if (id === "fields") return fieldAvailabilitySchema;
    if (id === "lists" && path.split("/")[5] === "order")
      return listValueSchema.array();
    if (id === "lists" && method === "DELETE") return listDeleteResultSchema;
    // A list value deleted for good.
    if (method === "DELETE") return z.null();
    return listValueSchema;
  }
  if (resource === "imports") {
    if (id === "modules")
      return action ? importModuleSchema : importModuleSchema.array();
    if (id === "dry-run") return importRowPlanSchema.array();
    // A bulk-imported file's new lead.
    if (id === "leads") return importLeadResultSchema;
    if (action === "rows") return importBatchResultSchema;
    return !id && method === "GET" ? importLogSchema.array() : importLogSchema;
  }
  // A person's whole set of skills.
  if (resource === "staff" && action === "completed-tasks") return completedTasksSchema;
  if (resource === "staff" && action === "picture") return pictureSavedSchema;
  if (resource === "staff" && action === "skills") return staffSkillSchema.array();
  if (resource === "staff")
    return !id && method === "GET" ? staffMemberSchema.array() : staffMemberSchema;
  // Skills and their categories.
  if (resource === "skills") {
    if (method === "DELETE") return id === "archived" ? deletedSkillsSchema : z.null();
    if (id === "categories") return action === "order" ? skillCatalogSchema : skillCategorySchema;
    if (id === "bulk") return z.object({ changed: z.number().int() });
    if (id === "order" || (!id && method === "GET")) return skillCatalogSchema;
    return skillSchema;
  }
  // Compensation: hours, earnings, everyone's hours and payroll.
  const compensation = compensationContract(path, method);
  if (compensation) return compensation;
  // Company Settings › Setup › Compensation.
  if (resource === "pay-settings") {
    if (id === "schedule") return paySettingsScheduleSchema;
    if (id === "positions") return positionPaySchema;
    if (id === "staff-rates") return method === "DELETE" ? z.object({ removed: z.string() }) : staffRateSchema;
    return payRatesSchema;
  }
  // Messages.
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
  // Notification center and email settings.
  if (resource === "notifications") {
    if (id === "preferences") return notificationPreferencesSchema;
    if (action === "read") return notificationSchema;
    return notificationInboxSchema;
  }
  // Tasks: every write answers with the whole task. The dashboard,
  // saved views and templates have their own.
  if (resource === "tasks") {
    // The whole dashboard, or All Tasks for the chosen manager.
    if (id === "dashboard") return action === "all" ? taskDashboardSectionSchema : taskDashboardSchema;
    if (id === "views") return method === "GET" ? taskViewSchema.array() : taskViewSchema;
    if (id === "templates") {
      return !action && method === "GET" ? taskTemplateSchema.array() : taskTemplateSchema;
    }
    // Generate tasks' suggestions, and several tasks created at once.
    if (id === "suggestions") return taskSuggestionsSchema;
    if (id === "many" && !action) return taskCreateManyResultSchema;
    if (action === "assignments") return taskAssignmentSchema.array();
    // Many tasks archived or restored in one request.
    if ((id === "archive" || id === "restore") && !action) return taskBulkArchiveResultSchema;
    if (action === "archive" || action === "restore") return z.object({ id: z.string(), archived: z.boolean() });
    // A list's edit asks for the row it shows.
    if (!action && method === "PATCH" && query.get("view") === "summary") return taskSummarySchema;
    return !id && method === "GET" ? taskSummarySchema.array() : taskSchema;
  }
  if (resource === "sops")
    return !id && method === "GET" ? sopSummarySchema.array() : sopSchema;
  // Help guides: Help's list, Manage guides' reorder, one guide.
  if (resource === "help-guides") {
    if (action === "archive" || action === "restore") return z.object({ id: z.string(), archived: z.boolean() });
    return (!id && method === "GET") || id === "reorder" ? guideSummarySchema.array() : guideSchema;
  }
  // Basic calendar, its default views and one event for the
  // side panel.
  if (resource === "calendar") {
    if (id === "views") return calendarViewsSchema;
    if (id === "events") return calendarEventSchema;
    return calendarSchema;
  }
  // Address autofill: the Google Places proxy.
  if (resource === "places") return id === "details" ? placeDetailsSchema : placeSuggestionsSchema;
  // Speech to text: the clip's text and length.
  if (resource === "transcribe") return transcriptionSchema;
  // App analytics: a batch answers how many events it took; the switch
  // answers with the status; the reports.
  if (resource === "app-usage")
    return id === "events" ? usageBatchResultSchema : id === "report" ? usageReportSchema : usageStatusSchema;
  // The viewer's own Google Calendar.
  if (resource === "google-calendar") {
    if (id === "events") return googleEventsSchema;
    if (id === "connect") return googleConnectSchema;
    return googleCalendarStatusSchema;
  }
  // Approval requests: every decision answers with the whole request.
  if (resource === "approvals")
    return !id ? approvalRequestSchema.array() : approvalRequestSchema;
  // Kitchen › Overview, an event's kitchen menu page, and
  // a line's Who, Progress and Notes.
  if (resource === "kitchen")
    return id === "overview" ? kitchenOverviewSchema : id === "menus" ? kitchenEventMenusSchema : id === "events" ? kitchenEventMenuSchema : kitchenLineResultSchema;
  // Add items and Update Suggestions in the page's Edit answer with lines.
  if (resource === "order-lists") {
    if (action === "history") return historyEntrySchema.array();
    if (id === "suggested-lines" || id === "suggestions") return orderLineSchema.array();
    return !id && method === "GET" ? orderListSchema.array() : orderListSchema;
  }
  // Marketing's social links and Canva designs.
  if (resource === "marketing") {
    if (id === "socials") return socialLinksSchema;
    // The Social leads view.
    if (id === "social-leads") return socialLeadListSchema;
    // The Events tab's coming rows, and a page of the past ones.
    if (id === "events") return action === "past" ? marketingEventRowSchema.array() : marketingEventListSchema;
    // Orders: the list, one order, or the Open Orders card's.
    if (id === "orders" && action === "open") return openOrdersSchema;
    if (id === "orders") return !action && method === "GET" ? marketingOrderSchema.array() : marketingOrderSchema;
    // Designs: the numbers per tab, one's picture, or a list.
    const [, , , , , designAction] = path.split("/");
    if (action === "counts") return designCountsSchema;
    if (designAction === "preview") return designPictureSchema;
    if (designAction === "archive" || designAction === "restore") return z.object({ id: z.string().uuid() });
    return method === "GET" ? canvaDesignListSchema : canvaDesignSchema;
  }
  // Stored roles.
  if (resource === "roles") return id === "holders" ? roleHolderSchema.array() : !id && method === "GET" ? roleInfoSchema.array() : roleInfoSchema;
  // Notes docs.
  if (resource === "notes") {
    // A place's notes: /notes/places/<kind>/<key>.
    if (id === "places") return placeNotesSchema;
    if (id === "pinned") return noteDocSchema.nullable();
    // The Marketing tabs that hold notes, for Marketing › Notes' Tab notes.
    if (id === "tabs") return tabNoteCountsSchema;
    // History: sittings, a version's text; Restore answers with the doc.
    if (action === "history") return versionEntrySchema.array();
    if (action === "versions") return path.endsWith("/restore") ? noteDocSchema : versionContentSchema;
    if (path.endsWith("/archive") || path.endsWith("/restore")) return noteDocSummarySchema;
    return noteDocSchema;
  }
  // Company settings › Company › Templates.
  if (resource === "invoices") {
    // The invoice page's History card.
    if (action === "history") return historyEntrySchema.array();
    // The Send dialog: its preview, then the invoice as sent.
    if (action === "send" && method === "GET") return invoiceSendPreviewSchema;
    return !id && method === "GET" ? invoiceRowSchema.array() : invoiceSchema;
  }
  if (resource === "document-templates") {
    if (action === "archive") return z.null();
    return action === "event-types" || (!id && method === "GET") ? templateSummarySchema.array() : documentTemplateSchema;
  }
  // Influencers, their events and activity.
  if (resource === "influencers") {
    // Marketing › Overview's "Tagged, not posted yet" card.
    if (id === "unposted") return unpostedTagsSchema;
    if (action === "archive" || action === "restore") return z.object({ id: z.string().uuid() });
    if (action === "events") return influencerEventListSchema;
    if (action === "activity") return influencerActivityListSchema;
    return !id && method === "GET" ? influencerListSchema : influencerSchema;
  }
  // Company Settings › Company › Templates › Automated Emails; Send Me a Test answers
  // where the test went.
  if (resource === "automated-emails") return action === "test" ? testEmailSentSchema : automatedEmailsSchema;
  // Email templates and drafting from an event or an influencer.
  if (resource === "email-templates") {
    if (id === "fill") return emailFillSchema;
    if (id === "used" || action === "used") return z.union([communicationSchema, influencerActivitySchema]);
    return !id && method === "GET" ? emailTemplateSchema.array() : emailTemplateSchema;
  }
  throw new Error(`Missing shared response contract for ${method} ${path}`);
}
