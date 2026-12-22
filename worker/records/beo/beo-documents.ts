import { and, desc, eq, gt, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { DOWNLOAD_URL_SECONDS } from "../../../shared/attachments";
import type { beoSavedPdfSchema } from "../../../shared/beo";
import type { z } from "zod";
import { fileStorage } from "../../attachments/storage";
import type { Bindings } from "../../bindings";
import type { DbLike } from "../../db/client";
import { attachments, beos, jobs, type AttachmentVariant } from "../../db/schema";
import type { JobRegistry } from "../../jobs/queue";
import { renderSavedBeo } from "./beo-render";

// The BEO's PDF in Documents: one file per BEO that follows it. Every change
// asks for it to be made again once the edits have settled, and the new PDF
// takes the place of the old one. Everyone who may open the event can read the
// file, so it is drawn from what the least privileged of them may see: never a
// phone or email.

const RENDER = "beo.render";
export const BEO_PDF_SETTLE_MS = 2 * 60_000;

// One waiting render per BEO, put off by each further change.
export async function requestBeoPdf(tx: DbLike, beoId: string, now = new Date()) {
  const runAt = new Date(now.getTime() + BEO_PDF_SETTLE_MS);
  const waiting = await tx.update(jobs).set({ runAt, attempts: 0 })
    .where(and(eq(jobs.type, RENDER), eq(jobs.status, "pending"), sql`${jobs.payload}->>'beoId' = ${beoId}`, isNull(jobs.archivedAt)))
    .returning({ id: jobs.id });
  if (!waiting.length)
    await tx.insert(jobs).values({ type: RENDER, payload: { beoId }, idempotencyKey: `${RENDER}:${beoId}:${crypto.randomUUID()}`, runAt });
}

const isBeoFile = (eventId: string) => and(eq(attachments.documentId, eventId), eq(attachments.docType, "beo"));

// A deleted BEO's files go with it and come back with it: the time they were
// archived at says which were its own.
export async function setBeoPdfArchived(tx: DbLike, beo: { eventId: string; archivedAt: Date | null }, archivedAt: Date | null) {
  await tx.update(attachments).set({ archivedAt })
    .where(and(isBeoFile(beo.eventId), archivedAt ? isNull(attachments.archivedAt) : beo.archivedAt ? eq(attachments.archivedAt, beo.archivedAt) : undefined));
}

// Each event's BEO file, by event id, with a short-lived link.
export async function savedBeoPdfs(db: DbLike, env: Partial<Bindings>, eventIds: string[]): Promise<Map<string, z.infer<typeof beoSavedPdfSchema>>> {
  if (!eventIds.length) return new Map();
  const rows = await db.selectDistinctOn([attachments.documentId]).from(attachments)
    .where(and(inArray(attachments.documentId, eventIds), eq(attachments.docType, "beo"), eq(attachments.status, "ready"), isNull(attachments.archivedAt)))
    .orderBy(attachments.documentId, desc(attachments.versionNumber));
  return new Map(await Promise.all(rows.flatMap((row) => (row.documentId ? [{ ...row, documentId: row.documentId }] : [])).map(async (row) => {
    const variant = row.variants.find((one) => one.name === "original");
    let url: string | null = null;
    try {
      if (variant) url = await fileStorage(env).downloadUrl(variant.key, DOWNLOAD_URL_SECONDS, new Date());
    } catch { /* no storage binding: no link */ }
    return [row.documentId, { attachmentId: row.id, fileName: row.fileName, url }] as const;
  })));
}

// After the commit; a failed delete only leaves an unreachable file.
async function discard(env: Partial<Bindings>, keys: string[]) {
  if (!keys.length) return;
  try {
    await env.FILES?.delete(keys);
  } catch {
    // Left in the bucket.
  }
}

export function registerBeoDocuments(registry: JobRegistry) {
  registry.register(RENDER, async (job, { db, env }) => {
    if (!env?.FILES?.put) throw new Error("File storage is required to save BEO PDFs.");
    const beoId = String((job.payload as { beoId: string }).beoId);
    // Read and render without a lock: fonts, layout and the upload can take seconds.
    const [beo] = await db.select().from(beos).where(and(eq(beos.id, beoId), isNull(beos.archivedAt)));
    const rendered = beo && await renderSavedBeo(db, env, beo);
    if (!rendered) return;
    const key = `beo/${beo.eventId}/${beoId}/${job.id}.pdf`;
    await env.FILES.put(key, Uint8Array.from(rendered.bytes).buffer, { httpMetadata: { contentType: "application/pdf" } });
    const variants: AttachmentVariant[] = [{ name: "original", key, contentType: "application/pdf", size: rendered.bytes.length }];
    const unused = await db.transaction(async (tx) => {
      const [current] = await tx.select({ archivedAt: beos.archivedAt, updatedBy: beos.updatedBy }).from(beos).where(eq(beos.id, beoId)).for("update");
      // A later change's render that has already run holds newer content.
      const newer = await tx.select({ id: jobs.id }).from(jobs)
        .where(and(eq(jobs.type, RENDER), sql`${jobs.payload}->>'beoId' = ${beoId}`, gt(jobs.createdAt, job.createdAt), notInArray(jobs.status, ["pending", "failed"]))).limit(1);
      if (!current || current.archivedAt || newer.length) return [key];
      const [stored] = await tx.select({ variants: attachments.variants }).from(attachments).where(eq(attachments.id, beoId));
      const [last] = await tx.select({ versionNumber: attachments.versionNumber }).from(attachments)
        .where(eq(attachments.documentId, beo.eventId)).orderBy(desc(attachments.versionNumber)).limit(1);
      const file = { fileName: rendered.fileName, displayName: rendered.name, variants, updatedBy: current.updatedBy };
      await tx.insert(attachments).values({
        id: beoId, documentId: beo.eventId, recordType: "event", recordId: beo.eventId, group: "generated", docType: "beo",
        versionNumber: (last?.versionNumber ?? 0) + 1, protected: true, status: "ready", createdBy: current.updatedBy, ...file,
      }).onConflictDoUpdate({ target: attachments.id, set: { ...file, updatedAt: new Date() } });
      return (stored?.variants ?? []).map((variant) => variant.key).filter((old) => old !== key);
    });
    await discard(env, unused);
  });
}
