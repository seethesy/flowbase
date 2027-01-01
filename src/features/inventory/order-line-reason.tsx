import { T } from "../../app/copy";
import { lineReason, type OrderLine } from "../../../shared/order-lists";

// Why a line is on its order list, where an event's line names the event.
export function LineReason({ line }: { line: Pick<OrderLine, "eventTitles" | "byHand"> }) {
  const reason = lineReason(line);
  if (reason === "hand") return <T id="order-lists.order-list-detail.added-by-hand">Added by Hand</T>;
  return reason === "events" ? line.eventTitles.join(", ") : <T id="order-lists.order-list-detail.par-level">Par Level</T>;
}
