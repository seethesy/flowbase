import { z } from "zod";

// Each event shows or hides its own cards (the "Cards" dropdown beside
// the event's title), for everyone who opens it. An event with no choice for a
// card follows the Admin's default (Company settings › Records › Event cards); once a
// card is toggled on an event, the event's choice wins. Event details is always
// shown and isn't listed. Per-event visibility combines with role visibility
// and "Show only when": a card shows only if all of
// them allow it. Ids are the event page's block ids.

export const eventCardGroups = [
  "Lead",
  "Event",
  "Sales",
  "Food & drinks",
  "Inventory",
  "Pull lists",
  "Operations",
  "Marketing",
  "Files & history",
] as const;
export type EventCardGroup = (typeof eventCardGroups)[number];

export type EventCard = { id: string; name: string; group: EventCardGroup };
// In the dropdown's order. New cards register here so they appear in the
// dropdown and in the defaults (Drinks, pull lists).
export const eventCards: readonly EventCard[] = [
  // The lead the event was made from. Only an event with a lead has
  // the card, so the Cards menu lists it only there.
  { id: "lead", name: "Lead", group: "Lead" },
  { id: "event-notes", name: "Notes", group: "Event" },
  { id: "guest-restrictions", name: "Guest restrictions", group: "Event" },
  { id: "venue", name: "Venue", group: "Event" },
  // The poster card. With no choice it follows the event: shown on
  // a marketing event, hidden on the others (hiddenCardsOf).
  { id: "poster", name: "Poster", group: "Event" },
  { id: "client", name: "Client", group: "Event" },
  { id: "proposal", name: "Proposals", group: "Sales" },
  { id: "payments", name: "Payments", group: "Sales" },
  // Revenue, costs and profit. Only a Finished event has the card, so the
  // Cards menu lists it only there.
  { id: "financials", name: "Financials", group: "Sales" },
  { id: "kitchen-menu", name: "Menu", group: "Food & drinks" },
  { id: "drinks", name: "Drinks", group: "Food & drinks" },
  { id: "rental-pull-list", name: "Rental Pull List", group: "Pull lists" },
  { id: "bar-pull-list", name: "Bar Pull List", group: "Pull lists" },
  { id: "misc-pull-list", name: "Misc Pull List", group: "Pull lists" },
  { id: "production", name: "Production", group: "Operations" },
  { id: "staff", name: "Staff", group: "Operations" },
  // The Canva designs tagged with the event. Listed so it
  // can be hidden on one event; it shows only while a design is tagged, so the
  // Cards menu greys it out on an event with none.
  { id: "canva-designs", name: "Canva designs", group: "Marketing" },
  // Who was tagged on the event and the posts they made. With
  // no choice it follows the event: shown on a marketing event or one
  // with someone tagged, hidden on the others (hiddenCardsOf).
  { id: "influencers", name: "Influencers", group: "Marketing" },
];
export const eventCardIds = eventCards.map((card) => card.id);
// Always shown and never listed.
export const ALWAYS_SHOWN_CARD = "event-details";
export const isEventCard = (id: string) => eventCardIds.includes(id);

// The Settings default: every card on except these.
export const defaultHiddenEventCards: readonly string[] = ["drinks"];

// An event's choices: card id -> shown. Absent: the default.
export const eventCardChoicesSchema = z.record(z.string(), z.boolean());
export type EventCardChoices = z.infer<typeof eventCardChoicesSchema>;

// PUT /api/events/<id>/cards: the cards ticked or unticked, as one change.
export const eventCardChoiceInputSchema = z
  .object({
    cards: z
      .record(z.string().max(64), z.boolean())
      .refine((cards) => Object.keys(cards).length > 0, "Pick a card.")
      .refine((cards) => Object.keys(cards).every(isEventCard), "That isn't a card on the event page."),
  })
  .strict();
export type EventCardChoiceInput = z.infer<typeof eventCardChoiceInputSchema>;

export const eventCardStateSchema = z.object({
  // The event's own choices.
  choices: eventCardChoicesSchema,
  // The cards hidden on this event, defaults applied.
  hidden: z.array(z.string()),
  // The viewer may tick and untick (Events write).
  canEdit: z.boolean(),
});
export type EventCardState = z.infer<typeof eventCardStateSchema>;

// Whether a card shows on an event: the event's choice, else the default.
export function eventCardShown(id: string, choices: EventCardChoices, defaultHidden: readonly string[]): boolean {
  if (id === ALWAYS_SHOWN_CARD) return true;
  const choice = choices[id];
  return choice ?? !defaultHidden.includes(id);
}
export const hiddenEventCards = (choices: EventCardChoices, defaultHidden: readonly string[]) =>
  eventCardIds.filter((id) => !eventCardShown(id, choices, defaultHidden));
