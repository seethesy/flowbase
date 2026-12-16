import { Link } from "react-router-dom";
import type { EventLead } from "../../../shared/core-records";
import { formatPhone } from "../../../shared/phone";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { Button, InfoItem, Section } from "../../components/shared";
import { hidden } from "../../components/record-display";
import { StatusPill } from "../../components/ui/status-pill";
import { businessDate } from "../leads/lead-shared";

// The event page's Lead card: the lead the event was made from, read-only.
// Its name, status, who inquired, where the inquiry came from and when, with
// Open lead for whoever may see leads. The lead's own details are on the
// lead's page.
export function EventLeadCard({ lead }: { lead: EventLead }) {
  const { can } = usePermissions();
  // Contact details the viewer may not see come back empty (null).
  const email = lead.email as string | null;
  const phone = lead.phone as string | null;
  return (
    <Section title={<T id="events.lead-card.title">Lead</T>} action={can("leads.read") && (
      <Button variant="outline" asChild>
        <Link to={`/leads/${lead.id}`}><T id="events.lead-card.open">Open lead</T></Link>
      </Button>
    )}>
      <div className="info-grid">
        <InfoItem label={<T id="events.lead-card.name">Name</T>}>{lead.name}</InfoItem>
        <InfoItem label={<T id="events.lead-card.status">Status</T>}><StatusPill status={lead.status} /></InfoItem>
        <InfoItem wide label={<T id="events.lead-card.contact">Contact</T>}>
          {[lead.contactName, email === null ? hidden(email) : email, phone === null ? hidden(phone) : formatPhone(phone)].filter(Boolean).join(" · ") || "—"}
        </InfoItem>
        <InfoItem label={<T id="events.lead-card.source">Source</T>}>{lead.source || "—"}</InfoItem>
        <InfoItem label={<T id="events.lead-card.received">Received</T>}>{businessDate(lead.receivedAt)}</InfoItem>
      </div>
    </Section>
  );
}
