import { queryClient } from "../../app/queryClient";

// A lead, its event and their client show some of the same details, and one
// save may change more than one of them. The other records' copies, which a page
// may have open or keep loaded, are read again, and so is the name in the breadcrumb.
export function refreshRecords({ clientId, eventId, leadId }: { clientId?: string | null; eventId?: string | null; leadId?: string | null }) {
  const keys = [clientId && ["clients", clientId], eventId && ["event-hub", eventId], leadId && ["leads", leadId], ["crumb-name"]];
  for (const queryKey of keys) if (queryKey) void queryClient.invalidateQueries({ queryKey });
}

// A new date moves the event's staffing days and timeline with it, so a page
// that saved the event reads them again.
export function refreshEventDays(eventId: string) {
  for (const part of ["event-staff", "event-timeline"]) void queryClient.invalidateQueries({ queryKey: [part, eventId] });
}
