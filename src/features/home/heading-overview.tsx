import { Link } from "react-router-dom";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import type { CodeColumns } from "../../app/live-edit/layout-state";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { EmptyState, ErrorText, LoadingSkeleton, PageHeader, RecordBubble, Section } from "../../components/shared";
import { documentsApi } from "../../services/documents";
import { documentPath, documentTypeLabels } from "../../../shared/documents";
import { formatBusinessDate } from "../../../shared/time";
import { PinnedNoteBlock } from "../notes/notes-pages";
import { CanvaDesignsCard, SocialButtons } from "./marketing-cards";
import { MarketingEventsTable } from "./marketing-events";
import { MarketingPartnersTable } from "./marketing-partners";
import { MarketingOrdersTable } from "./marketing-orders";
import { MarketingTabLinks } from "./marketing-tab-links";
import { ContentToReviewCard, OpenOrdersCard, TaggedNotPostedCard, UpcomingEventsCard } from "./marketing-overview";
import "./heading-overview.css";

// The Overview tab that opens the Marketing, Documents and Reports headings
// (FLOW-295; Sales › Overview lists leads since FLOW-328, sales-overview.tsx). Each starts as an empty page layout (FLOW-273): an Admin
// in live edit adds cards, tables and text boxes, which everyone then sees.
// Until something is added, the page shows a short empty state.

export function NothingYet() {
  const { can } = usePermissions();
  return (
    <section className="panel">
      <EmptyState
        title={<T id="heading-overview.empty.title">Nothing here yet</T>}
        description={can("layout.edit")
          ? <T id="heading-overview.empty.admin">Click Edit page to add cards, tables and text to this page.</T>
          : <T id="heading-overview.empty.description">Cards added to this page will show here.</T>}
      />
    </section>
  );
}

// FLOW-851: the social channel buttons on top, then what is coming up in four
// cards, two by two (one column on a phone, marketing-overview.css), then the
// Canva designs: every tab's, with a chip per tab (FLOW-853). The Overview's
// notes text stays stored; it shows on Marketing › Notes, which the header's
// Notes link opens.
const overviewColumns: CodeColumns = {
  above: ["social-buttons"],
  columns: [["upcoming-events", "tagged-unposted"], ["open-orders", "content-review"]],
  below: ["canva-designs"],
};

export function MarketingOverview() {
  const { can } = usePermissions();
  const marketing = can("marketing.read");
  return (
    <>
      <PageHeader pageKey="marketing.overview" title={<T id="heading-overview.marketing.title">Marketing overview</T>} eyebrow={<T id="heading-overview.marketing.eyebrow">Marketing</T>}>
        <LayoutItem id="marketing-tab.links" name="Notes link"><MarketingTabLinks tab="overview" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.overview" columns={overviewColumns}>
        {/* FLOW-780: the social channel buttons as a small row. */}
        <Block id="social-buttons" name="Social channels" h={2}><SocialButtons compact /></Block>
        {marketing && <Block id="upcoming-events" name="Upcoming marketing events" h={12}><UpcomingEventsCard /></Block>}
        {marketing && <Block id="open-orders" name="Open orders" h={12}><OpenOrdersCard /></Block>}
        {marketing && <Block id="tagged-unposted" name="Tagged, not posted yet" h={12}><TaggedNotPostedCard /></Block>}
        {can("auth.read") && <Block id="content-review" name="Content to review" h={12}><ContentToReviewCard /></Block>}
        {/* FLOW-781: Canva designs; FLOW-853: every tab's, with a chip per tab. */}
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard /></Block>
      </PageGrid>
    </>
  );
}

// FLOW-753: the ten documents changed last, newest first, each opening its own
// page (a proposal's file opens the proposal). A built-in card (builtinCards in
// shared/layout.ts): the Admin edits it in the card builder or removes it.
const RECENT_DOCUMENTS = 10;
function RecentDocuments() {
  const files = useResource(["documents"], documentsApi.list);
  const recent = [...(files.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_DOCUMENTS);
  return (
    <Section title={<T id="heading-overview.recent-documents.title">Recent documents</T>}
      action={<Link to="/documents"><T id="heading-overview.recent-documents.view-all">View all</T></Link>}>
      {files.error ? <ErrorText message={files.error} />
        : !files.data ? <LoadingSkeleton />
        : !recent.length ? <EmptyState title={<T id="heading-overview.recent-documents.empty">No documents yet</T>} description={null} />
        : <ul className="recent-documents" aria-label="Recent documents">
          {recent.map((row) => (
            <li key={row.id}>
              <RecordBubble kind="document" id={row.id} to={documentPath(row)}>{row.name}</RecordBubble>
              <span className={`badge document-type-${row.docType}`}>{documentTypeLabels[row.docType]}</span>
              <span className="recent-documents__when">{formatBusinessDate(row.updatedAt)}</span>
            </li>
          ))}
        </ul>}
    </Section>
  );
}

export function DocumentsOverview() {
  return (
    <>
      <PageHeader pageKey="documents.overview" title={<T id="heading-overview.documents.title">Documents overview</T>} eyebrow={<T id="heading-overview.documents.eyebrow">Documents</T>} />
      <PageGrid pageKey="documents.overview">
        {/* FLOW-753: default cards, recent documents beside the pinned note. */}
        <Block id="recent-documents" name="Recent documents" w={6} h={12}><RecentDocuments /></Block>
        {/* FLOW-355: the pinned notes doc. */}
        <Block id="pinned-note" name="Pinned note" w={6} h={12}><PinnedNoteBlock /></Block>
      </PageGrid>
    </>
  );
}

export function ReportsOverview() {
  return (
    <>
      <PageHeader pageKey="reports.overview" title={<T id="heading-overview.reports.title">Reports overview</T>} eyebrow={<T id="heading-overview.reports.eyebrow">Reports</T>} />
      <PageGrid pageKey="reports.overview"><NothingYet /></PageGrid>
    </>
  );
}

// Marketing's working areas (FLOW-341, FLOW-779): Socials, Influencers,
// Partners, Events, Orders, SEO, Website and Analytics (Content is the photo
// gallery, photos.tsx). Each is its own page layout, so a card the Admin adds
// shows on that tab only. The tabs need marketing.read. FLOW-853: a tab's
// notes and Canva designs live on Marketing › Notes and Overview; its header
// links to them (MarketingTabLinks).
const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;
// The table's card alone, in the grid so its fold arrow stays (FLOW-852).
const partnersColumns: CodeColumns = { columns: [["partners"]] };
const eventsColumns: CodeColumns = { columns: [["events"]] };
const ordersColumns: CodeColumns = { columns: [["orders"]] };

export function MarketingSocials() {
  return (
    <>
      <PageHeader pageKey="marketing.socials" title={<T id="marketing-area.socials.title">Socials</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="socials" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.socials">
        {/* FLOW-780: one button per channel. */}
        <Block id="social-buttons" name="Social channels" h={6}><SocialButtons /></Block>
      </PageGrid>
    </>
  );
}

// Influencers (FLOW-782) lives in influencers.tsx.

export function MarketingPartners() {
  return (
    <>
      <PageHeader pageKey="marketing.partners" title={<T id="marketing-area.partners.title">Partners</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="partners" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.partners" columns={partnersColumns}>
        {/* FLOW-791: the partner vendors (photographers, videographers, event partners). */}
        <Block id="partners" name="Partners" h={16}><MarketingPartnersTable /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingEvents() {
  return (
    <>
      <PageHeader pageKey="marketing.events" title={<T id="marketing-area.events.title">Events</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="events" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.events" columns={eventsColumns}>
        {/* FLOW-790: the events flagged for this tab, with poster, menu and schedule. */}
        <Block id="events" name="Events" h={16}><MarketingEventsTable /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingOrders() {
  return (
    <>
      <PageHeader pageKey="marketing.orders" title={<T id="marketing-area.orders.title">Orders</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="orders" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.orders" columns={ordersColumns}>
        {/* FLOW-792: UPS orders tracked by hand, with who picks each up. */}
        <Block id="orders" name="Orders" h={16}><MarketingOrdersTable /></Block>
      </PageGrid>
    </>
  );
}

// SEO and Website start empty: an Admin adds cards in live edit.
export function MarketingSeo() {
  return (
    <>
      <PageHeader pageKey="marketing.seo" title={<T id="marketing-area.seo.title">SEO</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="seo" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.seo"><NothingYet /></PageGrid>
    </>
  );
}

export function MarketingWebsite() {
  return (
    <>
      <PageHeader pageKey="marketing.website" title={<T id="marketing-area.website.title">Website</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="website" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.website"><NothingYet /></PageGrid>
    </>
  );
}

// Marketing analytics (FLOW-341 A1): one page, shown on Marketing › Analytics
// and as the Marketing analytics view of Sales › Analytics (FLOW-340 A1), so a
// card the Admin adds shows in both places. It starts empty and is listed in
// either place only once an Admin adds something (FLOW-851,
// marketing-analytics.ts); its notes text and Canva designs stay stored, on
// Marketing › Notes and Overview (FLOW-853).
export function MarketingAnalytics() {
  return (
    <>
      <PageHeader pageKey="marketing.analytics" title={<T id="marketing-area.analytics.title">Marketing analytics</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Notes and designs links"><MarketingTabLinks tab="analytics" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.analytics"><NothingYet /></PageGrid>
    </>
  );
}
