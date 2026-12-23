import type { ReactNode } from "react";
import { defaultLeadSources, isOpenLeadStatus, type Lead } from "../../../shared/leads";
import { fieldAvailable } from "../../../shared/field-availability";
import { AtAGlance, type GlanceEditing } from "../../app/live-edit/glance";
import { T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { RecordBubble } from "../../components/shared";
import { Dropdown } from "../../components/ui/Dropdown";
import type { PageEdit } from "../../components/shared/page-edit";
import { useListLabels } from "../common/list-fields";
import { ClientBoxes, DateBoxes, EditBox, VenueBoxes } from "../common/record-boxes";
import { notSet, useRecordFacts } from "../common/record-facts";
import { SalespeopleChips } from "../events/salespeople-chips";
import type { LeadDraft } from "./lead-edit";
import { LeadSourceBubble } from "./lead-source-bubble";

// The lead page's At a glance: Client, Date, Venue, Source, Active Proposal and
// Salesperson. A salesperson is added or removed right here, saved at once. In
// Edit the first four turn into boxes on the page's draft.
export function LeadGlance({ lead, edit, eventLocked, createProposal, onAssign, assigning }: {
  lead: Lead;
  edit: PageEdit<LeadDraft>;
  // The lead has an event with the same client, date and venue, which this
  // person can't change.
  eventLocked: boolean;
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
  const listed = useListLabels("lead_source");
  const { draft, setDraft } = edit;
  const change = (values: Partial<LeadDraft>) => setDraft((current) => (current ? { ...current, ...values } : current));
  const sources = [...new Set([...(listed.length ? listed : defaultLeadSources), lead.source, ...(draft ? [draft.source] : [])])];
  const avail = (key: string) => fieldAvailable("leads", key);
  const editing: GlanceEditing | null = draft && {
    boxes: {
      ...(!eventLocked && {
        name: <ClientBoxes typed draft={draft} onChange={change} value={facts.client.value} shows={avail}
          // Contact details the viewer may not see come back empty (null): not editable.
          contactHidden={(lead.email as string | null) === null || (lead.phone as string | null) === null} />,
        ...(avail("eventDate") && { eventDate: <DateBoxes draft={{ date: draft.eventDate, startTime: draft.eventTime, endTime: draft.eventEndTime }}
          onChange={({ date, startTime, endTime }) => change({
            ...(date !== undefined && { eventDate: date }),
            ...(startTime !== undefined && { eventTime: startTime }),
            ...(endTime !== undefined && { eventEndTime: endTime }),
          })} /> }),
        location: <VenueBoxes draft={{ venueId: draft.venueId, address: draft.location }} showsAddress={avail("location")}
          onChange={({ venueId, address }) => change({ venueId, location: address })} />,
      }),
      ...(avail("source") && { source: <>
        <EditBox named label={<T id="lead-detail.source-boxes.source">Source</T>}>
          <Dropdown aria-label="Source" variant="field" value={draft.source}
            options={sources.map((value) => ({ value, label: value }))} onValueChange={(value) => change({ source: value })} />
        </EditBox>
        <EditBox label={<T id="lead-detail.source-boxes.link">Link to the Inquiry</T>}>
          <input aria-label="Link to the Inquiry" type="url" value={draft.sourceLeadUrl} onChange={(event) => change({ sourceLeadUrl: event.target.value })} />
        </EditBox>
      </> }),
    },
    hints: {
      activeProposal: <T id="lead-detail.glance.proposal-hint">Set in the Proposals card</T>,
      ...(assigns && { salespeople: <T id="lead-detail.glance.salesperson-hint">Saves on its own</T> }),
    },
  };
  return (
    <AtAGlance source="leads" editing={editing} row={lead as unknown as Record<string, unknown>}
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
