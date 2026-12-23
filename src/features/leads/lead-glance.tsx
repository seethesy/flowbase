import type { ReactNode } from "react";
import { isOpenLeadStatus, type Lead } from "../../../shared/leads";
import { fieldAvailable } from "../../../shared/field-availability";
import { AtAGlance } from "../../app/live-edit/glance";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { RecordBubble } from "../../components/shared";
import { notSet, useRecordFacts } from "../common/record-facts";
import { SalespeopleChips } from "../events/salespeople-chips";
import { LeadSourceBubble } from "./lead-source-bubble";

// The lead page's At a glance: Client, Date, Venue, Source, Active Proposal and
// Salesperson. A salesperson is added or removed right here, saved at once.
export function LeadGlance({ lead, createProposal, onAssign, assigning }: {
  lead: Lead;
  // The Create Proposal button, for a lead with no Active proposal; null for
  // someone who can't make one.
  createProposal: ReactNode;
  onAssign: (ids: string[]) => void;
  assigning: boolean;
}) {
  const { can } = usePermissions();
  // Contact details the Admin turned off for leads aren't shown here either.
  const shown = { ...lead, email: fieldAvailable("leads", "email") ? lead.email : "", phone: fieldAvailable("leads", "phone") ? lead.phone : "" };
  const facts = useRecordFacts({ event: undefined, lead: shown });
  const assigns = can("leads.assign") && isOpenLeadStatus(lead.status) && !lead.archivedAt;
  return (
    <AtAGlance source="leads" row={lead as unknown as Record<string, unknown>}
      labels={{
        name: <T id="lead-detail.glance.client">Client</T>,
        eventDate: <T id="lead-detail.glance.date">Date</T>,
        location: <T id="lead-detail.glance.venue">Venue</T>,
        source: <T id="lead-detail.glance.source">Source</T>,
        activeProposal: <T id="lead-detail.glance.active-proposal">Active Proposal</T>,
        salespeople: <T id="lead-detail.glance.salesperson">Salesperson</T>,
      }}
      values={{
        name: facts.client.value,
        eventDate: facts.date.value,
        location: facts.venue.value,
        source: lead.source || lead.channel ? <LeadSourceBubble source={lead.source} url={lead.sourceLeadUrl} channel={lead.channel} /> : notSet,
        activeProposal: lead.activeProposal
          ? <RecordBubble kind="proposal" id={lead.activeProposal.id}>{lead.activeProposal.title}</RecordBubble>
          : createProposal ?? notSet,
        salespeople: <SalespeopleChips people={lead.salespeople} disabled={assigning} empty={notSet} onChange={assigns ? onAssign : undefined} />,
      }}
      sublines={{ name: facts.client.subline, eventDate: facts.date.subline, location: facts.venue.subline }} />
  );
}
