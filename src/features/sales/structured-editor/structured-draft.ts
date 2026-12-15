import { structuredDocumentSchema, type StructuredDocument } from "../../../../shared/structured-document";

// FLOW-517: the structured editor's work kept on this device after each change
// (as FLOW-401's local draft), per user, proposal and version ("new" for a
// fresh document). Storage can be full or blocked; then nothing is kept.
export type StructuredDraft = { savedAt: string; document: StructuredDocument };

export const structuredDraftKey = (userId: string, proposalId: string, versionId: string | null) =>
  `flowbase.structured-edit.${userId}.${proposalId}.${versionId ?? "new"}`;

export function readStructuredDraft(key: string): StructuredDraft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const draft = JSON.parse(raw) as { savedAt?: unknown; document?: unknown };
    const document = structuredDocumentSchema.safeParse(withoutBlankLines(draft.document));
    return typeof draft.savedAt === "string" && document.success ? { savedAt: draft.savedAt, document: document.data } : null;
  } catch {
    return null;
  }
}

// FLOW-838: a custom section line just added (no name, no amount) is left
// out, so it doesn't make the rest of the draft unreadable.
function withoutBlankLines(document: unknown) {
  const sections = (document as { customSections?: unknown } | null)?.customSections;
  if (!Array.isArray(sections)) return document;
  const blank = (line: unknown) => {
    const { name, amountCents } = (line ?? {}) as { name?: unknown; amountCents?: unknown };
    return typeof name === "string" && !name.trim() && (amountCents === null || amountCents === undefined);
  };
  return {
    ...(document as object),
    customSections: sections.map((section: unknown) => {
      const lines = (section as { lines?: unknown } | null)?.lines;
      return Array.isArray(lines) ? { ...(section as object), lines: lines.filter((line: unknown) => !blank(line)) } : section;
    }),
  };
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
