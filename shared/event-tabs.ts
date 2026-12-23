import { z } from "zod";

// The tabs of the event page's Menu card (Food, Drinks) and Pull List card
// (Rentals, Bar, Misc). Each event has or doesn't have each of them. A removed
// tab hides its rows and keeps them: they count for nothing until the tab is
// added back, and are deleted for good when the event becomes Finished.

export const menuTabs = ["food", "drinks"] as const;
export type MenuTab = (typeof menuTabs)[number];
export const pullTabs = ["rental", "bar", "misc"] as const;
export type PullTab = (typeof pullTabs)[number];
export const eventTabs = [...menuTabs, ...pullTabs] as const;
export type EventTab = (typeof eventTabs)[number];
export const eventTabSchema = z.enum(eventTabs);

export const eventTabLabels: Record<EventTab, string> = {
  food: "Food",
  drinks: "Drinks",
  rental: "Rentals",
  bar: "Bar",
  misc: "Misc",
};

export const isPullTab = (tab: EventTab): tab is PullTab => (pullTabs as readonly string[]).includes(tab);

// The event's own choices: true once added by hand, false once removed. A tab
// with no choice follows the event: Food and the pull lists are on, Drinks is on
// once the active proposal or the event has drinks.
export type EventTabChoices = Partial<Record<EventTab, boolean>>;

export const eventTabStateSchema = z.object({
  tab: eventTabSchema,
  on: z.boolean(),
  // How many rows it holds, hidden ones included: what removing it asks about.
  rows: z.number().int(),
  // The viewer may add and remove it.
  canEdit: z.boolean(),
});
export type EventTabState = z.infer<typeof eventTabStateSchema>;

// PUT /api/events/<id>/tabs/<tab>
export const eventTabInputSchema = z.object({ on: z.boolean() }).strict();

// The change an event's History records for a tab (EventActivity's changes).
export const tabField = (tab: EventTab) => `${tab}Tab`;
export const deletedRowsField = (tab: EventTab) => `${tab}RowsDeleted`;
