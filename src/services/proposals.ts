import {
  checkProposalFiles,
  DOCX_TYPE,
  proposalDeleteResultSchema,
  proposalCopyChoicesSchema,
  createdProposalSchema,
  proposalDetailSchema,
  proposalEditLockSchema,
  proposalImportTicketSchema,
  proposalLibraryFileSchema,
  proposalSchema,
  proposalTemplateStatusSchema,
  proposalUploadCancelSchema,
  proposalUploadTicketSchema,
  type ProposalCreateInput,
  type ProposalInput,
  type ProposalUploadInput,
} from "../../shared/proposals";
import { LIST_PAGE } from "../../shared/list-pages";
import { at, query, request, requestPage } from "./core";
import { usageStep } from "../app/usage";
import { putToStorage } from "./attachments";
import { beoViewSchema } from "../../shared/beo";
import type { EventDrinksInput } from "../../shared/drinks";
import { proposalTemplateChoiceSchema } from "../../shared/document-template";
import { structuredCatalogSchema, structuredContextSchema, structuredDrinksSchema, structuredRentalsSchema, type RentalLine, type StructuredDocument } from "../../shared/structured-document";
import { proposalCatalogSchema, proposalMappingSchema, type ProposalMapping } from "../../shared/proposal-mapping";
import { contractSchema } from "../../shared/contracts";
import { appliedOptionSchema, proposalOptionEditorSchema, proposalOptionsSchema, type ProposalOptionApply, type ProposalOptionSave } from "../../shared/proposal-options";
import { signatureTicketSchema, type SignatureStartInput } from "../../shared/signatures";

// Proposals and their versions.
export const proposalsApi = {
  // The proposals of an event's lead.
  list: (eventId: string) =>
    request(proposalSchema.array(), `/api/proposals${query({ eventId })}`),
  listForLead: (leadId: string) =>
    request(proposalSchema.array(), `/api/proposals${query({ leadId })}`),
  get: (id: string) => request(proposalDetailSchema, at("proposals", id)),
  // The structured editor's document; a fresh one from the default template.
  structured: (id: string) => request(structuredContextSchema, at("proposals", id, "structured")),
  newStructured: (id: string, templateId?: string | null) =>
    request(structuredContextSchema, at("proposals", id, "structured/new"), "POST", templateId ? { templateId } : {}),
  // What New from template may start from.
  structuredTemplates: (id: string) => request(proposalTemplateChoiceSchema.array(), at("proposals", id, "structured/templates")),
  // The Add item / Add rental options, and Rentals with the menu
  // items' associated rentals brought in.
  structuredCatalog: (id: string) => request(structuredCatalogSchema, at("proposals", id, "structured/catalog")),
  // `guestCount`: for these guests, not the lead's (an option has its own).
  structuredRentals: (id: string, rentals: RentalLine[], recipeIds: string[], guestCount?: number | null) =>
    request(structuredRentalsSchema, at("proposals", id, "structured/rentals"), "POST", { rentals, recipeIds, guestCount }),
  // The Drinks section worked out for drinks not saved yet.
  structuredDrinks: (id: string, eventDrinks: EventDrinksInput, guestCount?: number | null) =>
    request(structuredDrinksSchema, at("proposals", id, "structured/drinks"), "POST", { eventDrinks, guestCount }),
  // The proposal's options, with one of them (the first when none is named)
  // compared with the current version. Every change of one answers the same.
  options: (id: string, optionId?: string | null) =>
    request(proposalOptionsSchema, `${at("proposals", id, "options")}${query({ option: optionId ?? undefined })}`),
  createOption: (id: string, input: { name: string; from?: string }) =>
    request(proposalOptionsSchema, at("proposals", id, "options"), "POST", input),
  option: (id: string, optionId: string) => request(proposalOptionEditorSchema, at("proposals", id, `options/${optionId}`)),
  saveOption: (id: string, optionId: string, input: ProposalOptionSave) =>
    request(proposalOptionsSchema, at("proposals", id, `options/${optionId}`), "PUT", input),
  applyOption: (id: string, optionId: string, input: ProposalOptionApply) =>
    request(appliedOptionSchema, at("proposals", id, `options/${optionId}/apply`), "POST", input),
  renameOption: (id: string, optionId: string, name: string) =>
    request(proposalOptionsSchema, at("proposals", id, `options/${optionId}/name`), "PUT", { name }),
  removeOption: (id: string, optionId: string) => request(proposalOptionsSchema, at("proposals", id, `options/${optionId}`), "DELETE"),
  restoreOption: (id: string, optionId: string) => request(proposalOptionsSchema, at("proposals", id, `options/${optionId}/restore`), "POST", {}),
  // The document editor's lock.
  editLock: (id: string, takeOver = false) =>
    request(proposalEditLockSchema, at("proposals", id, "edit-lock"), "POST", { takeOver }),
  releaseEditLock: (id: string) => request(proposalEditLockSchema, at("proposals", id, "edit-lock"), "DELETE"),
  // Archives it with its versions; Company settings › History restores it.
  remove: (id: string) => request(proposalDeleteResultSchema, at("proposals", id), "DELETE"),
  // Make it its event's Active proposal.
  activate: (id: string) => request(proposalDetailSchema, at("proposals", id, "activate"), "POST", {}),
  // One portion of the Proposals page's rows, the latest upload first.
  files: (cursor?: string) => requestPage(proposalLibraryFileSchema, `/api/proposals/files${query({ limit: String(LIST_PAGE.proposals), cursor })}`),
  // Whether the Admin has uploaded a proposal template.
  templateStatus: () => request(proposalTemplateStatusSchema, "/api/proposals/template"),
  mapping: (id: string) => request(proposalMappingSchema.nullable(), at("proposals", id, "mapping")),
  previousMapping: (id: string) => request(proposalMappingSchema.nullable(), at("proposals", id, "previous-mapping")),
  catalog: (id: string) => request(proposalCatalogSchema, at("proposals", id, "catalog")),
  // The same before a proposal exists (the bulk import's review).
  catalogAll: () => request(proposalCatalogSchema, "/api/proposals/catalog"),
  saveMapping: (id: string, input: ProposalMapping) => request(proposalMappingSchema, at("proposals", id, "mapping"), "PUT", input),
  // The event's BEO from this proposal.
  generateBeo: (id: string) => request(beoViewSchema, at("proposals", id, "beo"), "POST", {}),
  contracts: (eventId: string) => request(contractSchema.array(), `/api/proposals/event/${encodeURIComponent(eventId)}/contracts`),
  // The Create Proposal dialog: the templates to start from, and the proposals to
  // copy (the lead's own; with a search, other leads' too).
  templates: () => request(proposalTemplateChoiceSchema.array(), "/api/proposals/templates"),
  copyChoices: (leadId: string, q = "") => request(proposalCopyChoicesSchema, `/api/proposals/copy-choices${query({ leadId, q: q || undefined })}`),
  startImport: (leadId: string, file: { fileName: string; contentType: string; size: number }) =>
    request(proposalImportTicketSchema, "/api/proposals/imports", "POST", { leadId, file }),
  create: (input: ProposalCreateInput) =>
    request(createdProposalSchema, "/api/proposals", "POST", input).then((proposal) => {
      usageStep("proposal.created", { kind: "proposal", id: proposal.id });
      return proposal;
    }),
  update: (id: string, input: ProposalInput) =>
    request(proposalDetailSchema, at("proposals", id), "PUT", input),
  startUpload: (id: string, input: ProposalUploadInput) =>
    request(
      proposalUploadTicketSchema,
      at("proposals", id, "versions"),
      "POST",
      input,
    ),
  completeUpload: (id: string, versionId: string) =>
    request(
      proposalDetailSchema,
      `${at("proposals", id, "versions")}/${encodeURIComponent(versionId)}/complete`,
      "POST",
      {},
    ),
  // Sending the current version for signature: startSignature answers where its
  // PDF goes, sendSignature sends it.
  startSignature: (id: string, input: SignatureStartInput) =>
    request(signatureTicketSchema, at("proposals", id, "signatures"), "POST", input),
  sendSignature: (id: string, signatureId: string) =>
    request(proposalDetailSchema, `${at("proposals", id, "signatures")}/${encodeURIComponent(signatureId)}/send`, "POST", {}),
  // Removes a version whose files never reached storage.
  cancelUpload: (id: string, versionId: string) =>
    request(
      proposalUploadCancelSchema,
      `${at("proposals", id, "versions")}/${encodeURIComponent(versionId)}/cancel`,
      "POST",
      {},
    ),
};

// Checks the picked files, uploads the .docx and/or the PDF straight to storage
// with their signed URLs, then completes the version. A file that can't reach
// storage raises StorageUnreachableError and the pending version is
// removed, so no half-uploaded version is left.
export async function uploadProposalVersion(id: string, files: File[], document?: StructuredDocument) {
  const problem = checkProposalFiles(files);
  if (problem) throw new Error(problem);
  // A .docx, a PDF, or one of each.
  const docx = files.find((file) => file.type === DOCX_TYPE);
  const pdf = files.find((file) => file !== docx);
  const describe = (file: File) => ({
    fileName: file.name,
    contentType: file.type,
    size: file.size,
  });
  const ticket = await proposalsApi.startUpload(id, {
    ...(docx && { docx: describe(docx) }),
    ...(pdf && { pdf: describe(pdf) }),
    ...(document && { document }),
  });
  try {
    for (const upload of ticket.uploads)
      await putToStorage(upload.url, upload.headers, (upload.name === "docx" ? docx : pdf)!);
  } catch (error) {
    await proposalsApi.cancelUpload(id, ticket.versionId).catch(() => undefined);
    throw error;
  }
  return proposalsApi.completeUpload(id, ticket.versionId);
}

// Uploads the file a new proposal will start from; the import's id makes the
// proposal (create, `start`). Nothing is made until then.
export async function uploadProposalImport(leadId: string, file: File) {
  const { importId, upload } = await proposalsApi.startImport(leadId, { fileName: file.name, contentType: file.type, size: file.size });
  await putToStorage(upload.url, upload.headers, file);
  return importId;
}
