import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { formatPhone } from "../../../shared/phone";
import { formatBusinessDateTime } from "../../../shared/time";
import { Plural, T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText, InfoItem, LoadingSkeleton, Section, RecordBubble } from "../../components/shared";
import { hidden, initials } from "../../components/record-display";
import { clientsApi, eventsApi } from "../../services/core";
import { when } from "../events/event-list";
import "./document-page.css";

// The document pages in Option A (Proposal and BEO): the
// Document preview, and the rail's Event, Client and Change log cards, shared
// by both pages so they look and behave the same.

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

// The Document card: the preview with Open PDF and "Page 1 of N" in its title
// bar. The body is drawn once the card is in view; a placeholder holds its
// place until then.
export function DocumentCard({ openUrl, pages, actions, onSeen, children }: {
  openUrl: string | null;
  pages: number;
  // More buttons after Open PDF (the BEO page's Print).
  actions?: ReactNode;
  onSeen?: () => void;
  children: (seen: boolean) => ReactNode;
}) {
  const [ref, seen] = useInView<HTMLDivElement>();
  useEffect(() => { if (seen) onSeen?.(); }, [seen, onSeen]);
  return (
    <Section title={<T id="document-page.document.title">Document</T>} action={
      <span className="document-card-actions">
        {pages > 0 && <small data-testid="document-pages"><T id="document-page.document.pages" values={{ pages }}>{"Page 1 of {pages}"}</T></small>}
        {openUrl ? (
          <Button variant="outline" asChild>
            <a href={openUrl} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /><T id="document-page.document.open-pdf">Open PDF</T></a>
          </Button>
        ) : (
          <Button variant="outline" disabled><ExternalLink size={14} aria-hidden /><T id="document-page.document.open-pdf">Open PDF</T></Button>
        )}
        {actions}
      </span>
    }>
      <div ref={ref} className="document-card-body" data-seen={seen || undefined}>
        {seen ? children(true) : <div className="document-card-placeholder" aria-hidden />}
      </div>
    </Section>
  );
}

// The rail's Event card: Event, Date, Guests and Venue. Beside a
// glance that shows the event, its date and guests (the BEO page), only Venue.
export function DocumentEventCard({ event, besideGlance = false }: { event: FlowEvent | undefined; besideGlance?: boolean }) {
  return (
    <Section title={<T id="document-page.event.title">Event</T>}>
      {!event ? <LoadingSkeleton /> : (
        <div className="info-grid document-rail-facts">
          {!besideGlance && <>
            <InfoItem label={<T id="document-page.event.event">Event</T>}><RecordBubble kind="event" id={event.id}>{event.title}</RecordBubble></InfoItem>
            <InfoItem label={<T id="document-page.event.date">Date</T>}>{when(event)}</InfoItem>
            <InfoItem label={<T id="document-page.event.guests">Guests</T>}>{event.guestCount ?? "—"}</InfoItem>
          </>}
          <InfoItem label={<T id="document-page.event.venue">Venue</T>}>{event.venue ? <RecordBubble kind="venue" id={event.venue.id}>{event.venue.name}</RecordBubble> : "—"}</InfoItem>
        </div>
      )}
    </Section>
  );
}

// The client's kind, and how many events they have. Every event
// (this one included), not only past ones, which read "0" for a client whose
// events are all ahead.
export function useClientSummary(clientId: string | null | undefined) {
  const { can } = usePermissions();
  const client = useResource(["clients", clientId ?? ""], () => clientsApi.get(clientId!), { enabled: Boolean(clientId) && can("clients.read") });
  const events = useResource(["client-events", clientId ?? ""], () => eventsApi.list({ clientId: clientId! }),
    { enabled: Boolean(clientId) && can("events.read") });
  return { client, events: events.data ? { count: events.data.rows.length, more: Boolean(events.data.next) } : null };
}

// "1 event", "12 events", or "50+ events" past the first page.
function ClientEventCount({ events }: { events: { count: number; more: boolean } }) {
  return events.more
    ? <T id="document-page.client.events-more" values={{ count: events.count }}>{"{count}+ events"}</T>
    : <Plural id="document-page.client.events" count={events.count} one="{count} event" other="{count} events" />;
}

export function clientKindText(kind: "person" | "organization") {
  return kind === "organization" ? <T id="document-page.client.organization">Organization</T> : <T id="document-page.client.person">Person</T>;
}

// The rail's Client card: avatar, name, kind and events, email and phone
// (the event's point of contact, else the client's first contact).
// Beside a glance that shows the client and its kind (the BEO page), the
// contact only.
export function DocumentClientCard({ event, besideGlance = false }: { event: FlowEvent | undefined; besideGlance?: boolean }) {
  const { client, events } = useClientSummary(event?.client?.id);
  const body = () => {
    if (!event) return <LoadingSkeleton />;
    if (!event.client) return <p className="muted"><T id="document-page.client.none">No client</T></p>;
    if (client.error) return <ErrorText message={client.error} />;
    const data = client.data;
    const contact = data?.contacts.find((each) => each.id === event.pocContactId) ?? data?.contacts[0];
    if (besideGlance) return (
      <div className="document-client">
        {data && !contact && <p className="muted"><T id="document-page.client.no-contact">No contact yet</T></p>}
        {contact && <strong>{contact.name}</strong>}
        {contact && <small className="document-client-contact">{hidden(contact.email)}</small>}
        {contact && <small className="document-client-contact">{contact.phone === null ? hidden(contact.phone) : formatPhone(contact.phone) || "—"}</small>}
        {events && <small><ClientEventCount events={events} /></small>}
      </div>
    );
    return (
      <div className="contact-profile document-client">
        <span className="avatar">{initials(event.client.name)}</span>
        <div>
          <strong><RecordBubble kind="client" id={event.client.id}>{event.client.name}</RecordBubble></strong>
          {data && (
            <small>
              {clientKindText(data.kind)}
              {events && <> · <ClientEventCount events={events} /></>}
            </small>
          )}
          {contact && <small className="document-client-contact">{hidden(contact.email)}</small>}
          {contact && <small className="document-client-contact">{contact.phone === null ? hidden(contact.phone) : formatPhone(contact.phone) || "—"}</small>}
        </div>
      </div>
    );
  };
  return <Section title={<T id="document-page.client.title">Client</T>}>{body()}</Section>;
}

export type ChangeLogEntry = { id: string; at: string; who: string | null; text: ReactNode; tag?: ReactNode };

// The rail's Change log: newest first, who and when, and a tag such as
// "after approval".
export function ChangeLogCard({ entries }: { entries: ChangeLogEntry[] }) {
  const sorted = [...entries].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return (
    <Section title={<T id="document-page.change-log.title">Change log</T>}>
      {sorted.length ? (
        <ul className="document-change-log" aria-label="Change log">
          {sorted.map((entry) => (
            <li key={entry.id}>
              <span>{entry.text}{entry.tag && <> <span className="badge neutral document-change-tag">{entry.tag}</span></>}</span>
              <small>{entry.who || <T id="document-page.change-log.someone">Someone</T>} · {formatBusinessDateTime(entry.at)}</small>
            </li>
          ))}
        </ul>
      ) : <p className="muted"><T id="document-page.change-log.empty">No changes yet.</T></p>}
    </Section>
  );
}
