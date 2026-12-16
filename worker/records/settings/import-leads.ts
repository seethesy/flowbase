import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import type { importLeadInputSchema } from "../../../shared/import-file-match";
import type { Db } from "../../db/client";
import { forbidden } from "../../hono";
import { can } from "../../policy";
import { clientEventType, eventInputSchema } from "../../../shared/core-records";
import { insertEvent } from "../events/events";
import { linkImportedClient } from "../leads/client-link";

// "Create new lead" in the bulk proposal import: the record a past
// proposal file is for, from what the file says, with its client linked (one
// contact matches its email or phone) or made from it. Audited as any new
// record and client are. The proposal and its version are added afterwards
// through the usual proposal routes.
export async function createImportedLead(db: Db, actor: Actor, input: z.output<typeof importLeadInputSchema>) {
  if (!can(actor, "imports.run")) throw forbidden();
  return db.transaction(async (tx) => {
    const eventId = await insertEvent(tx, actor, eventInputSchema.parse({
      title: input.title,
      date: input.date,
      // A file with no start time keeps noon, and says so beside the times.
      startTime: input.startTime ?? "12:00",
      endTime: input.endTime,
      ...(input.startTime ? {} : { timeNote: "Start time not in the imported file" }),
      guestCount: input.guestCount,
      address: input.address,
      eventType: clientEventType(input.eventType),
      status: input.status,
    }), "import");
    const client = await linkImportedClient(tx, actor, eventId, input.client);
    return { eventId, ...client };
  });
}
