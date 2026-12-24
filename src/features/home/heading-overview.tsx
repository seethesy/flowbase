import { FileText, LayoutGrid } from "lucide-react";
import { Link } from "react-router-dom";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import type { CodeColumns } from "../../app/live-edit/layout-state";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { EmptyState, ErrorText, LoadingSkeleton, PageHeader, RecordBubble, Section } from "../../components/shared";
import { documentsApi } from "../../services/documents";
import { marketingApi } from "../../services/marketing";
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
// (Sales › Overview lists leads, sales-overview.tsx). Each starts as an empty page layout: an Admin
// in live edit adds cards, tables and text boxes, which everyone then sees.
// Until something is added, the page shows a short empty state.

export function NothingYet() {
  return (
    <section className="panel">
      <EmptyState icon={LayoutGrid}
        title={<T id="heading-overview.empty.title">Nothing here yet.</T>}
      />
    </section>
  );
}

// The social channel buttons on top, then what is coming up in four
// cards, two by two (one column on a phone, marketing-overview.css), then the
// Canva designs: every tab's, with a chip per tab. The Overview's
// notes text stays stored; it shows on Marketing › Notes. The cards keep
// their fold arrows; the page has no Collapse / Expand. The social row shows
// only while a channel has a link, so an empty row never sits under the title.
const overviewColumns: CodeColumns = {
  above: ["social-buttons"],
  columns: [["upcoming-events", "tagged-unposted"], ["open-orders", "content-review"]],
  below: ["canva-designs"],
};

export function MarketingOverview() {
  const { can } = usePermissions();
  const marketing = can("marketing.read");
  const socials = useResource(["marketing", "socials"], marketingApi.socials);
  const hasSocials = Boolean(socials.data && (Object.values(socials.data.links).some(Boolean) || socials.data.custom.length));
  return (
    <>
      <PageHeader pageKey="marketing.overview" foldAll={false} title={<T id="heading-overview.marketing.title">Marketing Overview</T>} eyebrow={<T id="heading-overview.marketing.eyebrow">Marketing</T>} />
      <PageGrid pageKey="marketing.overview" columns={overviewColumns}>
        {/* the social channel buttons as a small row. */}
        {hasSocials && <Block id="social-buttons" name="Social Channels" h={2} fold={false}><SocialButtons compact /></Block>}
        {marketing && <Block id="upcoming-events" name="Upcoming Marketing Events" h={12}><UpcomingEventsCard /></Block>}
        {marketing && <Block id="open-orders" name="Open Orders" h={12}><OpenOrdersCard /></Block>}
        {marketing && <Block id="tagged-unposted" name="Tagged, Not Posted Yet" h={12}><TaggedNotPostedCard /></Block>}
        {can("auth.read") && <Block id="content-review" name="Content to Review" h={12}><ContentToReviewCard /></Block>}
        {/* Canva designs: every tab's, with a chip per tab. */}
        <Block id="canva-designs" name="Canva Designs" h={8}><CanvaDesignsCard /></Block>
      </PageGrid>
    </>
  );
}

// The ten documents changed last, newest first, each opening its own
// page (a proposal's file opens the proposal). A built-in card (builtinCards in
// shared/layout.ts): the Admin edits it in the card builder or removes it.
const RECENT_DOCUMENTS = 10;
function RecentDocuments() {
  const files = useResource(["documents"], documentsApi.list);
  const recent = [...(files.data ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, RECENT_DOCUMENTS);
  return (
    <Section title={<T id="heading-overview.recent-documents.title">Recent Documents</T>}
      action={<Link to="/documents"><T id="heading-overview.recent-documents.view-all">View All</T></Link>}>
      {files.error ? <ErrorText message={files.error} />
        : !files.data ? <LoadingSkeleton />
        : !recent.length ? <EmptyState icon={FileText} title={<T id="heading-overview.recent-documents.empty">No documents yet</T>} />
        : <ul className="recent-documents" aria-label="Recent Documents">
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
      <PageHeader pageKey="documents.overview" title={<T id="heading-overview.documents.title">Documents Overview</T>} eyebrow={<T id="heading-overview.documents.eyebrow">Documents</T>} />
      <PageGrid pageKey="documents.overview">
        {/* default cards, recent documents beside the pinned note. */}
        <Block id="recent-documents" name="Recent Documents" w={6} h={12}><RecentDocuments /></Block>
        {/* the pinned notes doc. */}
        <Block id="pinned-note" name="Pinned Note" w={6} h={12}><PinnedNoteBlock /></Block>
      </PageGrid>
    </>
  );
}

export function ReportsOverview() {
  return (
    <>
      <PageHeader pageKey="reports.overview" title={<T id="heading-overview.reports.title">Reports Overview</T>} eyebrow={<T id="heading-overview.reports.eyebrow">Reports</T>} />
      <PageGrid pageKey="reports.overview"><NothingYet /></PageGrid>
    </>
  );
}

// Marketing's working areas: Socials, Influencers,
// Partners, Events, Orders, SEO, Website and Analytics (Content is the photo
// gallery, photos.tsx). Each is its own page layout, so a card the Admin adds
// shows on that tab only. The tabs need marketing.read. A tab's
// notes live on Marketing › Notes and its Canva designs on Overview; its header
// links to the designs (MarketingTabLinks). No Marketing page has Collapse /
// Expand, and a page's one table never folds away.
const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;
// The table's card alone, on the grid.
const partnersColumns: CodeColumns = { columns: [["partners"]] };
const eventsColumns: CodeColumns = { columns: [["events"]] };
const ordersColumns: CodeColumns = { columns: [["orders"]] };

export function MarketingSocials() {
  return (
    <>
      <PageHeader pageKey="marketing.socials" foldAll={false} title={<T id="marketing-area.socials.title">Socials</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="socials" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.socials">
        {/* One button per channel. */}
        <Block id="social-buttons" name="Social Channels" h={6}><SocialButtons /></Block>
      </PageGrid>
    </>
  );
}

// Influencers lives in influencers.tsx.

export function MarketingPartners() {
  return (
    <>
      <PageHeader pageKey="marketing.partners" foldAll={false} title={<T id="marketing-area.partners.title">Partners</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="partners" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.partners" columns={partnersColumns}>
        {/* the partner vendors (photographers, videographers, event partners). */}
        <Block id="partners" name="Partners" h={16} fold={false}><MarketingPartnersTable /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingEvents() {
  return (
    <>
      <PageHeader pageKey="marketing.events" foldAll={false} title={<T id="marketing-area.events.title">Events</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="events" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.events" columns={eventsColumns}>
        {/* the events flagged for this tab, with poster, menu and schedule. */}
        <Block id="events" name="Events" h={16} fold={false}><MarketingEventsTable /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingOrders() {
  return (
    <>
      <PageHeader pageKey="marketing.orders" foldAll={false} title={<T id="marketing-area.orders.title">Orders</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="orders" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.orders" columns={ordersColumns}>
        {/* UPS orders tracked by hand, with who picks each up. */}
        <Block id="orders" name="Orders" h={16} fold={false}><MarketingOrdersTable /></Block>
      </PageGrid>
    </>
  );
}

// SEO and Website start empty: an Admin adds cards in live edit.
export function MarketingSeo() {
  return (
    <>
      <PageHeader pageKey="marketing.seo" foldAll={false} title={<T id="marketing-area.seo.title">SEO</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="seo" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.seo"><NothingYet /></PageGrid>
    </>
  );
}

export function MarketingWebsite() {
  return (
    <>
      <PageHeader pageKey="marketing.website" foldAll={false} title={<T id="marketing-area.website.title">Website</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="website" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.website"><NothingYet /></PageGrid>
    </>
  );
}

// Marketing analytics: one page, shown on Marketing › Analytics
// and as the Marketing analytics view of Sales › Analytics, so a
// card the Admin adds shows in both places. It starts empty and is listed in
// either place only once an Admin adds something
// (marketing-analytics.ts); its notes text and Canva designs stay stored, on
// Marketing › Notes and Overview.
export function MarketingAnalytics() {
  return (
    <>
      <PageHeader pageKey="marketing.analytics" foldAll={false} title={<T id="marketing-area.analytics.title">Marketing Analytics</T>} eyebrow={marketingEyebrow}>
        <LayoutItem id="marketing-tab.links" name="Designs Link"><MarketingTabLinks tab="analytics" /></LayoutItem>
      </PageHeader>
      <PageGrid pageKey="marketing.analytics"><NothingYet /></PageGrid>
    </>
  );
}
