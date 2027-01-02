import type { ReactNode } from "react";
import { Button, Section } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { eventCardGroups, eventCards } from "../../../shared/event-cards";
import { SettingsFoot } from "./settings-form";
import { useDefaultsCard } from "./use-defaults-card";

// The cards that follow the event when it has no choice of its own
// (hiddenCardsOf, worker/records/events/event-cards.ts) say which events show them.
const cardRules: Record<string, ReactNode> = {
  poster: <T id="settings.event-cards.rule.poster">Shown on marketing events</T>,
  influencers: <T id="settings.event-cards.rule.influencers">Shown on marketing events and events with someone tagged</T>,
};

// Company settings › Setup › Events › Event cards (Admin). Which cards a new event
// shows, by section. An event's own choice (its Cards menu) wins over these. The
// form is written out here, not through SettingsForm: the cards and Save are
// parts an Admin can move, and live edit finds parts only in the card's own code.
export function EventCardsSettingsCard() {
  const { draft, set, save, submit, dirty } = useDefaultsCard("event-cards");
  const hidden = draft.hiddenEventCards;
  const toggle = (id: string, on: boolean) => set("hiddenEventCards", on ? hidden.filter((each) => each !== id) : [...hidden, id]);
  return (
    <Section title={<T id="settings.event-cards.title">Event Cards</T>} collapsible
      hint={<T id="settings.event-cards.hint">Which cards an event page shows until someone changes it on that event (More › Cards).</T>}>
      <form className="settings-card-form" noValidate onSubmit={(event) => submit(event, "Event cards saved.")}>
        <LayoutItem id="settings.event-cards.groups" name="Cards"><div className="settings-stack">
          {eventCardGroups.map((group) => (
            <fieldset key={group} className="settings-checks settings-checks--inline">
              <legend className="field-label">{group}</legend>
              {eventCards.filter((card) => card.group === group).map((card) => (
                <label key={card.id}>
                  <RoundCheck aria-label={card.name} checked={!hidden.includes(card.id)} onChange={(event) => toggle(card.id, event.target.checked)} />
                  {card.name}
                  {cardRules[card.id] && <small className="settings-checks__note">{cardRules[card.id]}</small>}
                </label>
              ))}
            </fieldset>
          ))}
        </div></LayoutItem>
        <SettingsFoot save={save} dirty={dirty}>
          <LayoutItem id="settings.event-cards.save" name="Save Event Cards">
            <Button shortcut="save" type="submit" aria-label="Save Event Cards" disabled={save.busy || !dirty}>
              <T id="settings.event-cards.save">Save</T>
            </Button>
          </LayoutItem>
        </SettingsFoot>
      </form>
    </Section>
  );
}
