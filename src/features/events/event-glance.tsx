import { useState } from "react";
import { Plus } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { fieldAvailable } from "../../../shared/field-availability";
import { AtAGlance, useInGlance, type GlanceEditing } from "../../app/live-edit/glance";
import { Plural, T } from "../../app/copy";
import { Button, ErrorText, RecordBubble } from "../../components/shared";
import { eventStaffApi } from "../../services/event-staff";
import { productionApi } from "../../services/production";
import { proposalsApi } from "../../services/proposals";
import { ClientBoxes, DateBoxes, VenueBoxes } from "../common/record-boxes";
import { useRecordFacts } from "../common/record-facts";
import { CreateProposalButton, CreateProposalDialog } from "../sales/create-proposal";
import { leadPageState } from "../leads/lead-page-state";
import type { EventEdit } from "./event-edit";
import { useEventDocs } from "./event-docs";

const none = <span className="not-set"><T id="events.glance.none">None</T></span>;

// What the glance reads besides the event itself. Staff and Readiness load only
// where an Admin put them in the glance.
export function useEventGlance(event: FlowEvent) {
  const { can } = usePermissions();
  const chosen = useInGlance("events");
  const roster = useResource(["event-roster", event.id], () => eventStaffApi.roster(event.id), { enabled: chosen("staff") && can("events.read") });
  const readiness = useResource(["production-readiness", event.id], () => productionApi.readiness(event.id), { enabled: chosen("readiness") && can("production.read") });
  const proposals = useResource(["event-proposals", event.id, event.assignedSalespersonId ?? ""], () => proposalsApi.list(event.id),
    { enabled: can("proposals.read") && Boolean(event.lead) && !event.internal });
  return { roster, readiness, proposals, facts: useRecordFacts({ event }) };
}

// The event page's At a glance: Client, Date and Venue as on the lead page, then
// the lead it was made from, the lead's Active proposal and the BEO, each a chip
// that opens it. A missing proposal or BEO is made right here by whoever may. An
// internal event has no client, lead or proposal, so it shows the other three. In
// Edit the first three turn into boxes on the page's draft.
export function EventGlance({ event, edit }: { event: FlowEvent; edit: EventEdit }) {
  const { can } = usePermissions();
  const { roster, readiness, proposals, facts: { client, date, venue } } = useEventGlance(event);
  const { docs, creating, create, error, stateOf } = useEventDocs(event.id);
  const [proposing, setProposing] = useState(false);
  const { lead } = event;
  const active = proposals.data?.find((proposal) => proposal.active);
  const beo = stateOf("beo");
  const { draft, change } = edit;
  const opensLead = Boolean(lead) && can("leads.read");
  const editing: GlanceEditing | null = draft && {
    boxes: edit.locked ? {} : {
      ...(!edit.internal && fieldAvailable("events", "client") && {
        client: <ClientBoxes picksContact typed={edit.typed} value={client.value}
          draft={{ clientId: draft.clientId, pocContactId: draft.pocContactId ?? null, contact: draft.contact, ...draft.lead }}
          contactHidden={lead?.phone === null || lead?.email === null}
          shows={(key) => fieldAvailable("leads", key)}
          onChange={({ name, phone, email, ...values }) => change({
            ...values,
            lead: { name: name ?? draft.lead.name, phone: phone ?? draft.lead.phone, email: email ?? draft.lead.email },
          })} />,
      }),
      date: <DateBoxes required missing={edit.missing} draft={{ date: draft.date, startTime: draft.startTime, endTime: draft.endTime ?? "" }}
        onChange={({ endTime, ...values }) => change({ ...values, ...(endTime !== undefined && { endTime: endTime || null }) })} />,
      ...(fieldAvailable("events", "venue") && {
        venue: <VenueBoxes draft={{ venueId: draft.venueId ?? "", address: draft.address ?? "" }} showsAddress={fieldAvailable("events", "address")}
          onChange={({ venueId, address }) => change({ venueId: venueId || null, address })} />,
      }),
    },
    hints: {
      ...(opensLead && { lead: <T id="events.glance.lead-hint">Opens the lead</T> }),
      ...(lead && { proposal: <T id="events.glance.proposal-hint">Set on the lead</T> }),
    },
  };
  // The proposal opens on its own page, so what is typed in Edit is settled first.
  const startProposal = async () => {
    if (edit.dirty && !(await edit.cancel())) return;
    setProposing(true);
  };
  const slots = roster.data?.shifts.flatMap((shift) => shift.slots);
  return (
    <>
      <AtAGlance source="events" editing={editing} row={event as unknown as Record<string, unknown>}
        values={{
          client: (editing ? edit.internal : event.internal) ? null : client.value,
          date: date.value,
          venue: venue.value,
          lead: event.internal ? null : !lead ? none : opensLead ? <RecordBubble kind="lead" id={lead.id} state={leadPageState}>{lead.name}</RecordBubble> : lead.name,
          proposal: event.internal ? null
            : active ? <RecordBubble kind="proposal" id={active.id}>{active.title}</RecordBubble>
            : lead && !proposals.data && !proposals.error ? "—"
            : lead && can("proposals.write") ? <CreateProposalButton variant="outline" onClick={() => void startProposal()} />
            : none,
          beo: beo === "open" ? <RecordBubble kind="beo" to={docs.data!.beo.url!}><T id="events.docs.beo">BEO</T></RecordBubble>
            : beo === "create" ? (
              <Button variant="outline" disabled={creating !== null} onClick={() => void create("beo")}>
                <Plus size={14} aria-hidden /><T id="events.glance.create-beo">Create BEO</T>
              </Button>
            )
            : docs.data || docs.error ? none : "—",
          staff: slots ? <T id="events.glance.staff" values={{ filled: slots.filter((slot) => slot.assignee).length, total: slots.length }}>{"{filled} of {total} assigned"}</T> : "—",
          readiness: readiness.data ? <Plural id="events.glance.readiness" count={readiness.data.filter((check) => check.state === "open").length} one="{count} open question" other="{count} open questions" /> : "—",
        }}
        sublines={{ client: client.subline, date: date.subline, venue: venue.subline }} />
      <ErrorText message={error || (proposals.error ?? "")} />
      {proposing && lead && <CreateProposalDialog leadId={lead.id} title={event.title} onClose={() => setProposing(false)} />}
    </>
  );
}
