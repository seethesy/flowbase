import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Actor } from "../../../shared/access";
import type { OfflineBeos } from "../../../shared/offline-beos";
import type { PullList } from "../../../shared/pull-list";
import type { Bindings } from "../../bindings";
import type { Db } from "../../db/client";
import { beos, events } from "../../db/schema";
import { getEvents } from "../events/events";
import { pullListsOf } from "../events/pull-list";
import { beoViews } from "./beo";
import { getStructuredBeo } from "./beo-structured";

// The pull lists they may check lines off: the ones they are sent.
const checkedLists = ({ lists, can }: PullList) => (can.check ? lists.filter((each) => !each.hidden).map((each) => each.list) : []);

// The BEOs a person keeps on their device for reading with no signal, each as
// opening it would show it to them. Only their events' BEOs: one they may not
// open is left out, as a deleted one is. A BEO that was replaced is followed to
// the event's current one.
export async function offlineBeos(db: Db, actor: Actor, env: Partial<Bindings>, beoIds: string[], now = new Date()): Promise<OfflineBeos> {
  const chosen = await db.selectDistinct({ eventId: beos.eventId }).from(beos).where(inArray(beos.id, beoIds));
  const live = chosen.length
    ? await db.select({ eventId: beos.eventId }).from(beos).innerJoin(events, eq(events.id, beos.eventId))
        .where(and(inArray(beos.eventId, chosen.map((row) => row.eventId)), isNull(beos.archivedAt), isNull(events.archivedAt)))
        .orderBy(asc(events.startsAt), asc(events.id))
    : [];
  const eventById = await getEvents(db, actor, live.map((row) => row.eventId));
  const list = live.flatMap(({ eventId }) => eventById.get(eventId) ?? []);
  const eventIds = list.map((event) => event.id);
  const [views, pulls] = [await beoViews(db, actor, eventIds), await pullListsOf(db, actor, eventIds)];
  const answer: OfflineBeos = { syncedAt: now.toISOString(), beos: [] };
  for (const event of list)
    answer.beos.push({ event, beo: views.get(event.id)!, document: await getStructuredBeo(db, actor, env, event.id), checks: checkedLists(pulls.get(event.id)!) });
  return answer;
}
