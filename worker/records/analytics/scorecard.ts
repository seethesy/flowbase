import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import { noFacts, type reportQuerySchema } from "../../../shared/analytics";
import { scorecardFigures, scorecardOf, scorecardReach, type Scorecard } from "../../../shared/scorecard";
import { businessToday } from "../../../shared/time";
import type { DbLike } from "../../db/client";
import { bookingFacts, eventFacts } from "./facts";
import { figureAccess } from "./figures";
import { readTargets } from "./targets";

// Overview's scorecard: the records its periods cover, read once, and the
// yearly targets. shared/scorecard.ts works every number out from them. It is
// the whole company's, so someone who reads only their own leads is refused.
export async function scorecard(db: DbLike, actor: Actor, { from, to, types }: z.output<typeof reportQuerySchema>, today = businessToday()): Promise<Scorecard> {
  const { hidden } = figureAccess(actor, scorecardFigures);
  const range = { from, to };
  const reach = scorecardReach(range, today);
  const [ofEvents, ofLeads, targets] = await Promise.all([eventFacts(db, reach), bookingFacts(db, reach), readTargets(db)]);
  return scorecardOf({
    range, today, types, targets,
    facts: { ...noFacts, ...ofEvents, ...ofLeads },
    hidden: scorecardFigures.filter((figure) => hidden.includes(figure)),
  });
}
