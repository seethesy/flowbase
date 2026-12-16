import { T } from "../../app/copy";
import { internalEventStatuses, listedEventStatuses, type EventStatus } from "../../../shared/core-records";
import { confirmCanceled } from "./record-confirm";
import "./new-event.css";

// What makes an internal event look like one in the app.

// The small neutral tag beside an internal event's name or status.
export function InternalTag() {
  return <span className="internal-tag"><T id="events.internal-tag">Internal</T></span>;
}

// The statuses its Status dropdown offers: Scheduled, Done and Canceled for an
// internal event; Pending, Preparation and Finished for an event with a lead;
// Preparation and Finished for one made without a lead (Pending is the lead's
// Closing, so an event with no lead is never Pending).
const clientEventStatuses = ["preparation", "finished"] as const satisfies readonly EventStatus[];
export const statusOptionsFor = (event: { internal?: boolean; leadId?: string | null }): readonly EventStatus[] =>
  event.internal ? internalEventStatuses : event.leadId ? listedEventStatuses : clientEventStatuses;

// What a status change asks first: an internal event's Canceled asks to
// confirm, with no reason box. The reason, or null when the person backed out.
export async function askStatusReason(event: { title: string; internal?: boolean }, status: EventStatus): Promise<string | null> {
  if (status !== "canceled") return "";
  return (await confirmCanceled(event.title)) ? "" : null;
}
