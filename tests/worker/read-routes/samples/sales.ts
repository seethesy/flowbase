import type { InvoiceContent } from "../../../../shared/invoices";
import type { ProposalMapping } from "../../../../shared/proposal-mapping";
import { optionLinesOf } from "../../../../shared/proposal-options";
import type { ProposalPricing } from "../../../../shared/proposal-pricing";
import type { SignatureFields, SignatureHistory } from "../../../../shared/signatures";
import { templateContentSchema } from "../../../../shared/document-template";
import type { ProposalFile } from "../../../../worker/db/schema";
import { madeUpDocument } from "../documents";
import { list, madeUpId, type Samples } from "../stand-in-db";

const lead = `leadId=${madeUpId(0)}`, event = `eventId=${madeUpId(0)}`;
const file = (index: number): ProposalFile => ({ key: `made-up/${index}.pdf`, fileName: `File ${index}.pdf`, contentType: "application/pdf", size: 1000 });
const mapping = (_: number, rows: number): ProposalMapping => ({
  versionId: madeUpId(0), totalCents: 1000, fields: {}, timeline: [], charges: [], paymentSchedule: [], unextractedBlockIds: [],
  lines: list(rows, (n) => ({ id: `line-${n}`, kind: "menu" as const, section: "", name: `Dish ${n}`, notes: "", quantity: 1, sourceBlockId: null, catalogId: madeUpId(n), notTracked: false })),
  staffing: list(rows, (n) => ({ position: `Position ${n}`, count: 1, notes: "", sourceBlockId: null })),
});
const template = () => templateContentSchema.parse({ blocks: [{ id: "break", kind: "page_break" }] });

export default {
  values: {
    "proposal_versions.docx": file,
    "proposal_versions.pdf": file,
    "proposal_versions.pricing": (_, rows): ProposalPricing => ({
      lines: list(rows, (n) => ({ id: `line-${n}`, kind: "menu" as const, section: "", name: `Dish ${n}`, notes: "", quantity: 1, unitPriceCents: 100 })),
      percentRows: [], subtotalCents: 1000, totalCents: 1000,
    }),
    "proposal_versions.document": (_, rows) => madeUpDocument(rows, "proposal"),
    "proposal_options.lines": (_, rows) => optionLinesOf(madeUpDocument(rows, "proposal"), []),
    "proposal_mappings.data": mapping,
    "proposal_version_mappings.data": mapping,
    "signature_requests.file": file,
    "signature_requests.fields": (): SignatureFields => ({ signature: { page: 1, x: 1, y: 1 }, date: { page: 1, x: 1, y: 1 } }),
    "signature_requests.history": (_, rows): SignatureHistory => list(rows, () => ({ status: "sent" as const, at: "2026-06-01T12:00:00.000Z" })),
    "client_emails.attachments": (_, rows) => list(rows, file),
    "document_templates.draft": template,
    "document_template_versions.content": template,
    "invoices.content": (_, rows): InvoiceContent => ({ lines: list(rows, (n) => ({ id: `line-${n}`, section: "", description: `Line ${n}`, amountCents: 100 })), adjustments: [], paymentText: "" }),
    "invoices.template": template,
    "invoices.company": () => ({ name: "Example Catering", address: "", logo: null }),
  },
  routes: {
    "/api/communications": { queries: [lead, event, `clientId=${madeUpId(0)}`] },
    "/api/email-templates/fill": { queries: [event, lead, `influencerId=${madeUpId(0)}`] },
    "/api/proposals": { queries: [lead, event, "fields=title&take=10"] },
    "/api/proposals/copy-choices": { queries: [lead, `${lead}&q=wedding`] },
    "/api/sales": { queries: ["kind=lead", "kind=client", "kind=event"] },
  },
} satisfies Samples;
