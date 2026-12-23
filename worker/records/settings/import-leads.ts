import type { z } from "zod";
import type { Actor } from "../../../shared/access";
import type { importLeadInputSchema } from "../../../shared/import-file-match";
import type { Db } from "../../db/client";
import { forbidden } from "../../hono";
import { can } from "../../policy";
import { linkImportedClient } from "../leads/client-link";
import { insertImportedLead } from "../leads/leads";
import { syncLeadEvent } from "../leads/lead-event";
import { hasEventAt } from "../../../shared/leads";

// "Create new lead" in the bulk proposal import: the lead a past proposal file
// is for, from what the file says, in the status chosen for it, with its client
// linked (one contact matches its email or phone) or made from it. Audited as
// any new lead and client are. The proposal and its version are added
// afterwards through the usual proposal routes.
export async function createImportedLead(db: Db, actor: Actor, input: z.output<typeof importLeadInputSchema>) {
  if (!can(actor, "imports.run")) throw forbidden();
  return db.transaction(async (tx) => {
    const leadId = await insertImportedLead(tx, actor, {
      eventName: input.title,
      eventDate: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      guestCount: input.guestCount,
      location: input.address,
      eventType: input.eventType,
      status: input.status,
    });
    const client = await linkImportedClient(tx, actor, { kind: "lead", id: leadId }, input.client);
    // A lead imported at Closing or Closed has its event from the start.
    if (hasEventAt(input.status)) await syncLeadEvent(tx, leadId, { to: input.status, actor });
    return { leadId, ...client };
  });
}
