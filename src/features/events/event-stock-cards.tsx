import type { FlowEvent } from "../../../shared/core-records";
import type { HubSection } from "../../../shared/event-hub";
import { FoldableSections } from "../../components/shared";
import { EventCloseoutSection } from "./event-closeout";
import { EventInventoryCard } from "./event-planning";
import { EventTruckSection } from "./event-trucks";

// The cards stock is held for an event with and checked back in: Equipment
// Holds, Vendor Rental Requests, Consumable Needs, Truck Log, and Closeout and
// Returns. The Operations page draws them under its other cards while
// EVENT_STOCK_CARDS_ON (shared/event-hub.ts) is true; the API then lists their
// sections for the viewer.
export function EventStockCards({ event, sections, canEdit }: { event: FlowEvent; sections: readonly HubSection[]; canEdit: boolean }) {
  return (
    <FoldableSections defaultOpen>
      {sections.includes("inventory") && <div className="event-hub-section" data-hub-section="inventory">
        <EventInventoryCard event={event} canEdit={canEdit} card="holds" />
        <EventInventoryCard event={event} canEdit={canEdit} card="rentals" />
        <EventInventoryCard event={event} canEdit={canEdit} card="needs" />
      </div>}
      {sections.includes("trucks") && <div className="event-hub-section" data-hub-section="trucks"><EventTruckSection event={event} /></div>}
      {sections.includes("closeout") && <div className="event-hub-section" data-hub-section="closeout"><EventCloseoutSection event={event} /></div>}
    </FoldableSections>
  );
}
