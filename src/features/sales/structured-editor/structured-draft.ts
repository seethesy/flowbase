import { structuredDocumentSchema, type StructuredDocument } from "../../../../shared/structured-document";

// The structured editor's work kept on this device after each change
// (like the Word editor's local draft), per user, proposal and version ("new" for a
// fresh document). Storage can be full or blocked; then nothing is kept.
export type StructuredDraft = { savedAt: string; document: StructuredDocument };

export const structuredDraftKey = (userId: string, proposalId: string, versionId: string | null) =>
  `flowbase.structured-edit.${userId}.${proposalId}.${versionId ?? "new"}`;

export function readStructuredDraft(key: string): StructuredDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as { savedAt?: unknown; document?: unknown };
    const document = structuredDocumentSchema.safeParse(draft.document);
    return typeof draft.savedAt === "string" && document.success ? { savedAt: draft.savedAt, document: document.data } : null;
  } catch {
    return null;
  }
}

export function writeStructuredDraft(key: string, document: StructuredDocument, now = new Date()) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: now.toISOString(), document }));
    return true;
  } catch {
    return false;
  }
}

export function clearStructuredDraft(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* nothing kept */
  }
}
