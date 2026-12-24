import { type SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import {
  costFigures,
  figuresOf,
  type figuresQuerySchema,
  type FigureKey,
  type FiguresReport,
  groupFigures,
  noFacts,
  notAllowed,
  ofTypes,
  salesFigures,
} from "../../../shared/analytics";
import { canSeePayments } from "../../../shared/visibility";
import type { DbLike } from "../../db/client";
import { forbidden } from "../../hono";
import { analyticsScope } from "../../policy";
import { ownLeads } from "../leads/leads";
import { bookingFacts, eventFacts } from "./facts";

// Whose leads a report about leads covers: everyone's, or a salesperson's own.
export function leadAccess(actor: Actor): { scope: FiguresReport["scope"]; leads?: SQL } {
  const scope = analyticsScope(actor);
  if (scope === "all") return { scope };
  if (scope !== "own") throw forbidden();
  return { scope, leads: ownLeads(actor.userId) };
}

// Which of the figures asked for this person may read, and over which leads. A
// salesperson reads the sales figures of their own leads: asking for any other
// is refused, never answered with an empty one. Someone who reads all of
// Analytics but not payments is told which figures they can't see.
export function figureAccess(actor: Actor, asked: readonly FigureKey[]): { scope: FiguresReport["scope"]; leads?: SQL; hidden: FigureKey[] } {
  const scope = analyticsScope(actor);
  if (scope === "all") {
    const hidden = canSeePayments(actor) ? [] : asked.filter((key) => costFigures.includes(key));
    if (asked.length && hidden.length === asked.length) throw forbidden();
    return { scope, hidden };
  }
  if (asked.some((key) => !salesFigures.includes(key))) throw forbidden();
  return { ...leadAccess(actor), hidden: [] };
}

// The reports about the company's clients, venues and sources: for people who
// read all of Analytics. `costs`: whether this one may see profit.
export function companyReportAccess(actor: Actor): { costs: boolean } {
  if (analyticsScope(actor) !== "all") throw forbidden();
  return { costs: canSeePayments(actor) };
}

export async function figuresReport(db: DbLike, actor: Actor, { from, to, figures: asked, types, by }: z.output<typeof figuresQuerySchema>): Promise<FiguresReport> {
  const access = figureAccess(actor, asked);
  const range = { from, to };
  const keys = asked.filter((key) => !access.hidden.includes(key));
  const [ofEvents, ofLeads] = await Promise.all([
    keys.some((key) => !salesFigures.includes(key)) ? eventFacts(db, range) : {},
    keys.some((key) => salesFigures.includes(key)) ? bookingFacts(db, range, access.leads) : {},
  ]);
  const facts = ofTypes({ ...noFacts, ...ofEvents, ...ofLeads }, types);
  const withHidden = (figures: FiguresReport["figures"]) => ({ ...figures, ...Object.fromEntries(access.hidden.map((key) => [key, notAllowed])) });
  return {
    from, to,
    scope: access.scope,
    figures: withHidden(figuresOf(facts, keys)),
    groups: by ? groupFigures(facts, keys, by, range).map((group) => ({ ...group, figures: withHidden(group.figures) })) : [],
  };
}
