import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink, Printer } from "lucide-react";
import type { Client, FlowEvent } from "../../../shared/core-records";
import type { Lead } from "../../../shared/leads";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { LoadMore } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Button, ErrorText, Section, RecordBubble } from "../../components/shared";
import { PlaceholderRegion } from "../../components/shared/loading";
import { hidden } from "../../components/record-display";
import { PrintBusy } from "../../components/print/print-document";
import { usePdfActions, type PdfFile } from "../../components/print/pdf-actions";
import { clientsApi, venuesApi } from "../../services/core";
import { date, time } from "../events/event-format";
import "./document-page.css";

// What the Proposal and BEO pages share, so they look and behave the same: the
// facts their At a glance starts with, the Document card and the Change log.

// True once the element has scrolled into view (and stays true), so a heavy
// preview loads only when it is seen.
export function useInView<E extends Element>(): [React.RefObject<E | null>, boolean] {
  const ref = useRef<E>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const element = ref.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  return [ref, seen];
}

// The Document card: the document's pages, with "Page 1 of N", Edit, Open PDF,
// Print and the page's own buttons in its title bar. Edit sits here, not in the
// page header (record-header.tsx names the exception). `onSeen` says when the card
// is first in view, so the page loads the document only then.
export function DocumentCard({ edit, file, pages, actions, onSeen, children }: {
  // The page's Edit, a <LayoutItem>; left out for whoever can't edit.
  edit?: ReactNode;
  // Its PDF: the link once it is made, and the file itself, waited for. Null
  // while there is no document yet, which has nothing to open or print.
  file: { url: string | null; ready: () => Promise<PdfFile> } | null;
  pages: number;
  // Buttons after Print, each a <LayoutItem>.
  actions?: ReactNode;
  onSeen?: () => void;
  children: ReactNode;
}) {
  const [ref, seen] = useInView<HTMLDivElement>();
  useEffect(() => { if (seen) onSeen?.(); }, [seen, onSeen]);
  const pdf = usePdfActions(() => file ? file.ready() : Promise.reject(new Error("There is no document yet.")));
  const openPdf = <><ExternalLink size={14} aria-hidden /><T id="document-page.document.open-pdf">Open PDF</T></>;
  return (
    <Section title={<T id="document-page.document.title">Document</T>} action={<>
      {pages > 0 && <small className="document-card-pages" data-testid="document-pages"><T id="document-page.document.pages" values={{ pages }}>{"Page 1 of {pages}"}</T></small>}
      {edit}
      {file && <LayoutItem id="document-page.document.open-pdf" name="Open PDF">
        {file.url
          ? <Button variant="outline" asChild><a href={file.url} target="_blank" rel="noreferrer">{openPdf}</a></Button>
          : <Button variant="outline" aria-busy={pdf.opening || undefined} onClick={() => void pdf.open()}>{openPdf}</Button>}
      </LayoutItem>}
      {file && <LayoutItem id="document-page.document.print" name="Print">
        <Button variant="outline" aria-busy={pdf.printing || undefined} onClick={() => void pdf.print()}>
          {pdf.printing ? <PrintBusy /> : <Printer size={14} aria-hidden />}<T id="document-page.document.print">Print</T>
        </Button>
      </LayoutItem>}
      {actions}
    </>}>
      <div className="document-card-waiting" aria-live="polite">
        {pdf.opening && <p><T id="document-page.document.opening">The PDF opens in its new tab as soon as it's ready.</T></p>}
        {pdf.preparing && <p><T id="document-page.document.preparing-print">The document prints as soon as it's ready.</T></p>}
      </div>
      <ErrorText message={pdf.error} />
      <div ref={ref}>{children}</div>
    </Section>
  );
}

// An empty sheet the size of a page, in its place while the pages are on their way.
export function DocumentLoading() {
  return <PlaceholderRegion kind="card"><div className="document-sheet-placeholder" /></PlaceholderRegion>;
}

// Why the document can't be shown, and Try again.
export function DocumentFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="document-card-failed">
      <ErrorText message={message} />
      <Button variant="outline" onClick={onRetry}><T id="document-page.document.try-again">Try again</T></Button>
    </div>
  );
}

// The five facts both pages' At a glance starts with.
export type DocumentFact = "event" | "client" | "date" | "venue" | "guests";
export type DocumentFacts = Record<DocumentFact, { value: ReactNode; subline?: ReactNode }>;

type Contact = { phone: string | null; email: string | null };
// Phone, then email; "Hidden" once for whoever may not see them.
function contactLines(contact: Contact | null | undefined): ReactNode {
  if (!contact) return null;
  const lines = [contact.phone && formatPhone(contact.phone), contact.email].filter(Boolean);
  if (contact.phone === null || contact.email === null) lines.push(hidden(null));
  return lines.length ? lines.map((line) => <span key={line} className="document-fact-line">{line}</span>) : null;
}
const clientContact = (client: Client | undefined, pocContactId?: string | null): Contact | undefined =>
  client?.contacts.find((each) => each.id === pocContactId) ?? client?.contacts[0];
const times = (start: string, end: string | null | undefined) => `${time(start)}${end ? `–${time(end)}` : ""}`;

export const notSet = <span className="not-set"><T id="document-page.facts.not-set">Not set</T></span>;

// Event, Client, Date, Venue and Guests of a document's event, or, with no event
// yet, of its lead. An empty one reads "Not set", and a dash while they load.
export function useDocumentFacts({ event, lead, clientId, loading = false }: {
  event: FlowEvent | undefined;
  lead?: Lead;
  loading?: boolean;
  // The document's own client, where neither names one.
  clientId?: string | null;
}): DocumentFacts {
  const { can } = usePermissions();
  const id = event ? event.client?.id : lead?.clientId ?? clientId;
  const client = useResource(["clients", id ?? ""], () => clientsApi.get(id!), { enabled: Boolean(id) && can("clients.read"), skipOutdated: true }).data;
  const leadVenueId = event ? null : lead?.venueId;
  const leadVenue = useResource(["venues", leadVenueId ?? ""], () => venuesApi.get(leadVenueId!), { enabled: Boolean(leadVenueId) && can("venues.read"), skipOutdated: true }).data;
  const unset = loading ? "—" : notSet;

  // Whoever inquired, on a record with no client yet.
  const asked = event ? event.lead && { ...event.lead, name: event.lead.contactName } : lead;
  const clientName = event?.client?.name ?? client?.name;
  const venue = event ? event.venue : leadVenue;
  const address = (event ? event.address : lead?.location) || null;
  const guests = event ? event.guestCount : lead?.guestCount;
  return {
    event: { value: event ? <RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble> : loading ? "—" : <span className="not-set"><T id="document-page.facts.no-event">None yet</T></span> },
    client: id && clientName
      ? { value: <RecordBubble kind="client" id={id}>{clientName}</RecordBubble>, subline: contactLines(clientContact(client, event ? event.pocContactId : lead?.pocContactId)) }
      : asked?.name ? { value: asked.name, subline: contactLines(asked) } : { value: unset },
    date: event
      ? event.dateTbd ? { value: notSet } : { value: date(event.date), subline: times(event.startTime, event.endTime) }
      : lead?.eventDate ? { value: date(lead.eventDate), subline: lead.eventTime ? times(lead.eventTime, lead.eventEndTime) : null } : { value: unset },
    // The venue with its address under it, or whichever of the two there is.
    venue: venue ? { value: <RecordBubble kind="venue" id={venue.id}>{venue.name}</RecordBubble>, subline: address } : { value: address ?? unset },
    guests: { value: guests ?? unset },
  };
}

export type ChangeLogEntry = { id: string; at: string; who: string | null; text: ReactNode };

const ENTRIES_SHOWN = 5;

// A record's changes, newest first, with when and who: the latest few open, and
// Show more for the rest.
export function ChangeLog({ entries }: { entries: ChangeLogEntry[] }) {
  const [all, setAll] = useState(false);
  const sorted = [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <>
      {sorted.length ? (
        <ul className="document-change-log" aria-label="Change log">
          {sorted.slice(0, all ? undefined : ENTRIES_SHOWN).map((entry) => (
            <li key={entry.id}>
              <span>{entry.text}</span>
              <small>{formatBusinessDateTime(entry.at)} · {entry.who || <T id="document-page.change-log.someone">Someone</T>}</small>
            </li>
          ))}
        </ul>
      ) : <p className="muted"><T id="document-page.change-log.empty">No changes yet.</T></p>}
      <LoadMore list={{ hasMore: !all && sorted.length > ENTRIES_SHOWN, loadingMore: false, loadMore: () => setAll(true) }}
        label={<T id="document-page.change-log.show-more">Show more</T>} />
    </>
  );
}

export function ChangeLogCard({ entries }: { entries: ChangeLogEntry[] }) {
  return (
    <Section title={<T id="document-page.change-log.title">Change log</T>}>
      <ChangeLog entries={entries} />
    </Section>
  );
}
