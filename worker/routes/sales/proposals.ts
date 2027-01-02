import { Hono } from "hono";
import {
  proposalCreateSchema,
  proposalImportSchema,
  proposalInputSchema,
  proposalUploadSchema,
  proposalEditLockInputSchema,
} from "../../../shared/proposals";
import { proposalOptionApplySchema, proposalOptionCreateSchema, proposalOptionNameSchema, proposalOptionSaveSchema } from "../../../shared/proposal-options";
import { applyOption, createOption, getOptionEditor, getProposalOptions, renameOption, saveOption, setOptionArchived } from "../../records/sales/proposal-options";
import { releaseProposalEditLock, takeProposalEditLock } from "../../records/sales/proposal-edit-locks";
import { id as uuid } from "../../../shared/schema-primitives";
import { proposalMappingSchema } from "../../../shared/proposal-mapping";
import { getStructuredProposal, newStructuredProposal, structuredCatalog, structuredDrinks, structuredRentals, structuredTemplateChoices } from "../../records/sales/proposal-structured";
import { structuredDrinksInputSchema, structuredNewSchema, structuredRentalsInputSchema } from "../../../shared/structured-document";
import { recordAddendumSchema, signAddendumSchema } from "../../../shared/contracts";
import { requirePermission } from "../../auth";
import { salesProposals } from "../../fields";
import { salesDataset } from "../../records/sales/sales";
import { generateBeoFromProposal } from "../../records/beo/beo-from-proposal";
import {
  ApiError,
  idParam,
  pageRequest,
  parseBody,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import {
  cancelProposalUpload,
  completeProposalUpload,
  getProposal,
  listProposalFiles,
  proposalTemplateStatus,
  listProposals,
  startProposalUpload,
  updateProposal,
  activateProposal,
} from "../../records/sales/proposals";
import { proposalCopyChoices, startProposal, startProposalImport } from "../../records/sales/proposal-start";
import { proposalTemplateChoices } from "../../records/settings/document-templates";
import { getPreviousProposalMapping, getProposalCatalog, getProposalMapping, proposalCatalog, saveProposalMapping } from "../../records/sales/proposal-mapping";
import { listContracts, listEventContracts, listEventAddendums, recordAddendum, signAddendum } from "../../records/sales/contracts";
import { signatureStartSchema } from "../../../shared/signatures";
import { sendForSignature, startSignature } from "../../records/sales/signatures";
import { deleteRecord } from "../../records/settings/deletions";
import { proposalSendInputSchema, proposalSendPdfSchema } from "../../../shared/client-emails";
import { touches, unchanged } from "../../realtime";
import { proposalSend, sendProposal, startProposalSendPdf } from "../../records/sales/proposal-send";

// /api/proposals. Proposals on events the user can't open answer
// 404. Versions are created by uploading and are never changed or deleted: there is
// no route that edits or removes one; deleting the proposal
// archives them with it.
export function proposalRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const proposalId = (c: AppContext) => idParam(c, "Proposal");
  routes.get("/contracts/all", requirePermission("proposals.read"), async (c) =>
    sendPage(c, await record(c, (db, actor) => listContracts(db, actor, pageRequest(c)))),
  );
  const env = (c: AppContext) => c.env ?? {};
  // The Proposals page: every proposal the user can open, a page at a time.
  routes.get("/files", requirePermission("proposals.read"), async (c) =>
    sendPage(c, await record(c, (db, actor) => listProposalFiles(db, actor, pageRequest(c)))),
  );
  // What a proposal's lines can match, before the proposal exists.
  routes.get("/catalog", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db) => proposalCatalog(db))),
  );
  // Whether the proposal editor has a default template to start from.
  routes.get("/template", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db) => proposalTemplateStatus(db))),
  );

  routes.get("/event/:eventId/contracts", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => listEventContracts(db, actor, idParam(c, "Event", "eventId")))),
  );
  routes.get("/event/:eventId/addendums", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => listEventAddendums(db, actor, idParam(c, "Event", "eventId")))),
  );
  routes.post("/event/:eventId/addendums", requirePermission("addendums.record"), async (c) => {
    const input = await parseBody(c, recordAddendumSchema);
    return c.json(await record(c, (db, actor) => recordAddendum(db, actor, idParam(c, "Event", "eventId"), input)), 201);
  });
  routes.post("/event/:eventId/addendums/:addendumId/sign", requirePermission("addendums.record"), async (c) => {
    const input = await parseBody(c, signAddendumSchema);
    return c.json(await record(c, (db, actor) => signAddendum(db, actor, idParam(c, "Event", "eventId"), idParam(c, "Addendum", "addendumId"), input.signedAt)));
  });

  // A lead's proposals: GET /api/proposals?leadId=<id>, or ?eventId=<id> for
  // the proposals of an event's lead.
  routes.get("/", requirePermission("proposals.read"), async (c) => {
    const leadId = uuid.safeParse(c.req.query("leadId"));
    const eventId = uuid.safeParse(c.req.query("eventId"));
    // A custom card on all proposals reads the sales tracker's
    // proposal rows, which apply the viewer's scope (worker/fields.ts).
    if (!leadId.success && !eventId.success && c.get("card"))
      return c.json(salesProposals(await record(c, salesDataset)));
    if (!leadId.success && !eventId.success)
      throw new ApiError(400, "INVALID_REQUEST", "Choose a lead or an event.");
    return c.json(
      await record(c, (db, actor) => listProposals(db, actor, leadId.success ? { leadId: leadId.data } : { eventId: eventId.data! })),
    );
  });
  routes.post("/", requirePermission("proposals.write"), async (c) => {
    const input = await parseBody(c, proposalCreateSchema);
    return c.json(
      await record(c, (db, actor) => startProposal(db, actor, env(c), input)),
      201,
    );
  });
  // The Create Proposal dialog: the templates to start from, the proposals to
  // copy (?leadId=, ?q= searches other leads' too), and the upload of a file for a
  // proposal that isn't made yet.
  routes.get("/templates", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => proposalTemplateChoices(db, actor))),
  );
  routes.get("/copy-choices", requirePermission("proposals.write"), async (c) => {
    const leadId = uuid.safeParse(c.req.query("leadId"));
    if (!leadId.success) throw new ApiError(400, "INVALID_REQUEST", "Choose a lead.");
    const search = (c.req.query("q") ?? "").slice(0, 200);
    return c.json(await record(c, (db, actor) => proposalCopyChoices(db, actor, { leadId: leadId.data, search })));
  });
  routes.post("/imports", requirePermission("proposals.write"), async (c) => {
    const input = await parseBody(c, proposalImportSchema);
    return c.json(await record(c, (db, actor) => startProposalImport(db, actor, env(c), input)), 201);
  });
  routes.get("/:id", requirePermission("proposals.read"), async (c) => {
    const id = proposalId(c);
    return c.json(
      await record(c, (db, actor) => getProposal(db, actor, env(c), id)),
    );
  });
  routes.get("/:id/mapping", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => getProposalMapping(db, actor, proposalId(c)))),
  );
  routes.get("/:id/previous-mapping", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => getPreviousProposalMapping(db, actor, proposalId(c)))),
  );
  routes.get("/:id/catalog", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => getProposalCatalog(db, actor, proposalId(c)))),
  );
  routes.put("/:id/mapping", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalMappingSchema);
    return c.json(await record(c, (db, actor) => saveProposalMapping(db, actor, id, input)));
  });
  // The event's BEO from this proposal, once its lead has an event.
  routes.post("/:id/beo", requirePermission("events.write"), async (c) =>
    c.json(await record(c, (db, actor) => generateBeoFromProposal(db, actor, proposalId(c)))),
  );
  routes.put("/:id", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalInputSchema);
    return c.json(
      await record(c, (db, actor) => updateProposal(db, actor, env(c), id, input)),
    );
  });
  // The structured editor's document (current version), and a fresh
  // one from the default template (New from template; nothing is stored).
  routes.get("/:id/structured", requirePermission("proposals.read"), async (c) =>
    c.json(await record(c, (db, actor) => getStructuredProposal(db, actor, env(c), proposalId(c)))),
  );
  // A company or personal template to start from (structuredNewSchema), else the default.
  routes.post("/:id/structured/new", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, structuredNewSchema);
    return c.json(await record(c, (db, actor) => newStructuredProposal(db, actor, env(c), id, input.templateId)));
  });
  // What New from template may start from.
  routes.get("/:id/structured/templates", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => structuredTemplateChoices(db, actor, proposalId(c)))),
  );
  // The priced sections' search options, and Rentals with the menu
  // items' associated rentals brought in (nothing written).
  routes.get("/:id/structured/catalog", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => structuredCatalog(db, actor, proposalId(c)))),
  );
  routes.post("/:id/structured/rentals", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, structuredRentalsInputSchema);
    return c.json(await record(c, (db, actor) => structuredRentals(db, actor, id, input)));
  });
  // The Drinks section for drinks not saved yet.
  routes.post("/:id/structured/drinks", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, structuredDrinksInputSchema);
    return c.json(await record(c, (db, actor) => structuredDrinks(db, actor, id, input)));
  });
  // The document editor's lock (whoever may upload a version may edit).
  routes.post("/:id/edit-lock", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalEditLockInputSchema);
    return c.json(await record(c, (db, actor) => takeProposalEditLock(db, actor, id, input)));
  });
  routes.delete("/:id/edit-lock", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    return c.json(await record(c, (db, actor) => releaseProposalEditLock(db, actor, id)));
  });
  // Its options (shared/proposal-options.ts): what-if copies that stay off everything
  // else until one is applied. ?option= names the one to compare.
  const optionId = (c: AppContext) => idParam(c, "Option", "optionId");
  routes.get("/:id/options", requirePermission("proposals.read"), async (c) => {
    const shown = uuid.safeParse(c.req.query("option"));
    return c.json(await record(c, (db, actor) => getProposalOptions(db, actor, proposalId(c), shown.data)));
  });
  routes.post("/:id/options", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalOptionCreateSchema);
    return c.json(await record(c, (db, actor) => createOption(db, actor, id, input)), 201);
  });
  routes.get("/:id/options/:optionId", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => getOptionEditor(db, actor, env(c), proposalId(c), optionId(c)))),
  );
  routes.put("/:id/options/:optionId", requirePermission("proposals.write"), async (c) => {
    const [id, option] = [proposalId(c), optionId(c)];
    const input = await parseBody(c, proposalOptionSaveSchema);
    return c.json(await record(c, (db, actor) => saveOption(db, actor, id, option, input)));
  });
  routes.put("/:id/options/:optionId/name", requirePermission("proposals.write"), async (c) => {
    const [id, option] = [proposalId(c), optionId(c)];
    const { name } = await parseBody(c, proposalOptionNameSchema);
    return c.json(await record(c, (db, actor) => renameOption(db, actor, id, option, name)));
  });
  routes.delete("/:id/options/:optionId", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => setOptionArchived(db, actor, proposalId(c), optionId(c), true))),
  );
  routes.post("/:id/options/:optionId/restore", requirePermission("proposals.write"), async (c) =>
    c.json(await record(c, (db, actor) => setOptionArchived(db, actor, proposalId(c), optionId(c), false))),
  );
  routes.post("/:id/options/:optionId/apply", requirePermission("proposals.write"), async (c) => {
    const [id, option] = [proposalId(c), optionId(c)];
    const input = await parseBody(c, proposalOptionApplySchema);
    return c.json(await record(c, (db, actor) => applyOption(db, actor, env(c), id, option, input)));
  });
  // Delete archives the proposal with its versions (Company settings ›
  // Archived restores it). 403 for anyone but the Admin and the record's
  // salesperson; 409 with the reason for a signed or BEO'd one (non-Admin).
  routes.delete("/:id", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    return c.json(await record(c, (db, actor) => deleteRecord(db, actor, "proposal", id)));
  });
  // Make this proposal its event's Active one.
  routes.post("/:id/activate", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    return c.json(await record(c, (db, actor) => activateProposal(db, actor, c.env ?? {}, id)));
  });
  routes.post("/:id/versions", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalUploadSchema);
    return c.json(
      await record(c, (db, actor) =>
        startProposalUpload(db, actor, env(c), id, input),
      ),
      201,
    );
  });
  routes.post(
    "/:id/versions/:versionId/complete",
    requirePermission("proposals.write"),
    async (c) => {
      const id = proposalId(c);
      const versionId = idParam(c, "Proposal version", "versionId");
      return c.json(
        await record(c, (db, actor) =>
          completeProposalUpload(db, actor, env(c), id, versionId),
        ),
      );
    },
  );
  // Sending the current version for signature: the PDF to sign goes to storage
  // first, then DocuSign sends it to the client. Admin and Sales Manager only.
  routes.post("/:id/signatures", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, signatureStartSchema);
    return c.json(await record(c, (db, actor) => startSignature(db, actor, env(c), id, input)), 201);
  });
  routes.post("/:id/signatures/:signatureId/send", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const signatureId = idParam(c, "Signature request", "signatureId");
    return c.json(await record(c, (db, actor) => sendForSignature(db, actor, env(c), id, signatureId)));
  });
  // Send Proposal: the current version emailed to the client from the app.
  // What the dialog opens with, where a browser-made PDF goes first, and the send.
  routes.get("/:id/send", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    return c.json(await record(c, (db, actor) => proposalSend(db, actor, env(c), id)));
  });
  routes.post("/:id/send/pdf", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalSendPdfSchema);
    // A ticket changes nothing anyone else sees.
    unchanged(c);
    return c.json(await record(c, (db, actor) => startProposalSendPdf(db, actor, env(c), id, input)), 201);
  });
  routes.post("/:id/send", requirePermission("proposals.write"), async (c) => {
    const id = proposalId(c);
    const input = await parseBody(c, proposalSendInputSchema);
    return c.json(await record(c, (db, actor) => sendProposal(db, actor, env(c), id, input, (...areas) => touches(c, ...areas))));
  });
  // A pending version whose files never reached storage.
  routes.post(
    "/:id/versions/:versionId/cancel",
    requirePermission("proposals.write"),
    async (c) => {
      const id = proposalId(c);
      const versionId = idParam(c, "Proposal version", "versionId");
      return c.json(
        await record(c, (db, actor) =>
          cancelProposalUpload(db, actor, env(c), id, versionId),
        ),
      );
    },
  );
  return routes;
}
