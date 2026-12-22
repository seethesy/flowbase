import {
  checkProposalFiles,
  DOCX_TYPE,
  proposalDeleteResultSchema,
  proposalDetailSchema,
  proposalEditLockSchema,
  proposalLibraryFileSchema,
  proposalSchema,
  proposalTemplateStatusSchema,
  proposalUploadCancelSchema,
  proposalUploadTicketSchema,
  type ProposalCreateInput,
  type ProposalInput,
  type ProposalImportStageInput,
  type ProposalStageChangeInput,
  type ProposalUploadInput,
  type ProposalSentInput,
} from "../../shared/proposals";
import { at, query, request } from "./core";
import { usageStep } from "../app/usage";
import { putToStorage } from "./attachments";
import { beoViewSchema } from "../../shared/beo";
import type { EventDrinksInput } from "../../shared/drinks";
import { proposalTemplateChoiceSchema } from "../../shared/document-template";
import { structuredCatalogSchema, structuredContextSchema, structuredDrinksSchema, structuredRentalsSchema, type RentalLine, type StructuredDocument } from "../../shared/structured-document";
import type { ProposalGenerateInput } from "../../shared/proposal-pricing";
import { proposalCatalogSchema, proposalMappingSchema, type ProposalMapping } from "../../shared/proposal-mapping";
import { contractSchema, addendumSchema, openAddendumSchema, type RecordContractInput } from "../../shared/contracts";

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
  structuredRentals: (id: string, rentals: RentalLine[], recipeIds: string[]) =>
    request(structuredRentalsSchema, at("proposals", id, "structured/rentals"), "POST", { rentals, recipeIds }),
  // The Drinks section worked out for drinks not saved yet.
  structuredDrinks: (id: string, eventDrinks: EventDrinksInput) =>
    request(structuredDrinksSchema, at("proposals", id, "structured/drinks"), "POST", { eventDrinks }),
  // The document editor's lock.
  editLock: (id: string, takeOver = false) =>
    request(proposalEditLockSchema, at("proposals", id, "edit-lock"), "POST", { takeOver }),
  releaseEditLock: (id: string) => request(proposalEditLockSchema, at("proposals", id, "edit-lock"), "DELETE"),
  // Archives it with its versions; Company settings › History restores it.
  remove: (id: string) => request(proposalDeleteResultSchema, at("proposals", id), "DELETE"),
  // Make it its event's Active proposal.
  activate: (id: string) => request(proposalDetailSchema, at("proposals", id, "activate"), "POST", {}),
  files: () => request(proposalLibraryFileSchema.array(), "/api/proposals/files"),
  // Whether the Admin has uploaded a proposal template.
  templateStatus: () => request(proposalTemplateStatusSchema, "/api/proposals/template"),
  mapping: (id: string) => request(proposalMappingSchema.nullable(), at("proposals", id, "mapping")),
  previousMapping: (id: string) => request(proposalMappingSchema.nullable(), at("proposals", id, "previous-mapping")),
  catalog: (id: string) => request(proposalCatalogSchema, at("proposals", id, "catalog")),
  // The same before a proposal exists (the bulk import's review).
  catalogAll: () => request(proposalCatalogSchema, "/api/proposals/catalog"),
  saveMapping: (id: string, input: ProposalMapping) => request(proposalMappingSchema, at("proposals", id, "mapping"), "PUT", input),
  // The event's BEO from this proposal (Closing or Closed).
  generateBeo: (id: string) => request(beoViewSchema, at("proposals", id, "beo"), "POST", {}),
  submit: (id: string) => request(proposalDetailSchema, at("proposals", id, "submit"), "POST", {}),
  recordSent: (id: string, input: ProposalSentInput) =>
    request(proposalDetailSchema, at("proposals", id, "sent"), "POST", input).then((proposal) => {
      usageStep("proposal.sent", { kind: "proposal", id });
      return proposal;
    }),
  contracts: (eventId: string) => request(contractSchema.array(), `/api/proposals/event/${encodeURIComponent(eventId)}/contracts`),
  recordContract: (id: string, input: RecordContractInput) => request(contractSchema, at("proposals", id, "contracts"), "POST", input),
  addendums: (eventId: string) => request(addendumSchema.array(), `/api/proposals/event/${encodeURIComponent(eventId)}/addendums`),
  openAddendums: () => request(openAddendumSchema.array(), "/api/proposals/addendums/open"),
  recordAddendum: (eventId: string, input: { proposalVersionId: string; changeIds: string[]; sentAt: string }) =>
    request(addendumSchema, `/api/proposals/event/${encodeURIComponent(eventId)}/addendums`, "POST", input),
  signAddendum: (eventId: string, id: string, signedAt: string) =>
    request(addendumSchema, `/api/proposals/event/${encodeURIComponent(eventId)}/addendums/${encodeURIComponent(id)}/sign`, "POST", { signedAt }),
  create: (input: ProposalCreateInput) =>
    request(proposalDetailSchema, "/api/proposals", "POST", input).then((proposal) => {
      usageStep("proposal.created", { kind: "proposal", id: proposal.id });
      return proposal;
    }),
  update: (id: string, input: ProposalInput) =>
    request(proposalDetailSchema, at("proposals", id), "PUT", input),
  // A new version from the template with these priced lines.
  generate: (id: string, input: ProposalGenerateInput) =>
    request(proposalDetailSchema, at("proposals", id, "generate"), "POST", input),
  changeStage: (id: string, input: ProposalStageChangeInput) =>
    request(proposalDetailSchema, at("proposals", id, "stage"), "POST", input),
  // Company settings › Imports sets an imported proposal's stage.
  importStage: (id: string, input: ProposalImportStageInput) =>
    request(proposalDetailSchema, at("proposals", id, "import-stage"), "POST", input),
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
