import type { Document, DocumentRow } from "../../../shared/documents";

type Made = Pick<Document, "id" | "name" | "recordId" | "protected" | "updatedAt"> & { docType: string; recordType: string; group?: string; proposalId?: string | null;
  versions: { id: string; number: number; fileName: string; size: number; contentType: string; createdAt: string; uploadedBy: string | null; uploaderName: string | null }[] };

// A made-up document as GET /api/documents lists it: its newest version, with no
// link. `url`: the link a list of the menus carries.
export const listRow = ({ versions, ...document }: Made, url: string | null = null) => ({
  group: "", proposalId: null, invoiceStatus: null, ...document,
  file: versions[0], madeBeo: false, url, urlsExpireAt: url && new Date(Date.now() + 300_000).toISOString(),
}) as DocumentRow;
// GET /api/documents/made with nothing made here.
export const nothingMade = { proposals: 0, beos: 0 };
