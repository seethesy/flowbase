import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Section } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";
import { eventCardGroups, eventCards } from "../../../shared/event-cards";
import { settingsApi, useBusinessSettings } from "../../services/settings";
import { SaveMessages, useSaveState } from "./tabs/common";

// FLOW-848: the cards that follow the event when it has no choice of its own
// (hiddenCardsOf, worker/records/events/event-cards.ts) say which events show them.
const cardRules: Record<string, ReactNode> = {
  poster: <T id="settings.event-cards.rule.poster">Shown on marketing events</T>,
  influencers: <T id="settings.event-cards.rule.influencers">Shown on marketing events and events with someone tagged</T>,
};

// FLOW-483: Settings › Records › Event cards (Admin). Which cards a new event
// shows, by section. An event's own choice (its Cards menu) wins over these.
// Save merges onto the latest saved defaults so another card's save stays.
export function EventCardsSettingsCard() {
  const settings = useBusinessSettings();
  const saved = settings.defaults.hiddenEventCards;
  const [hidden, setHidden] = useState<string[]>(saved);
  const shown = useRef(saved);
  useEffect(() => {
    // Another tab or card saved: follow it unless this card has unsaved changes.
    const before = shown.current;
    shown.current = saved;
    setHidden((current) => (current.join() === before.join() ? saved : current));
  }, [saved]);
  const save = useSaveState();
  const toggle = (id: string, on: boolean) =>
    setHidden((current) => (on ? current.filter((each) => each !== id) : [...current, id]));
  return (
    <Section title={<T id="settings.event-cards.title">Event cards</T>} collapsible>
      <form
        className="settings-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save.run(async () => {
            const latest = (await settingsApi.load()).defaults;
            await settingsApi.saveDefaults({ ...latest, hiddenEventCards: hidden });
          }, "Event cards saved.");
        }}
      >
        <p className="settings-hint">
          <T id="settings.event-cards.hint">Which cards an event page shows until someone changes it on that event (its Cards menu). Event details is always shown.</T>
        </p>
        <SaveMessages error={save.error} notice={save.notice} />
        {eventCardGroups.map((group) => (
          <fieldset key={group} className="settings-event-cards">
            <legend>{group}</legend>
            {eventCards.filter((card) => card.group === group).map((card) => (
              <label key={card.id}>
                <RoundCheck
                  aria-label={card.name}
                  checked={!hidden.includes(card.id)}
                  onChange={(e) => toggle(card.id, e.target.checked)}
                />
                {card.name}
                {cardRules[card.id] && <small className="settings-event-cards__rule">{cardRules[card.id]}</small>}
              </label>
            ))}
          </fieldset>
        ))}
        <div className="form-actions">
          <Button type="submit" disabled={save.busy}>
            <T id="settings.event-cards.save">Save event cards</T>
          </Button>
        </div>
      </form>
    </Section>
  );
}
