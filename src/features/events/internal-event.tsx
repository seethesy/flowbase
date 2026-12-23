import { T } from "../../app/copy";
import "./new-event.css";

// What makes an internal event look like one in the app.

// The small neutral tag beside an internal event's name or status.
export function InternalTag() {
  return <span className="internal-tag"><T id="events.internal-tag">Internal</T></span>;
}
