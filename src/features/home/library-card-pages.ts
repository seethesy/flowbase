import { createElement, lazy, type ComponentType, type LazyExoticComponent } from "react";
import type { NoteHeading } from "../../../shared/notes";

// The page behind each address in the catalog of cards
// (shared/dashboard-library.ts): the same component its route shows, loaded only
// when a Dashboard has one of its cards. A unit test keeps the two lists equal.
// An Admin's own tab isn't here: it is only a page layout.
type Page = LazyExoticComponent<ComponentType>;
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K): Page =>
  lazy(() => load().then((module) => ({ default: module[name] })));

const headings = () => import("./heading-overview");
const salesTabs = () => import("../sales/sales-tabs");
const inventory = () => import("../inventory/inventory");
const documents = () => import("../documents/documents");
const photos = () => import("../documents/photos");
const financials = () => import("../leads/financial-lists");
const beoLibrary = () => import("../beo/beo-library");
const notes = (heading: NoteHeading): Page =>
  lazy(() => import("../notes/notes-pages").then(({ NotesListPage }) => ({ default: () => createElement(NotesListPage, { heading }) })));

export const libraryCardPages: Record<string, Page> = {
  "/tasks": page(() => import("../tasks/task-dashboard"), "TaskDashboardPage"),
  "/tasks/all": page(() => import("../tasks/task-lists"), "TaskList"),
  "/tasks/templates": page(() => import("../tasks/task-templates"), "TaskTemplates"),
  "/sales/pipeline": page(() => import("../sales/sales-pipeline"), "SalesPipeline"),
  "/leads": page(() => import("../leads/leads"), "LeadInbox"),
  "/leads/dashboard": page(() => import("../leads/lead-dashboard"), "LeadDashboardPage"),
  "/leads/contracts": page(financials, "ContractsPage"),
  "/leads/payment": page(financials, "PaymentPage"),
  "/proposals": page(() => import("../sales/proposal-library"), "ProposalLibrary"),
  "/sales/invoices": page(() => import("../sales/invoices/invoices"), "InvoicesPage"),
  "/sales/time-tracking": page(() => import("../sales/time-tracking-page"), "SalesTimeTrackingPage"),
  "/sales/overview": page(() => import("../sales/sales-overview"), "SalesOverview"),
  "/sales/past-events": page(salesTabs, "PastEventsPage"),
  "/sales/network": page(salesTabs, "SalesNetworkPage"),
  "/sales/analytics": page(salesTabs, "SalesAnalyticsPage"),
  "/sales/pricing": page(() => import("../sales/pricing"), "PricingPage"),
  "/events/overview": page(() => import("../events/calendar"), "CalendarPage"),
  "/production": page(() => import("../events/production"), "ProductionOverviewPage"),
  "/events/beos": page(beoLibrary, "BeoLibrary"),
  "/documents/beos": page(beoLibrary, "BeoLibrary"),
  "/staffing/my-schedule": page(() => import("../staff/my-schedule"), "MySchedulePage"),
  "/staffing/schedule": page(() => import("../staff/schedule"), "StaffingSchedulePage"),
  "/staff": page(() => import("../staff/staff"), "StaffDirectory"),
  "/sops": page(() => import("../tasks/sops"), "SopLibrary"),
  "/compensation/hours": page(() => import("../staff/compensation/hours"), "HoursPage"),
  "/compensation/earnings": page(() => import("../staff/compensation/earnings"), "EarningsPage"),
  "/compensation/staff-hours": page(() => import("../staff/compensation/staff-hours"), "StaffHoursPage"),
  "/compensation/payroll": page(() => import("../staff/compensation/payroll"), "PayrollPage"),
  "/staffing/notes": notes("staffing"),
  "/marketing/notes": notes("marketing"),
  "/documents/notes": notes("documents"),
  "/inventory": page(inventory, "InventoryList"),
  "/inventory/bar": page(inventory, "BarList"),
  "/inventory/order": page(() => import("../inventory/inventory-order"), "OrderTab"),
  "/inventory/order/approvals": page(() => import("../inventory/approval-queue"), "ApprovalQueue"),
  "/vendors": page(() => import("../inventory/vendors"), "VendorList"),
  "/inventory/photos": page(photos, "InventoryPhotosPage"),
  "/kitchen/overview": page(() => import("../kitchen/kitchen-overview"), "KitchenOverviewPage"),
  "/recipes": page(() => import("../kitchen/recipe-list"), "RecipeList"),
  "/kitchen/ingredients": page(inventory, "IngredientList"),
  "/kitchen/menus": page(() => import("../kitchen/kitchen-screen"), "MenusPage"),
  "/kitchen/photos": page(photos, "KitchenPhotosPage"),
  "/marketing/overview": page(headings, "MarketingOverview"),
  "/marketing/socials": page(headings, "MarketingSocials"),
  "/marketing/influencers": page(() => import("./influencers"), "MarketingInfluencers"),
  "/marketing": page(() => import("./content-library"), "ContentLibraryPage"),
  "/marketing/partners": page(headings, "MarketingPartners"),
  "/marketing/events": page(headings, "MarketingEvents"),
  "/marketing/orders": page(headings, "MarketingOrders"),
  "/marketing/seo": page(headings, "MarketingSeo"),
  "/marketing/website": page(headings, "MarketingWebsite"),
  "/marketing/analytics": page(headings, "MarketingAnalytics"),
  "/documents/overview": page(headings, "DocumentsOverview"),
  "/documents": page(documents, "DocumentsPage"),
  "/documents/templates": page(documents, "TemplatesPage"),
};
