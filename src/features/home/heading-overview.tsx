import { useState } from "react";
import { Link } from "react-router-dom";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { T } from "../../app/copy";
import { Button, EmptyState, ErrorText, LoadingSkeleton, PageHeader, RecordBubble, Section } from "../../components/shared";
import type { AreaNote, AreaNoteKey } from "../../../shared/area-notes";
import { areaNotesApi } from "../../services/area-notes";
import { documentsApi } from "../../services/documents";
import { documentPath, documentTypeLabels } from "../../../shared/documents";
import { formatBusinessDate } from "../../../shared/time";
import { dateTimeLabel } from "../inventory/inventory-labels";
import { PinnedNoteBlock } from "../notes/notes-pages";
import { CanvaDesignsCard, SocialButtons } from "./marketing-cards";
import { MarketingEventsTable } from "./marketing-events";
import { MarketingPartnersTable } from "./marketing-partners";
import { MarketingOrdersTable } from "./marketing-orders";
import "./heading-overview.css";

// The Overview tab that opens the Marketing, Documents and Reports headings
// (Sales › Overview lists leads, sales-overview.tsx). Each starts as an empty page layout: an Admin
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

// A Notes card everyone who sees the tab may type in: one shared
// text per tab, saved with Save notes. The last save wins; the card says who
// saved it and when.
// "Notes saved." lives in the card: the reload after a save remounts the form
// with the new text, which would otherwise drop it at once.
function NotesForm({ note, onSaved, saved, setSaved }: { note: AreaNote; onSaved: (note: AreaNote) => void; saved: boolean; setSaved: (saved: boolean) => void }) {
  const [value, setValue] = useState(note.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form className="area-notes" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setError("");
      setSaved(false);
      try {
        onSaved(await areaNotesApi.save(note.key, value));
        setSaved(true);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    }}>
      <textarea aria-label="Notes" rows={8} maxLength={20000} value={value}
        onChange={(event) => { setValue(event.target.value); setSaved(false); }} />
      <ErrorText message={error} />
      <div className="area-notes__footer">
        <Button type="submit" disabled={busy || value === note.body}><T id="heading-overview.notes.save">Save notes</T></Button>
        {saved && <span role="status"><T id="heading-overview.notes.saved">Notes saved.</T></span>}
        {note.updatedAt && (
          <span className="area-notes__meta">
            <T id="heading-overview.notes.last-saved" values={{ name: note.updatedByName ?? "", when: dateTimeLabel(note.updatedAt) }}>
              {"Last saved by {name}, {when}"}
            </T>
          </span>
        )}
      </div>
    </form>
  );
}

export function AreaNotesCard({ noteKey }: { noteKey: AreaNoteKey }) {
  const note = useResource(["area-notes", noteKey], () => areaNotesApi.get(noteKey));
  const [saved, setSaved] = useState(false);
  return (
    <Section title={<T id="heading-overview.notes.title">Notes</T>}>
      {note.error ? <ErrorText message={note.error} />
        : !note.data ? <LoadingSkeleton />
        : <NotesForm key={note.data.updatedAt ?? "new"} note={note.data} onSaved={() => note.reload()} saved={saved} setSaved={setSaved} />}
    </Section>
  );
}

export function MarketingOverview() {
  return (
    <>
      <PageHeader pageKey="marketing.overview" title={<T id="heading-overview.marketing.title">Marketing overview</T>} eyebrow={<T id="heading-overview.marketing.eyebrow">Marketing</T>} />
      <PageGrid pageKey="marketing.overview">
        {/* the social channel buttons as a small row. */}
        <Block id="social-buttons" name="Social channels" h={2}><SocialButtons compact /></Block>
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.overview" /></Block>
        {/* the pinned notes doc. */}
        <Block id="pinned-note" name="Pinned note" h={12}><PinnedNoteBlock /></Block>
        {/* the tab's Canva designs. */}
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="overview" /></Block>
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
        {/* default cards, recent documents beside the pinned note. */}
        <Block id="recent-documents" name="Recent documents" w={6} h={12}><RecentDocuments /></Block>
        {/* the pinned notes doc. */}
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

// Marketing's working areas: Socials, Influencers,
// Partners, Events, Orders, SEO, Website and Analytics (Content is the photo
// gallery, photos.tsx). Each is its own page layout, so a card the Admin adds
// shows on that tab only, and each starts with the shared Notes card,
// its own text per tab. The tabs need marketing.read.
const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;

export function MarketingSocials() {
  return (
    <>
      <PageHeader pageKey="marketing.socials" title={<T id="marketing-area.socials.title">Socials</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.socials">
        {/* one button per channel; the Notes card stays under them. */}
        <Block id="social-buttons" name="Social channels" h={6}><SocialButtons /></Block>
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.socials" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="socials" /></Block>
      </PageGrid>
    </>
  );
}

// Influencers lives in influencers.tsx.

export function MarketingPartners() {
  return (
    <>
      <PageHeader pageKey="marketing.partners" title={<T id="marketing-area.partners.title">Partners</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.partners" columns={{ above: ["partners"], columns: [["notes"], ["canva-designs"]], weights: [2, 1] }}>
        {/* the partner vendors (photographers, videographers, event partners). */}
        <Block id="partners" name="Partners" h={16}><MarketingPartnersTable /></Block>
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.partners" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="partners" /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingEvents() {
  return (
    <>
      <PageHeader pageKey="marketing.events" title={<T id="marketing-area.events.title">Events</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.events" columns={{ above: ["events"], columns: [["notes"], ["canva-designs"]], weights: [2, 1] }}>
        {/* the events flagged for this tab, with poster, menu and schedule. */}
        <Block id="events" name="Events" h={16}><MarketingEventsTable /></Block>
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.events" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="events" /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingOrders() {
  return (
    <>
      <PageHeader pageKey="marketing.orders" title={<T id="marketing-area.orders.title">Orders</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.orders" columns={{ above: ["orders"], columns: [["notes"], ["canva-designs"]], weights: [2, 1] }}>
        {/* UPS orders tracked by hand, with who picks each up. */}
        <Block id="orders" name="Orders" h={16}><MarketingOrdersTable /></Block>
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.orders" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="orders" /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingSeo() {
  return (
    <>
      <PageHeader pageKey="marketing.seo" title={<T id="marketing-area.seo.title">SEO</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.seo">
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.seo" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="seo" /></Block>
      </PageGrid>
    </>
  );
}

export function MarketingWebsite() {
  return (
    <>
      <PageHeader pageKey="marketing.website" title={<T id="marketing-area.website.title">Website</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.website">
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.website" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="website" /></Block>
      </PageGrid>
    </>
  );
}

// Marketing analytics: one page, shown on Marketing › Analytics
// and as the Marketing analytics view of Sales › Analytics, so a
// card the Admin adds shows in both places. It starts with its Notes card.
export function MarketingAnalytics() {
  return (
    <>
      <PageHeader pageKey="marketing.analytics" title={<T id="marketing-area.analytics.title">Marketing analytics</T>} eyebrow={marketingEyebrow} />
      <PageGrid pageKey="marketing.analytics">
        {/* the shared Notes card, on Sales › Analytics' view too. */}
        <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.analytics" /></Block>
        <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="analytics" /></Block>
      </PageGrid>
    </>
  );
}
