import { UtensilsCrossed } from "lucide-react";
import type { FlowEvent } from "../../../shared/core-records";
import { menuTabs, type EventTabState } from "../../../shared/event-tabs";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { EmptyState, Section } from "../../components/shared";
import { EventDrinksTab } from "./event-drinks";
import { EventFoodTab } from "./event-preparation";
import { EventTabPanel, EventTabsRow, useCardActions, useCardTabs } from "./event-tabs";

// The Menu card: what the event serves, on a Food tab and a Drinks tab. Either
// can be taken off the event and put back.
export function EventMenuCard({ event, tabs, onTabs, first }: {
  event: FlowEvent;
  tabs: readonly EventTabState[];
  onTabs: (states: EventTabState[]) => void;
  first?: "drinks";
}) {
  const card = useCardTabs({ eventId: event.id, tabs: menuTabs, states: tabs, onChange: onTabs, first });
  const actions = useCardActions();
  return (
    <Section title={<T id="event-preparation.event-kitchen-menu-section.kitchen-menu">Menu</T>}
      action={<LayoutItem id="events.menu-card.actions" name="Menu buttons">{actions.slot}</LayoutItem>}>
      <LayoutItem id="events.menu-card.tabs" name="Menu tabs"><EventTabsRow card={card} label="Menu" /></LayoutItem>
      <LayoutItem id="events.menu-card.body" name="Menu body">
        {card.active ? (
          <EventTabPanel tab={card.active} actions={actions.element}>
            {card.active === "food" ? <EventFoodTab event={event} /> : <EventDrinksTab event={event} />}
          </EventTabPanel>
        ) : (
          <EmptyState compact icon={UtensilsCrossed} title={<T id="events.menu-card.empty">This event has no food or drinks.</T>} />
        )}
      </LayoutItem>
    </Section>
  );
}
