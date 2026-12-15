import { T } from "../../app/copy";
import { eventStatusSchema, internalEventStatuses, type EventStatus } from "../../../shared/core-records";
import { confirmCanceled, confirmLost } from "./record-confirm";
import "./new-event.css";

// What makes an internal event look like one in the app.

// The small neutral tag beside an internal event's name or status.
export function InternalTag() {
  return <span className="internal-tag"><T id="events.internal-tag">Internal</T></span>;
}

// The statuses its Status dropdown offers: Scheduled, Done and Canceled for an
// internal event, else the whole pipeline.
export const statusOptionsFor = (event: { internal?: boolean }): readonly EventStatus[] =>
  event.internal ? internalEventStatuses : eventStatusSchema.options;

// What a status change asks first: Lost asks to confirm with an optional
// reason; an internal event's Canceled asks to confirm, with no
// reason box. The reason, or null when the person backed out.
export async function askStatusReason(event: { title: string; internal?: boolean }, status: EventStatus): Promise<string | null> {
  if (status !== "lost") return "";
  if (event.internal) return (await confirmCanceled(event.title)) ? "" : null;
  return confirmLost({ name: event.title });
}
