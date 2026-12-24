import { and, desc, eq, ilike, isNull, ne, or } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import {
  isPerGuestCost,
  maySimulatePricing,
  type BaselineGap,
  type BaselineQuery,
  type BaselineSource,
  type BaselineValue,
  type PricingBaseline,
  type SimulatorProposal,
} from "../../../shared/pricing-simulator";
import type { Recipe } from "../../../shared/recipes";
import { structuredDocumentSchema } from "../../../shared/structured-document";
import { utcToBusinessTime } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { clients, eventCostLines, eventFinancials, events, kitchenMenuLines, kitchenMenus, leads, proposalMappings, proposals, proposalVersions } from "../../db/schema";
import { forbidden, notFound } from "../../hono";
import { can } from "../../policy";
import { tabKept } from "../events/event-tabs";
import { findVisibleEvent } from "../events/events";
import { getRecipes } from "../kitchen/recipes";
import { leadTitle } from "../leads/lead-columns";
import { visibleClients } from "../sales/clients";
import { revenueOfEvents } from "../sales/event-revenue";
import { decidingFirst, leadNotLost, visibleProposals } from "../sales/proposal-lead";
import { findVisibleProposal, pricedTotal } from "../sales/proposals";

// What the Pricing Simulator starts from: an event's or a proposal's price per
// guest, guests, variable cost per guest and fixed cost, each with where it comes
// from, or why it isn't known. Everything here only reads.

function requireSimulator(actor: Actor, reads: "events.read" | "proposals.read") {
  if (!maySimulatePricing(actor) || !can(actor, reads)) throw forbidden();
}

const filled = (value: number, from: BaselineSource): BaselineValue => ({ value, from });
const missing = (gap: BaselineGap): BaselineValue => ({ value: null, missing: gap });
const perGuest = (cents: number, guests: number | null, from: BaselineSource) => (guests ? filled(cents / guests, from) : missing("no_guests"));
const guestsOf = (count: number | null, from: BaselineSource) => (count ? filled(count, from) : missing("no_guests"));

const PROPOSAL_ROWS = 20;
// In a query on `proposals`: the mapping read from its current version.
const currentMapping = and(
  eq(proposalMappings.proposalId, proposals.id), eq(proposalMappings.versionId, proposals.currentVersionId), isNull(proposalMappings.archivedAt),
);
// The proposal lead's event, unless it is Canceled.
const liveEvent = and(eq(events.leadId, proposals.leadId), ne(events.status, "canceled"));
const proposalFacts = {
  leadName: leads.name, eventName: leads.eventName, leadDate: leads.eventDate, startsAt: events.startsAt, dateTbd: events.dateTbd,
  pricing: proposalVersions.pricing, mapping: proposalMappings.data,
};
type ProposalFacts = {
  leadName: string; eventName: string; leadDate: string | null; startsAt: Date | null; dateTbd: boolean | null;
  pricing: typeof proposalVersions.$inferSelect.pricing; mapping: typeof proposalMappings.$inferSelect.data | null;
};
const dayOf = (event: { startsAt: Date | null; dateTbd: boolean | null }) => (event.startsAt && !event.dateTbd ? utcToBusinessTime(event.startsAt).date : null);
const describeProposal = (row: ProposalFacts) => ({
  name: leadTitle(row.eventName, row.leadName),
  date: row.startsAt ? dayOf(row) : row.leadDate,
  // The price made in the app, else the total read from the file.
  totalCents: pricedTotal(row.pricing) ?? row.mapping?.totalCents ?? null,
});

// The newest live proposals that match the search, for the card's picker. The
// Proposals library drafts files as it lists them, so it can't be asked.
export async function simulatorProposals(db: DbLike, actor: Actor, search: string): Promise<SimulatorProposal[]> {
  requireSimulator(actor, "proposals.read");
  const term = search && `%${search}%`;
  const rows = await db.select({ id: proposals.id, title: proposals.title, client: clients.name, ...proposalFacts })
    .from(proposals)
    .innerJoin(leads, eq(leads.id, proposals.leadId))
    .leftJoin(clients, and(eq(clients.id, leads.clientId), visibleClients(actor)))
    .leftJoin(events, liveEvent)
    .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
    .leftJoin(proposalMappings, currentMapping)
    .where(and(
      isNull(proposals.archivedAt), isNull(leads.archivedAt), leadNotLost, visibleProposals(actor),
      term ? or(ilike(leads.eventName, term), ilike(leads.name, term), ilike(proposals.title, term), ilike(clients.name, term)) : undefined,
    ))
    .orderBy(desc(proposals.createdAt), desc(proposals.id))
    .limit(PROPOSAL_ROWS);
  return rows.map(({ id, title, client, ...row }) => ({ id, title, client, contact: row.leadName, ...describeProposal(row) }));
}

export async function pricingBaseline(db: DbLike, actor: Actor, query: BaselineQuery): Promise<PricingBaseline> {
  return "event" in query ? eventBaseline(db, actor, query.event) : proposalBaseline(db, actor, query.proposal);
}

async function eventBaseline(db: DbLike, actor: Actor, eventId: string): Promise<PricingBaseline> {
  requireSimulator(actor, "events.read");
  const event = await findVisibleEvent(db, actor, eventId);
  if (event.archivedAt) throw notFound("Event");
  const guests = event.guestCount;
  const [revenue, recorded] = await Promise.all([eventRevenue(db, eventId), recordedCosts(db, eventId, guests)]);
  return {
    kind: "event", id: event.id, name: event.title, date: dayOf(event),
    inputs: {
      price: revenue === null ? missing("no_total") : perGuest(revenue, guests, "event_revenue"),
      guests: guestsOf(guests, "event_guests"),
      variable: recorded?.variable ?? await menuCost(db, actor, await kitchenDishes(db, eventId), guests),
      fixed: recorded?.fixed ?? missing("costs_not_recorded"),
    },
  };
}

async function proposalBaseline(db: DbLike, actor: Actor, proposalId: string): Promise<PricingBaseline> {
  requireSimulator(actor, "proposals.read");
  const { leadId } = await findVisibleProposal(db, actor, proposalId);
  const [[row], [deciding]] = await Promise.all([
    db.select({ ...proposalFacts, document: proposalVersions.document, leadGuests: leads.guestCount, eventId: events.id, eventGuests: events.guestCount, servings: events.servingsCount })
      .from(proposals)
      .innerJoin(leads, eq(leads.id, proposals.leadId))
      .leftJoin(events, liveEvent)
      .leftJoin(proposalVersions, eq(proposalVersions.id, proposals.currentVersionId))
      .leftJoin(proposalMappings, currentMapping)
      .where(eq(proposals.id, proposalId)),
    db.select({ id: proposals.id }).from(proposals)
      .where(and(eq(proposals.leadId, leadId), isNull(proposals.archivedAt), leadNotLost))
      .orderBy(...decidingFirst).limit(1),
  ]);
  const { totalCents, ...record } = describeProposal(row);
  const guests = row.eventGuests ?? row.leadGuests;
  // The event's costs are those of the proposal it was made from, not of the
  // lead's other ones.
  const recorded = row.eventId && deciding?.id === proposalId ? await recordedCosts(db, row.eventId, guests) : null;
  const menu = proposalMenu(row);
  // A serving of each dish to a guest, as the kitchen menu made from it plans.
  const foodCost = () => menu ? menuCost(db, actor, menu.map((recipeId) => ({ recipeId, servings: row.servings ?? guests })), guests) : missing("menu_not_reviewed");
  return {
    kind: "proposal", id: proposalId, ...record,
    inputs: {
      price: totalCents === null ? missing("no_total") : perGuest(totalCents, guests, "proposal_total"),
      guests: guestsOf(guests, row.eventGuests === null ? "lead_guests" : "event_guests"),
      variable: recorded?.variable ?? await foodCost(),
      fixed: recorded?.fixed ?? missing("costs_not_recorded"),
    },
  };
}

// The dishes a proposal offers, null for one with no recipe: what was picked in
// one made in the app, food packages included, else what was reviewed from the
// file. Null while nobody has reviewed it, so its menu isn't known.
function proposalMenu({ document, mapping }: { document: typeof proposalVersions.$inferSelect.document; mapping: ProposalFacts["mapping"] }): (string | null)[] | null {
  if (!document) return mapping && mapping.lines.filter((line) => line.kind === "menu").map((line) => (line.notTracked ? null : line.catalogId));
  const { menuItems, packages = [], customItems } = structuredDocumentSchema.parse(document).catering;
  const named = [...menuItems, ...packages.flatMap((pack) => pack.menuItems), ...customItems.map(({ name }) => ({ name, recipeId: null }))]
    .filter(({ recipeId, name }) => recipeId || name.trim());
  // A dish picked twice, or on its own and in a package, is still one serving.
  return [...new Set(named.map(({ recipeId }) => recipeId))];
}

// The event's revenue as Analytics counts it. A $0 nobody typed is an invoice or
// a proposal with no prices on it yet, not a free event.
async function eventRevenue(db: DbLike, eventId: string): Promise<number | null> {
  const [revenue, [saved]] = await Promise.all([
    revenueOfEvents(db, [eventId]).then((found) => found.get(eventId) ?? null),
    db.select({ typed: eventFinancials.revenueCents }).from(eventFinancials).where(eq(eventFinancials.eventId, eventId)),
  ]);
  return revenue === 0 && (saved?.typed ?? null) === null ? null : revenue;
}

// An event's cost lines once someone has marked them complete, split into what
// grows with its guests and what doesn't. Null before that.
async function recordedCosts(db: DbLike, eventId: string, guests: number | null): Promise<{ variable: BaselineValue; fixed: BaselineValue } | null> {
  const [saved] = await db.select({ complete: eventFinancials.costsComplete }).from(eventFinancials).where(eq(eventFinancials.eventId, eventId));
  if (!saved?.complete) return null;
  const lines = await db.select({ category: eventCostLines.category, cents: eventCostLines.amountCents }).from(eventCostLines)
    .where(and(eq(eventCostLines.eventId, eventId), isNull(eventCostLines.archivedAt)));
  const total = (variable: boolean) => lines.filter((line) => isPerGuestCost(line.category) === variable).reduce((sum, line) => sum + line.cents, 0);
  return { variable: perGuest(total(true), guests, "recorded_costs"), fixed: filled(total(false), "recorded_costs") };
}

type Dish = { recipeId: string | null; servings: number | null };
// The dishes on the event's kitchen menu; none when its Food tab was removed.
const kitchenDishes = (db: DbLike, eventId: string): Promise<Dish[]> =>
  db.select({ recipeId: kitchenMenuLines.recipeId, servings: kitchenMenuLines.plannedQuantity }).from(kitchenMenuLines)
    .innerJoin(kitchenMenus, eq(kitchenMenus.id, kitchenMenuLines.menuId))
    .where(and(eq(kitchenMenus.eventId, eventId), isNull(kitchenMenuLines.archivedAt), tabKept(kitchenMenus.eventId, "food")));

// What a serving costs on the dish's own page. A line with no cost counts as $0
// there, so a dish with one has no known cost here.
const servingCents = (dish: Recipe | undefined) =>
  dish?.kind === "menu_item" ? dish.costEachCents : dish?.lines.length && dish.cost?.noCostLines === 0 ? dish.cost.perServingCents : null;

// The food for one guest from the recipe costs of every dish on the menu. One
// dish with no known cost leaves it unknown: the rest would read too low.
async function menuCost(db: DbLike, actor: Actor, dishes: readonly Dish[], guests: number | null): Promise<BaselineValue> {
  if (!dishes.length) return missing("no_dishes");
  if (!guests) return missing("no_guests");
  const ids = [...new Set(dishes.flatMap(({ recipeId }) => recipeId ?? []))];
  const costs = new Map((await getRecipes(db, actor, ids)).map((dish) => [dish.id, servingCents(dish)]));
  let cents = 0;
  for (const { recipeId, servings } of dishes) {
    const each = recipeId === null ? null : (costs.get(recipeId) ?? null);
    if (each === null) return missing("dish_not_costed");
    if (servings === null) return missing("servings_not_planned");
    cents += each * servings;
  }
  return filled(cents / guests, "recipe_costs");
}
