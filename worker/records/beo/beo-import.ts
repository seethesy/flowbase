import { clientEventType } from "../../../shared/core-records";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import type { beoImportInputSchema, BeoImportResult } from "../../../shared/beo-import";
import type { Db, DbLike } from "../../db/client";
import { beoRunOfShow, beos, eventStatusHistory, events } from "../../db/schema";
import { ApiError, forbidden } from "../../hono";
import { can, eventScope } from "../../policy";
import { writeAudit } from "../../audit/log";
import { emitDomainEvent } from "../../jobs/queue";
import { eventSnapshot, instants, lockVisibleEvent } from "../events/events";
import { beoDeleteName, ensureBeoDraft, findBeo, moveBeoToDeleted, startBeoLog } from "./beo";
import { linkImportedClient } from "../leads/client-link";

type Input = z.output<typeof beoImportInputSchema>;

// Import BEO: the reviewed values of a Word or PDF BEO become the event's BEO,
// the event made first when the file is for one that isn't in Flowbase yet. The
// schedule is its run of show (switched on), the setup list its setup details
// and the rest its additional notes; event records are left as they are. An
// event has one BEO, so importing for one that has a BEO needs `replace`: the
// old one moves to Deleted records and the new one is made in one step, and if
// any of it fails nothing has changed. The file itself is stored in Documents by
// the browser once this answers.
export async function importBeo(db: Db, actor: Actor, input: Input): Promise<BeoImportResult> {
  if (!can(actor, "events.write")) throw forbidden();
  return db.transaction(async (tx) => {
    const eventId = input.newEvent ? await createImportedEvent(tx, actor, input.newEvent) : input.eventId!;
    // One import, creation or restore at a time per event.
    await lockVisibleEvent(tx, actor, eventId);
    const current = await findBeo(tx, eventId, true);
    if (current && !input.replace) {
      const name = await beoDeleteName(tx, actor, current.id);
      throw new ApiError(409, "BEO_EXISTS", `This event already has a BEO (${name}). Importing replaces it, and the current one moves to Deleted records.`, {
        current: { id: current.id, name },
      });
    }
    const replaced = current ? await moveBeoToDeleted(tx, actor, current) : null;
    await ensureBeoDraft(tx, actor.userId, eventId);
    const beo = (await findBeo(tx, eventId, true))!;
    await tx.update(beos).set({
      setupDetails: input.setupDetails,
      additionalNotes: input.additionalNotes,
      ...(input.runOfShow.length > 0 && { runOfShowMode: "on" as const }),
      updatedBy: actor.userId,
    }).where(eq(beos.id, beo.id));
    if (input.runOfShow.length) {
      // In place of the lines its template starts with.
      await tx.delete(beoRunOfShow).where(eq(beoRunOfShow.beoId, beo.id));
      await tx.insert(beoRunOfShow).values(input.runOfShow.map((row, index) => ({
        beoId: beo.id, eventId, time: row.time, cue: row.cue, owner: row.owner, notes: row.notes,
        sortOrder: index, createdBy: actor.userId, updatedBy: actor.userId,
      })));
    }
    // What was imported is how this BEO starts, not a change to it.
    await startBeoLog(tx, actor, eventId);
    await writeAudit(tx, actor, {
      entityType: "beo",
      entityId: beo.id,
      action: "create",
      before: null,
      after: {
        importedFrom: input.fileName,
        ...(replaced && { replacedBeoId: replaced.id }),
        setupDetails: input.setupDetails,
        additionalNotes: input.additionalNotes,
        runOfShowRows: input.runOfShow.length,
      },
    });
    return { eventId, beoId: beo.id, replaced };
  });
}

// The event a BEO file is for, from its summary. A BEO means the event was
// booked, so it starts Confirmed (the bulk import too); it has no lead.
// With a client read from the file it is linked or made; otherwise
// the client is linked on the event page afterwards (the client's name is in
// the imported notes).
async function createImportedEvent(tx: DbLike, actor: Actor, input: NonNullable<Input["newEvent"]>) {
  const [row] = await tx.insert(events).values({
    title: input.title,
    ...instants({ date: input.date, startTime: input.startTime, endTime: input.endTime }),
    address: input.address,
    // A BEO's event is a client event: an Internal type reads as none.
    eventType: clientEventType(input.eventType),
    guestCount: input.guestCount,
    // Someone who works only their own events owns what they import, so they
    // can open it.
    assignedSalespersonId: eventScope(actor) === "all" ? null : actor.userId,
    // Imported: never flagged Needs review, and its Source reads Imported.
    channel: "import",
    status: input.status,
    createdBy: actor.userId,
    updatedBy: actor.userId,
  }).returning({ id: events.id });
  await tx.insert(eventStatusHistory).values({
    eventId: row.id, fromStatus: null, toStatus: input.status, createdBy: actor.userId, updatedBy: actor.userId,
  });
  await writeAudit(tx, actor, { entityType: "event", entityId: row.id, action: "create", before: null,
    after: await eventSnapshot(tx, row.id) });
  await emitDomainEvent(tx, { name: "event.created", entityId: row.id });
  if (input.client) await linkImportedClient(tx, actor, { kind: "event", id: row.id }, input.client);
  return row.id;
}
