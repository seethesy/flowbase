import { Hono } from "hono";
import { draftLeadProposals, listProposals } from "../../records/sales/proposals";
import {
  leadAssignSchema,
  leadBulkAssignSchema,
  leadManualSchema,
  leadMergeSchema,
  leadUpdateSchema,
  leadStatusChangeSchema,
  leadWarningKindSchema,
} from "../../../shared/leads";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import {
  historyRoute,
  idParam,
  notFound,
  pageRequest,
  parseBody,
  queryParam,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  assignLead,
  bulkAssignLeads,
  changeLeadStatus,
  createManualLead,
  dismissLeadWarning,
  getLead,
  leadHistory,
  listLeads,
  listLeadBeos,
  listLeadOwners,
  leadStatusChanges,
  lostCompetitors,
  updateLead,
} from "../../records/leads/leads";
import { leadDashboard } from "../../records/leads/lead-dashboard";
import { assignedIds, leadAssignChange } from "../../../shared/leads";
import { touches } from "../../realtime";
import { clientEmailResendSchema } from "../../../shared/client-emails";
import { listLeadEmails, resendClientEmail } from "../../records/sales/client-emails";
import {
  dismissLeadDuplicate,
  linkDuplicateClient,
  listLeadDuplicates,
  mergeLeadDuplicate,
} from "../../records/leads/lead-duplicates";

// Leads API, mounted at /api/leads. Every route needs a signed-in
// user; leads the user can't see answer 404. POST / is manual entry; every
// other source (collector, webhook, import) goes through createLead directly.
// A lead is its own record; its event is made when it first reaches Closing or
// Closed, and the answer to that status change names it.
export function leadRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const flag = (c: AppContext, key: string) => c.req.query(key) === "true";

  routes.get("/", requirePermission("leads.read"), async (c) =>
    sendPage(
      c,
      await record(c, (db, actor) =>
        listLeads(db, actor, {
          status: queryParam(c, "status"),
          heading: queryParam(c, "heading") === "leads" ? "leads" : queryParam(c, "heading") === "sales" ? "sales" : undefined,
          source: queryParam(c, "source"),
          channel: queryParam(c, "channel"),
          assigned: queryParam(c, "assigned"),
          sort: queryParam(c, "sort"),
          direction: queryParam(c, "direction") === "asc" ? "asc" : "desc",
          needsReview: flag(c, "needsReview"),
          triage: flag(c, "triage"),
          search: queryParam(c, "search"),
        }, pageRequest(c)),
      ),
    ),
  );
  routes.post("/", requirePermission("leads.create"), async (c) => {
    const input = await parseBody(c, leadManualSchema);
    return c.json(
      await record(c, (db, actor) => createManualLead(db, actor, input)),
      201,
    );
  });
  // The selected leads' salespeople. Admin only.
  routes.post("/assign", requirePermission("leads.assign"), async (c) => {
    const input = await parseBody(c, leadBulkAssignSchema);
    return c.json(
      await record(c, (db, actor) =>
        bulkAssignLeads(db, actor, input.leadIds, leadAssignChange(input)),
      ),
    );
  });
  // Lead dashboard: ?from=&to= are New York dates; the last 30 days by
  // default.
  routes.get("/dashboard", requirePermission("leads.read"), async (c) =>
    c.json(
      await record(c, (db, actor) =>
        leadDashboard(db, actor, {
          from: queryParam(c, "from"),
          to: queryParam(c, "to"),
        }),
      ),
    ),
  );
  routes.get("/owners", requirePermission("leads.read"), async (c) =>
    c.json(await record(c, (db) => listLeadOwners(db))),
  );
  // The competitors lost leads name, offered when another is marked Lost.
  routes.get("/competitors", requirePermission("leads.update"), async (c) =>
    c.json(await record(c, (db) => lostCompetitors(db))),
  );
  // Possible duplicates: the queue, merge into the kept lead, dismiss.
  routes.get("/duplicates", requirePermission("leads.read"), async (c) =>
    sendPage(
      c,
      await record(c, (db, actor) =>
        listLeadDuplicates(db, actor, pageRequest(c)),
      ),
    ),
  );
  routes.post(
    "/duplicates/:id/merge",
    requirePermission("leads.merge"),
    async (c) => {
      const id = idParam(c, "Duplicate");
      const input = await parseBody(c, leadMergeSchema);
      return c.json(
        await record(c, async (db, actor) =>
          getLead(
            db,
            actor,
            await mergeLeadDuplicate(db, actor, id, input.keepLeadId, (...areas) => touches(c, ...areas)),
          ),
        ),
      );
    },
  );
  // A client match links that client to the record.
  routes.post(
    "/duplicates/:id/link-client",
    requirePermission("leads.merge"),
    async (c) => {
      const id = idParam(c, "Duplicate");
      return c.json(await record(c, async (db, actor) => getLead(db, actor, await linkDuplicateClient(db, actor, id))));
    },
  );
  routes.post(
    "/duplicates/:id/dismiss",
    requirePermission("leads.merge"),
    async (c) => {
      const id = idParam(c, "Duplicate");
      await record(c, (db, actor) => dismissLeadDuplicate(db, actor, id));
      return c.body(null, 204);
    },
  );
  routes.get("/:id", requirePermission("leads.read"), async (c) => {
    const id = idParam(c, "Lead");
    return c.json(await record(c, (db, actor) => getLead(db, actor, id)));
  });
  routes.put("/:id", requirePermission("leads.update"), async (c) => {
    const id = idParam(c, "Lead");
    const input = await parseBody(c, leadUpdateSchema);
    return c.json(await record(c, async (db, actor) => {
      const lead = await updateLead(db, actor, id, input, (...areas) => touches(c, ...areas));
      // A guest-count change reaches the Active proposal's Drinks lines.
      await draftLeadProposals(db, c.env ?? {}, id);
      return lead;
    }));
  });
  // Dismiss one of the record's warnings for everyone; whoever may
  // update the lead may dismiss.
  routes.post("/:id/warnings/:kind/dismiss", requirePermission("leads.update"), async (c) => {
    const id = idParam(c, "Lead");
    const kind = leadWarningKindSchema.safeParse(c.req.param("kind"));
    if (!kind.success) throw notFound("Warning");
    return c.json(await record(c, (db, actor) => dismissLeadWarning(db, actor, id, kind.data)));
  });
  // Lead history: read-only for anyone who can see the lead.
  historyRoute(routes, record, { path: "/:id", what: "Lead", guard: requirePermission("leads.read"), read: leadHistory });
  routes.post("/:id/assign", requirePermission("leads.assign"), async (c) => {
    const id = idParam(c, "Lead");
    const input = await parseBody(c, leadAssignSchema);
    return c.json(
      await record(c, (db, actor) =>
        assignLead(db, actor, id, assignedIds(input)),
      ),
    );
  });
  routes.post("/:id/status", requirePermission("leads.update"), async (c) => {
    const id = idParam(c, "Lead");
    const input = await parseBody(c, leadStatusChangeSchema);
    return c.json(
      await record(c, async (db, actor) => {
        const lead = await changeLeadStatus(db, actor, id, input);
        // The proposal started at P Creation gets its draft now.
        if (lead.status === "p_creation") await draftLeadProposals(db, c.env ?? {}, lead.id);
        return lead;
      }),
    );
  });
  // The lead's proposals, oldest first.
  routes.get("/:id/proposals", requirePermission("proposals.read"), async (c) => {
    const id = idParam(c, "Lead");
    return c.json(await record(c, (db, actor) => listProposals(db, actor, { leadId: id })));
  });
  // The lead's status changes, newest first.
  routes.get("/:id/status-changes", requirePermission("leads.read"), async (c) => {
    const id = idParam(c, "Lead");
    return sendPage(c, await record(c, (db, actor) => leadStatusChanges(db, actor, id, pageRequest(c))));
  });
  // The emails the app sent this lead's client, newest first, and Fix and
  // resend for one that bounced or failed.
  routes.get("/:id/emails", requirePermission("leads.read"), async (c) => {
    const id = idParam(c, "Lead");
    return c.json(await record(c, (db, actor) => listLeadEmails(db, actor, id)));
  });
  routes.post("/:id/emails/:emailId/resend", requirePermission("leads.update"), async (c) => {
    const id = idParam(c, "Lead");
    const emailId = idParam(c, "Email", "emailId");
    const input = await parseBody(c, clientEmailResendSchema);
    touches(c, "communications");
    return c.json(
      await record(c, (db, actor) => resendClientEmail(db, c.env ?? {}, actor, id, emailId, input, (...areas) => touches(c, ...areas))),
      201,
    );
  });
  routes.get("/:id/beos", requirePermission("leads.read"), async (c) => {
    const id = idParam(c, "Lead");
    return c.json(await record(c, (db, actor) => listLeadBeos(db, actor, id)));
  });
  return routes;
}
