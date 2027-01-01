import { crossfadePageChanges, lazyPage as lazy } from "./page-transition";
import { T } from "./copy";

import { PageGrid } from "./live-edit/page-grid";
import { Suspense } from "react";
import { CardPlaceholder, LoadingIndicator } from "../components/shared/loading";
import {
  createHashRouter,
  Navigate,
  useParams,
} from "react-router-dom";
import { AppShell } from "../components/layout/AppShell";
import { LoadedEventPages } from "../features/events/loaded-event-pages";
import { arrangedGroups, useNavigationVersion } from "./navigation";
import { usePermissions } from "./permissions";
import { customTabPageKey } from "../../shared/navigation-layout";
import { RouteError } from "../components/RouteError";
import { keyHistoryEntry } from "./back-state";
const InvoicesPage = lazy(() => import("../features/sales/invoices/invoices").then((module) => ({ default: module.InvoicesPage })));
const InvoicePage = lazy(() => import("../features/sales/invoices/invoices").then((module) => ({ default: module.InvoicePage })));
const Dashboard = lazy(() =>
  import("../features/home/dashboard").then((module) => ({ default: module.Dashboard })),
);
const ClientDetail = lazy(() =>
  import("../features/sales/clients").then((module) => ({ default: module.ClientDetail })),
);
const LeadInbox = lazy(() =>
  import("../features/leads/leads").then((module) => ({ default: module.LeadInbox })),
);
const ContractsPage = lazy(() => import("../features/leads/financial-lists").then((module) => ({ default: module.ContractsPage })));
const PaymentPage = lazy(() => import("../features/leads/financial-lists").then((module) => ({ default: module.PaymentPage })));
const LeadDetail = lazy(() =>
  import("../features/leads/leads").then((module) => ({ default: module.LeadDetail })),
);
const LeadProposalRedirect = lazy(() =>
  import("../features/leads/leads").then((module) => ({ default: module.LeadProposalRedirect })),
);
const LeadDashboardPage = lazy(() =>
  import("../features/leads/lead-dashboard").then((module) => ({ default: module.LeadDashboardPage })),
);
const EventDetail = lazy(() =>
  import("../features/events/event-detail").then((module) => ({ default: module.EventDetail })),
);
const EventOperationsPage = lazy(() => import("../features/events/event-operations").then((module) => ({ default: module.EventOperationsPage })));
const preloadEventPages = () => { for (const page of [EventDetail, EventOperationsPage]) page.preload().catch(() => {}); };
const EventBeoEditorPage = lazy(() =>
  import("../features/beo/event-beo").then((module) => ({ default: module.EventBeoEditorPage })),
);
// The BEO's page, in the Proposal page's layout.
const BeoPage = lazy(() =>
  import("../features/beo/beo-page").then((module) => ({ default: module.BeoPage })),
);
const OfflineBeoList = lazy(() =>
  import("../features/beo/offline-beos").then((module) => ({ default: module.OfflineBeoList })),
);
const OfflineBeoPage = lazy(() =>
  import("../features/beo/offline-beos").then((module) => ({ default: module.OfflineBeoPage })),
);
const BeoPrint = lazy(() =>
  import("../features/beo/beo-print").then((module) => ({ default: module.BeoPrint })),
);
const VenueDetail = lazy(() =>
  import("../features/sales/venues").then((module) => ({ default: module.VenueDetail })),
);
const PrintSample = lazy(() =>
  import("../features/beo/print-sample").then((module) => ({ default: module.PrintSample })),
);
const ProposalEditorPage = lazy(() =>
  import("../features/sales/proposal-editor/proposal-editor").then((module) => ({ default: module.ProposalEditorPage })),
);
const OptionEditorPage = lazy(() =>
  import("../features/sales/options/option-editor").then((module) => ({ default: module.OptionEditorPage })),
);
const ProposalOptionsPage = lazy(() =>
  import("../features/sales/options/options-page").then((module) => ({ default: module.ProposalOptionsPage })),
);
const ProposalPage = lazy(() =>
  import("../features/sales/proposal-page").then((module) => ({ default: module.ProposalPage })),
);
const ProposalLibrary = lazy(() =>
  import("../features/sales/proposal-library").then((module) => ({ default: module.ProposalLibrary })),
);
const PastEventsPage = lazy(() => import("../features/sales/sales-tabs").then((module) => ({ default: module.PastEventsPage })));
const SalesNetworkPage = lazy(() => import("../features/sales/sales-tabs").then((module) => ({ default: module.SalesNetworkPage })));
const SalesAnalyticsPage = lazy(() => import("../features/sales/sales-tabs").then((module) => ({ default: module.SalesAnalyticsPage })));
const SalesOverview = lazy(() => import("../features/sales/sales-overview").then((module) => ({ default: module.SalesOverview })));
const SalesPipeline = lazy(() => import("../features/sales/sales-pipeline").then((module) => ({ default: module.SalesPipeline })));
const PricingPage = lazy(() => import("../features/sales/pricing").then((module) => ({ default: module.PricingPage })));
const SalesTimeTrackingPage = lazy(() => import("../features/sales/time-tracking-page").then((module) => ({ default: module.SalesTimeTrackingPage })));
const MarketingAnalytics = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingAnalytics })));
const MarketingOverview = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingOverview })));
const MarketingSocials = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingSocials })));
const MarketingInfluencers = lazy(() => import("../features/home/influencers").then((module) => ({ default: module.MarketingInfluencers })));
const InfluencerPage = lazy(() => import("../features/home/influencer-page").then((module) => ({ default: module.InfluencerPage })));
const MarketingPartners = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingPartners })));
const MarketingEvents = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingEvents })));
const MarketingOrders = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingOrders })));
const MarketingSeo = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingSeo })));
const MarketingWebsite = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.MarketingWebsite })));
const NotesListPage = lazy(() => import("../features/notes/notes-pages").then((module) => ({ default: module.NotesListPage })));
const NoteDocPage = lazy(() => import("../features/notes/notes-pages").then((module) => ({ default: module.NoteDocPage })));
const StaffingSchedulePage = lazy(() => import("../features/staff/schedule").then((module) => ({ default: module.StaffingSchedulePage })));
const MySchedulePage = lazy(() => import("../features/staff/my-schedule").then((module) => ({ default: module.MySchedulePage })));
const DocumentsOverview = lazy(() => import("../features/home/heading-overview").then((module) => ({ default: module.DocumentsOverview })));
const AnalyticsPage = lazy(() => import("../features/analytics/analytics").then((module) => ({ default: module.AnalyticsPage })));
const CompanySettingsPage = lazy(() =>
  import("../features/settings/company-settings").then((module) => ({ default: module.CompanySettingsPage })),
);
const DeveloperPage = lazy(() =>
  import("../features/settings/developer-page").then((module) => ({ default: module.DeveloperPage })),
);
const SettingsPage = lazy(() =>
  import("../features/settings/settings").then((module) => ({ default: module.SettingsPage })),
);
const DocumentsPage = lazy(() => import("../features/documents/documents")
  .then((module) => ({ default: module.DocumentsPage })));
const TemplatesPage = lazy(() => import("../features/documents/documents")
  .then((module) => ({ default: module.TemplatesPage })));
// One document's full page.
const DocumentPage = lazy(() => import("../features/documents/document-page")
  .then((module) => ({ default: module.DocumentPage })));
// Photo galleries.
const ContentLibraryPage = lazy(() => import("../features/home/content-library").then((module) => ({ default: module.ContentLibraryPage })));
const KitchenPhotosPage = lazy(() => import("../features/documents/photos").then((module) => ({ default: module.KitchenPhotosPage })));
const InventoryPhotosPage = lazy(() => import("../features/documents/photos").then((module) => ({ default: module.InventoryPhotosPage })));
const StaffDetail = lazy(() =>
  import("../features/staff/staff-profile").then((module) => ({ default: module.StaffDetail })),
);
const StaffDirectory = lazy(() =>
  import("../features/staff/staff").then((module) => ({ default: module.StaffDirectory })),
);
const HoursPage = lazy(() => import("../features/staff/compensation/hours").then((module) => ({ default: module.HoursPage })));
const EarningsPage = lazy(() => import("../features/staff/compensation/earnings").then((module) => ({ default: module.EarningsPage })));
const StaffHoursPage = lazy(() => import("../features/staff/compensation/staff-hours").then((module) => ({ default: module.StaffHoursPage })));
const PayrollPage = lazy(() => import("../features/staff/compensation/payroll").then((module) => ({ default: module.PayrollPage })));
const InventoryList = lazy(() =>
  import("../features/inventory/inventory").then((module) => ({ default: module.InventoryList })),
);
const OrderTab = lazy(() => import("../features/inventory/inventory-order").then((module) => ({ default: module.OrderTab })));
const OrderListDetail = lazy(() => import("../features/inventory/order-lists").then((module) => ({ default: module.OrderListDetail })));
const ApprovalQueue = lazy(() => import("../features/inventory/approval-queue").then((module) => ({ default: module.ApprovalQueue })));
const InventoryDetail = lazy(() =>
  import("../features/inventory/inventory").then((module) => ({ default: module.InventoryDetail })),
);
const IngredientList = lazy(() =>
  import("../features/inventory/inventory").then((module) => ({ default: module.IngredientList })),
);
const BarList = lazy(() =>
  import("../features/inventory/inventory").then((module) => ({ default: module.BarList })),
);
const CountMode = lazy(() =>
  import("../features/inventory/stock-counts").then((module) => ({ default: module.CountMode })),
);
const ProposalFileImport = lazy(() => import("../features/settings/file-imports").then((module) => ({ default: module.ProposalFileImport })));
const BeoFileImport = lazy(() => import("../features/settings/file-imports").then((module) => ({ default: module.BeoFileImport })));
const ImportPage = lazy(() => import("../features/settings/imports").then((module) => ({ default: module.ImportPage })));
const ImportLogPage = lazy(() => import("../features/settings/imports").then((module) => ({ default: module.ImportLogPage })));
const RecipeList = lazy(() => import("../features/kitchen/recipe-list").then((module) => ({ default: module.RecipeList })));
const RecipeDetail = lazy(() => import("../features/kitchen/recipe-detail").then((module) => ({ default: module.RecipeDetail })));
const ClientRecipeBook = lazy(() => import("../features/kitchen/recipe-books").then((module) => ({ default: module.ClientRecipeBook })));
const ClientRecipePrint = lazy(() => import("../features/kitchen/recipe-books").then((module) => ({ default: module.ClientRecipePrint })));
const KitchenOverviewPage = lazy(() => import("../features/kitchen/kitchen-overview").then((module) => ({ default: module.KitchenOverviewPage })));
const KitchenEventMenuPage = lazy(() => import("../features/kitchen/kitchen-event-menu").then((module) => ({ default: module.KitchenEventMenuPage })));
const KitchenEventMenuPrint = lazy(() => import("../features/kitchen/kitchen-event-menu").then((module) => ({ default: module.KitchenEventMenuPrint })));
const MenusPage = lazy(() => import("../features/kitchen/kitchen-screen").then((module) => ({ default: module.MenusPage })));
const PackagesPage = lazy(() => import("../features/kitchen/packages").then((module) => ({ default: module.PackagesPage })));
const KitchenRecipePrint = lazy(() => import("../features/kitchen/recipe-books").then((module) => ({ default: module.KitchenRecipePrint })));
import { PageHeader } from "../components/shared";
// FullCalendar lives in this chunk only.
const CalendarPage = lazy(() =>
  import("../features/events/calendar").then((module) => ({ default: module.CalendarPage })),
);
// The BEOs tab on Events and on Documents.
const BeoLibrary = lazy(() => import("../features/beo/beo-library").then((module) => ({ default: module.BeoLibrary })));
const BeoListPage = lazy(() =>
  import("../features/beo/beo-list").then((module) => ({ default: module.BeoListPage })),
);
const ProductionOverviewPage = lazy(() =>
  import("../features/events/production").then((module) => ({ default: module.ProductionOverviewPage })),
);
const TaskDetail = lazy(() =>
  import("../features/tasks/tasks").then((module) => ({ default: module.TaskDetail })),
);
const TaskDashboardPage = lazy(() =>
  import("../features/tasks/task-dashboard").then((module) => ({ default: module.TaskDashboardPage })),
);
const TaskList = lazy(() =>
  import("../features/tasks/task-lists").then((module) => ({ default: module.TaskList })),
);
const TaskTemplates = lazy(() =>
  import("../features/tasks/task-templates").then((module) => ({ default: module.TaskTemplates })),
);
const SopLibrary = lazy(() => import("../features/tasks/sops").then((module) => ({ default: module.SopLibrary })));
const SopDetail = lazy(() => import("../features/tasks/sops").then((module) => ({ default: module.SopDetail })));
const VendorList = lazy(() => import("../features/inventory/vendors").then((module) => ({ default: module.VendorList })));
const VendorDetail = lazy(() => import("../features/inventory/vendors").then((module) => ({ default: module.VendorDetail })));
const HelpPage = lazy(() => import("../features/home/help").then((module) => ({ default: module.HelpPage })));
// A help guide's page, Manage guides and the guide editor.
const GuidePage = lazy(() => import("../features/help/guides").then((module) => ({ default: module.GuidePage })));
const ManageGuidesPage = lazy(() => import("../features/help/guides").then((module) => ({ default: module.ManageGuidesPage })));
const GuideEditorPage = lazy(() => import("../features/help/guides").then((module) => ({ default: module.GuideEditorPage })));
const ChangelogPage = lazy(() => import("../features/home/whats-new").then((module) => ({ default: module.ChangelogPage })));
const MessagesPage = lazy(() => import("../features/home/messages").then((module) => ({ default: module.MessagesPage })));
const NotFoundPage = lazy(() => import("../features/home/help").then((module) => ({ default: module.NotFoundPage })));
// An Admin's own tab: a blank grid page they fill with cards, notes
// and tables in live edit, like an Overview page. Its layout is
// saved under custom.<heading>.<tab>. A tab that doesn't exist (or no longer
// does) shows Page not found.
function CustomTabPage() {
  useNavigationVersion();
  const { group = "", tab = "" } = useParams();
  const heading = arrangedGroups(true).find((each) => each.copyId === group);
  const page = heading?.tabs.find((each) => each.copyId === tab && each.custom);
  if (!heading || !page) return <NotFoundPage />;
  return (
    <>
      <PageHeader pageKey={customTabPageKey(group, tab)} title={<T id={`page-header.custom.${group}.${tab}.title`}>{page.name}</T>} />
      <PageGrid pageKey={customTabPageKey(group, tab)}>{null}</PageGrid>
    </>
  );
}
// Payroll's address from when it was a Staffing tab.
function PayrollRedirect() {
  const { can } = usePermissions();
  return <Navigate replace to={can("staff.pay.read") ? "/compensation/payroll" : "/compensation/hours"} />;
}
// OAuth restores the hash before this is called. Reuse the instance across
// StrictMode renders so only one browser-history listener is installed. The
// first entry gets its own key first, for Back's restored lists. Page changes
// crossfade the page area (page-transition.ts).
let router: ReturnType<typeof createHashRouter> | undefined;
export const getRouter = () =>
  (router ??= (keyHistoryEntry(), crossfadePageChanges(createHashRouter([
    // Printable documents render without the app shell.
    { path: "/print/sample", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><PrintSample /></Suspense>, errorElement: <RouteError /> },
    { path: "/print/recipes/client", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><ClientRecipePrint /></Suspense>, errorElement: <RouteError /> },
    // Saved BEOs, read with no signal: outside the app shell too.
    { path: "/offline", element: <Suspense fallback={<CardPlaceholder />}><OfflineBeoList /></Suspense>, errorElement: <RouteError /> },
    { path: "/offline/events/:id", element: <Suspense fallback={<CardPlaceholder />}><OfflineBeoPage /></Suspense>, errorElement: <RouteError /> },
    { path: "/print/events/:id/beo", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><BeoPrint /></Suspense>, errorElement: <RouteError /> },
    // A kitchen menu page's Print preview.
    { path: "/print/kitchen/events/:id", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><KitchenEventMenuPrint /></Suspense>, errorElement: <RouteError /> },
    { path: "/print/recipes/:id", element: <Suspense fallback={<LoadingIndicator label="Loading document…" />}><KitchenRecipePrint /></Suspense>, errorElement: <RouteError /> },
    {
      element: <><AppShell /><LoadedEventPages preload={preloadEventPages} /></>,
      // A screen that fails to load, e.g. a chunk removed by a deploy.
      errorElement: <RouteError />,
      children: [
        { path: "/", element: <Dashboard /> },
        // The signed-out sign-in page's address (home-page.ts), opened signed in.
        { path: "/sign-in", element: <Navigate replace to="/" /> },
        { path: "/leads", element: <LeadInbox /> },
        { path: "/leads/contracts", element: <ContractsPage /> },
        { path: "/leads/payment", element: <PaymentPage /> },
        { path: "/leads/dashboard", element: <LeadDashboardPage /> },
        { path: "/leads/:id", element: <LeadDetail /> },
        // The lead's proposal, opened in the proposal editor.
        { path: "/leads/:id/proposal", element: <LeadProposalRedirect /> },
        { path: "/clients/:id", element: <ClientDetail /> },
        { path: "/proposals", element: <ProposalLibrary /> },
        // Edit the proposal's current .docx and save it as a new version.
        { path: "/proposals/:id/edit", element: <ProposalEditorPage /> },
        // A lead's proposal beside what-if copies of it.
        { path: "/proposals/:id/options", element: <ProposalOptionsPage /> },
        { path: "/proposals/:id/options/:optionId/edit", element: <OptionEditorPage /> },
        // Every proposal opens its own page.
        { path: "/proposals/:id", element: <ProposalPage /> },
        // The headings' Overview tabs.
        { path: "/sales/overview", element: <SalesOverview /> },
        // The pipeline table, moved off Sales › Overview.
        { path: "/sales/pipeline", element: <SalesPipeline /> },
        { path: "/marketing/overview", element: <MarketingOverview /> },
        // Marketing's working areas.
        { path: "/marketing/socials", element: <MarketingSocials /> },
        { path: "/marketing/influencers", element: <MarketingInfluencers /> },
        // An influencer's page.
        { path: "/marketing/influencers/:id", element: <InfluencerPage /> },
        { path: "/marketing/partners", element: <MarketingPartners /> },
        { path: "/marketing/events", element: <MarketingEvents /> },
        { path: "/marketing/orders", element: <MarketingOrders /> },
        // Movies and Other Events are one Events tab.
        { path: "/marketing/movies", element: <Navigate replace to="/marketing/events" /> },
        { path: "/marketing/other-events", element: <Navigate replace to="/marketing/events" /> },
        { path: "/marketing/seo", element: <MarketingSeo /> },
        { path: "/marketing/website", element: <MarketingWebsite /> },
        { path: "/marketing/analytics", element: <MarketingAnalytics /> },
        { path: "/documents/overview", element: <DocumentsOverview /> },
        { path: "/sales/past-events", element: <PastEventsPage /> },
        { path: "/sales/invoices", element: <InvoicesPage /> },
        { path: "/sales/invoices/:id", element: <InvoicePage /> },
        { path: "/sales/network", element: <SalesNetworkPage /> },
        { path: "/sales/analytics", element: <SalesAnalyticsPage /> },
        { path: "/sales/pricing", element: <PricingPage /> },
        { path: "/sales/time-tracking", element: <SalesTimeTrackingPage /> },
        { path: "/inventory", element: <InventoryList /> },
        // Ordering is Inventory › Order.
        { path: "/inventory/order", element: <OrderTab /> },
        { path: "/inventory/orders/:id", element: <OrderListDetail /> },
        // Approvals is a tab of Inventory › Order.
        { path: "/inventory/order/approvals", element: <ApprovalQueue /> },
        // Ingredients live only under Kitchen.
        { path: "/kitchen/ingredients", element: <IngredientList /> },
        { path: "/inventory/bar", element: <BarList /> },
        { path: "/inventory/counts/:id", element: <CountMode /> },
        { path: "/inventory/:id", element: <InventoryDetail /> },
        { path: "/recipes", element: <RecipeList /> },
        { path: "/kitchen/overview", element: <KitchenOverviewPage /> },
        { path: "/kitchen/events/:id", element: <KitchenEventMenuPage /> },
        { path: "/kitchen/menus", element: <MenusPage /> },
        { path: "/kitchen/packages", element: <PackagesPage /> },
        { path: "/recipes/client", element: <ClientRecipeBook /> },
        { path: "/recipes/:id", element: <RecipeDetail /> },
        // Events › Overview: the calendar with its events table.
        { path: "/events/overview", element: <CalendarPage /> },
        { path: "/events/:id", element: <EventDetail /> },
        { path: "/events/:id/operations", element: <EventOperationsPage /> },
        { path: "/events/:id/beo/:beoId", element: <BeoPage /> },
        { path: "/events/:id/beo/:beoId/edit", element: <EventBeoEditorPage /> },
        { path: "/beos", element: <BeoListPage /> },
        { path: "/events/beos", element: <BeoLibrary /> },
        { path: "/production", element: <ProductionOverviewPage /> },
        { path: "/venues/:id", element: <VenueDetail /> },
        { path: "/vendors", element: <VendorList /> },
        { path: "/vendors/:id", element: <VendorDetail /> },
        { path: "/staff", element: <StaffDirectory /> },
        { path: "/staff/:id", element: <StaffDetail /> },
        // Everyone's own shifts and availability.
        { path: "/staffing/my-schedule", element: <MySchedulePage /> },
        // The crew planner's staffing sheet and the pinned Notes card;
        // everyone else is sent to My schedule.
        { path: "/staffing/schedule", element: <StaffingSchedulePage /> },
        // Notes tabs and a notes doc's page.
        { path: "/staffing/notes", element: <NotesListPage heading="staffing" /> },
        { path: "/marketing/notes", element: <NotesListPage heading="marketing" /> },
        { path: "/documents/notes", element: <NotesListPage heading="documents" /> },
        { path: "/notes/:id", element: <NoteDocPage /> },
        // Everyone's own hours and pay, and for the Staff Pay area everyone
        // else's. Payroll's old address opens what the person may see.
        { path: "/compensation/hours", element: <HoursPage /> },
        { path: "/compensation/earnings", element: <EarningsPage /> },
        { path: "/compensation/staff-hours", element: <StaffHoursPage /> },
        { path: "/compensation/payroll", element: <PayrollPage /> },
        { path: "/staffing/payroll", element: <PayrollRedirect /> },
        // The content library is Marketing › Content.
        { path: "/marketing", element: <ContentLibraryPage /> },
        { path: "/kitchen/photos", element: <KitchenPhotosPage /> },
        { path: "/inventory/photos", element: <InventoryPhotosPage /> },
        { path: "/documents", element: <DocumentsPage /> },
        { path: "/documents/templates", element: <TemplatesPage /> },
        { path: "/documents/beos", element: <BeoLibrary /> },
        { path: "/documents/:id", element: <DocumentPage /> },
        // A person's own profile is a tab of Settings.
        { path: "/profile", element: <Navigate replace to="/settings?tab=profile" /> },
        { path: "/tasks", element: <TaskDashboardPage /> },
        { path: "/tasks/all", element: <TaskList /> },
        { path: "/tasks/templates", element: <TaskTemplates /> },
        { path: "/tasks/:id", element: <TaskDetail /> },
        { path: "/sops", element: <SopLibrary /> },
        { path: "/sops/:id", element: <SopDetail /> },
        // Imports are on Company settings; their list is the Imports
        // tab's card.
        { path: "/settings/imports/files/proposals", element: <ProposalFileImport /> },
        { path: "/settings/imports/files/beos", element: <BeoFileImport /> },
        // One import's page, with its record.
        { path: "/settings/imports/log/:id", element: <ImportLogPage /> },
        { path: "/settings/imports/:module", element: <ImportPage /> },
        // Each person's own settings; an old ?view= address opens its new place.
        { path: "/settings", element: <SettingsPage /> },
        // The reports, a page to a tab; with none named, the first the person may open.
        { path: "/analytics", element: <AnalyticsPage /> },
        { path: "/analytics/:tab", element: <AnalyticsPage /> },
        // Company settings' tabs; with none named, the first the person may open.
        { path: "/company-settings", element: <CompanySettingsPage /> },
        { path: "/company-settings/:view", element: <CompanySettingsPage /> },
        // Developer's tabs, for a Software Engineer.
        { path: "/developer", element: <DeveloperPage /> },
        { path: "/developer/:view", element: <DeveloperPage /> },
        // These pages are Developer › Connections' sub-tabs now.
        { path: "/settings/collector", element: <Navigate replace to="/developer/connections?tab=collector" /> },
        { path: "/settings/usage", element: <Navigate replace to="/developer/connections?tab=usage" /> },
        { path: "/settings/operations", element: <Navigate replace to="/developer/connections?tab=status" /> },
        // The Admin's own tabs.
        { path: "/:group/p/:tab", element: <CustomTabPage /> },
        // Help & resources. No old address forwards any
        // more; an unknown one, old or new, shows Page not found.
        { path: "/help", element: <HelpPage /> },
        { path: "/help/guides", element: <ManageGuidesPage /> },
        { path: "/help/guides/:id", element: <GuidePage /> },
        { path: "/help/guides/:id/edit", element: <GuideEditorPage /> },
        // Every released version.
        { path: "/help/changelog", element: <ChangelogPage /> },
        // Messages: the list, and one conversation open.
        { path: "/messages", element: <MessagesPage /> },
        { path: "/messages/:id", element: <MessagesPage /> },
        { path: "*", element: <NotFoundPage /> },
      ],
    },
  ]))));
