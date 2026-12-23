import type { FlowEvent } from "../../../shared/core-records";
import { useResource } from "../../app/useResource";
import { usePermissions } from "../../app/permissions";
import { AtAGlance } from "../../app/live-edit/glance";
import { T } from "../../app/copy";
import { RecordBubble } from "../../components/shared";
import { eventStaffApi } from "../../services/event-staff";
import { productionApi } from "../../services/production";
import { useRecordFacts } from "../common/record-facts";
import { when } from "./event-list";

export function EventGlance({ event }: { event: FlowEvent }) {
  const permissions = usePermissions();
  const roster = useResource(["event-roster", event.id], () => eventStaffApi.roster(event.id), { enabled: permissions.can("events.read") });
  const readiness = useResource(["production-readiness", event.id], () => productionApi.readiness(event.id), { enabled: permissions.can("production.read") });
  const { client } = useRecordFacts({ event });
  return <AtAGlance source="events" row={event as unknown as Record<string, unknown>} values={{
    date: when(event),
    // Records as bubbles; the Salesperson's comes from its person field.
    client: client.value,
    venue: event.venue ? <RecordBubble kind="venue" id={event.venue.id}>{event.venue.name}</RecordBubble> : "—",
    staff: roster.data ? <T id="events.glance.staff" values={{ filled: roster.data.shifts.flatMap((shift) => shift.slots).filter((slot) => slot.assignee).length, total: roster.data.shifts.flatMap((shift) => shift.slots).length }}>{"{filled} of {total} assigned"}</T> : "—",
    readiness: readiness.data ? <T id="events.glance.readiness" values={{ count: readiness.data.filter((check) => check.state === "open").length }}>{"{count} open questions"}</T> : "—",
  }} sublines={{ client: client.subline }} />;
}
