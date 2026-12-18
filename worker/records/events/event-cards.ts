import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  hiddenEventCards,
  type EventCardChoiceInput,
  type EventCardChoices,
  type EventCardState,
} from "../../../shared/event-cards";
import type { DbLike, Db } from "../../db/client";
import { eventCardChoices, eventInfluencers, events, proposals, proposalVersions, eventDrinks } from "../../db/schema";
import { can } from "../../policy";
import { businessDefaults } from "../beo/beo-parts";
import { findVisibleEvent, lockVisibleEvent } from "./events";
import { eventOfProposalSql, proposalsOfEvents } from "../sales/proposal-lead";
import { indexBy } from "../core/paging";

// Each event's own choice to show or hide its cards (the Cards
// dropdown). Not in the event's History, so no audit row.

export async function eventCardChoicesOf(db: DbLike, eventId: string): Promise<EventCardChoices> {
  const rows = await db.select().from(eventCardChoices).where(eq(eventCardChoices.eventId, eventId));
  return Object.fromEntries(rows.map((row) => [row.cardId, row.shown]));
}

// The cards hidden on an event, Settings defaults applied: the BEO and the
// pull list printout leave these off.
export async function hiddenCardsOf(db: DbLike, eventId: string): Promise<string[]> {
  return (await hiddenCardsOfEvents(db, [eventId])).get(eventId)!;
}

// hiddenCardsOf for many events, by event id, in a fixed number of queries.
export async function hiddenCardsOfEvents(db: DbLike, eventIds: string[]): Promise<Map<string, string[]>> {
  if (!eventIds.length) return new Map();
  const [choiceRows, defaults] = await Promise.all([
    db.select().from(eventCardChoices).where(inArray(eventCardChoices.eventId, eventIds)),
    businessDefaults(db),
  ]);
  const choicesByEvent = new Map<string, EventCardChoices>(eventIds.map((id) => [id, {}]));
  for (const row of choiceRows) choicesByEvent.get(row.eventId)![row.cardId as keyof EventCardChoices] = row.shown;
  const without = (...cards: (keyof EventCardChoices)[]) =>
    eventIds.filter((id) => cards.some((card) => choicesByEvent.get(id)![card] === undefined));

  // The event override always wins; otherwise Drinks follows the active proposal.
  const drinksIds = without("drinks");
  if (drinksIds.length) {
    const [actives, drinkRows] = await Promise.all([
      db.select({ eventId: eventOfProposalSql, document: proposalVersions.document }).from(proposals)
        .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
        .where(and(proposalsOfEvents(drinksIds), eq(proposals.active, true), isNull(proposals.archivedAt))),
      db.select({ eventId: eventDrinks.eventId, value: eventDrinks.value }).from(eventDrinks).where(inArray(eventDrinks.eventId, drinksIds)),
    ]);
    const activeByEvent = indexBy(actives, (row) => row.eventId);
    const drinksByEvent = indexBy(drinkRows, (row) => row.eventId);
    for (const id of drinksIds) {
      const active = activeByEvent.get(id);
      const drinks = drinksByEvent.get(id);
      choicesByEvent.get(id)!.drinks = Boolean(active && (active.document ? active.document.drinks.length : drinks?.value.packages.length || drinks?.value.custom?.length));
    }
  }
  // With no choice, Poster shows on a marketing event only.
  // Influencers on a marketing event or one with someone tagged.
  const marketingIds = without("poster", "influencers");
  if (marketingIds.length) {
    const [marketingRows, taggedRows] = await Promise.all([
      db.select({ id: events.id }).from(events).where(and(inArray(events.id, marketingIds), eq(events.marketing, true))),
      db.selectDistinct({ eventId: eventInfluencers.eventId }).from(eventInfluencers)
        .where(and(inArray(eventInfluencers.eventId, marketingIds), isNull(eventInfluencers.archivedAt))),
    ]);
    const marketing = new Set(marketingRows.map((row) => row.id));
    const tagged = new Set(taggedRows.map((row) => row.eventId));
    for (const id of marketingIds) {
      const choices = choicesByEvent.get(id)!;
      if (choices.poster === undefined) choices.poster = marketing.has(id);
      if (choices.influencers === undefined) choices.influencers = marketing.has(id) || tagged.has(id);
    }
  }
  return new Map(eventIds.map((id) => [id, hiddenEventCards(choicesByEvent.get(id)!, defaults.hiddenEventCards)]));
}

export async function getEventCards(db: Db, actor: Actor, eventId: string): Promise<EventCardState> {
  await findVisibleEvent(db, actor, eventId);
  const [choices, hidden] = await Promise.all([eventCardChoicesOf(db, eventId), hiddenCardsOf(db, eventId)]);
  return {
    choices,
    hidden,
    canEdit: can(actor, "events.write"),
  };
}

// Saves the ticked and unticked cards at once; the route requires Events write.
export async function setEventCards(db: Db, actor: Actor, eventId: string, input: EventCardChoiceInput): Promise<EventCardState> {
  await db.transaction(async (tx) => {
    await lockVisibleEvent(tx, actor, eventId);
    const cards = Object.entries(input.cards);
    await tx
      .delete(eventCardChoices)
      .where(and(eq(eventCardChoices.eventId, eventId), inArray(eventCardChoices.cardId, cards.map(([cardId]) => cardId))));
    await tx
      .insert(eventCardChoices)
      .values(cards.map(([cardId, shown]) => ({ eventId, cardId, shown, updatedBy: actor.userId })));
  });
  return getEventCards(db, actor, eventId);
}
