import { and, desc, eq, inArray, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn, type PgTable, type PgView } from "drizzle-orm/pg-core";
import type { Actor } from "../../shared/access";
import type { AttachmentRecordType } from "../../shared/attachments";
import { isPhotoArea, photoAreaActions, type PhotoArea } from "../../shared/photos";
import { canSeePayments } from "../../shared/visibility";
import type { DbLike } from "../db/client";
import { allInventoryItems, attachments, beoAreas, clients, events, helpGuides, leads, recipes, sops, tasks, vendors, venues } from "../db/schema";
import { ApiError, notFound } from "../hono";
import { can } from "../policy";
import { visibleEvents } from "../records/events/events";
import { readableGuides } from "../records/home/help-guides";
import { visibleLeads } from "../records/leads/leads";
import { visibleClients } from "../records/sales/clients";
import { hasSalesperson } from "../records/sales/salespeople";
import { visibleTasks } from "../records/tasks/tasks";

// Who may see a file: whoever may open its record. This is the one rule, a
// condition for a whole query of files (visibleFiles), and the check of one
// record's files (requireVisibleParent) asks it about that record, so a list
// holds exactly the files that open one by one.
type Records = {
  // What a 404 calls the record.
  name: string;
  from: PgTable | PgView;
  id: AnyPgColumn;
  // The records the person may open; undefined: every one there is.
  where: (actor: Actor) => SQL | undefined;
};

// Every kind of record with files has its line here. `document` is a file
// without a record: its own rule is `mayOpenLoose`.
const records: Record<Exclude<AttachmentRecordType, "document">, Records> = {
  client: { name: "Client", from: clients, id: clients.id, where: visibleClients },
  lead: { name: "Lead", from: leads, id: leads.id, where: (actor) => and(isNull(leads.archivedAt), visibleLeads(actor)) },
  vendor: { name: "Vendor", from: vendors, id: vendors.id, where: () => undefined },
  venue: { name: "Venue", from: venues, id: venues.id, where: () => undefined },
  event: { name: "Event", from: events, id: events.id, where: visibleEvents },
  inventory_item: { name: "Item", from: allInventoryItems, id: allInventoryItems.id, where: () => undefined },
  recipe: { name: "Recipe", from: recipes, id: recipes.id, where: () => undefined },
  task: { name: "Task", from: tasks, id: tasks.id, where: (actor) => and(isNull(tasks.archivedAt), visibleTasks(actor)) },
  sop: { name: "SOP", from: sops, id: sops.id, where: () => isNull(sops.archivedAt) },
  // A setup or layout area's photos: anyone who can open the event.
  beo_area: {
    name: "Area", from: beoAreas, id: beoAreas.id,
    where: (actor) => and(isNull(beoAreas.archivedAt),
      sql`${beoAreas.eventId} in (select ${events.id} from ${events} where ${visibleEvents(actor) ?? sql`true`})`),
  },
  help_guide: { name: "Guide", from: helpGuides, id: helpGuides.id, where: (actor) => and(isNull(helpGuides.archivedAt), readableGuides(actor)) },
};

// An event's generated invoices: whoever records payments and sees that
// event's financials. The rule for the financials is asked about no event and
// about one of the person's own.
const isInvoice = (recordType: string, group: string) => recordType === "event" && group === "invoice";
function invoiceEvents(actor: Actor): SQL | undefined {
  if (!can(actor, "payments.record")) return sql`false`;
  if (canSeePayments(actor)) return visibleEvents(actor);
  if (!canSeePayments(actor, { assignedSalespersonId: actor.userId })) return sql`false`;
  return and(visibleEvents(actor), or(eq(events.assignedSalespersonId, actor.userId), hasSalesperson(actor.userId)));
}

// A photo uploaded straight to a gallery follows that gallery's area; any other
// loose file is everyone's who reads files.
const mayOpenLoose = (actor: Actor, group: string) => !isPhotoArea(group) || can(actor, photoAreaActions[group].read);

// In a query on `attachments`: the files this person may see. Each kind's
// records are looked up once for the query, not once per file.
export function visibleFiles(db: DbLike, actor: Actor): SQL {
  const among = ({ from, id }: Records, where: SQL | undefined) => inArray(attachments.recordId, db.select({ id }).from(from as PgTable).where(where));
  const invoice = eq(attachments.group, "invoice");
  const closed = (Object.keys(photoAreaActions) as PhotoArea[]).filter((area) => !mayOpenLoose(actor, area));
  return or(
    and(eq(attachments.recordType, "document"), closed.length ? not(inArray(attachments.group, closed)) : undefined),
    ...(Object.entries(records) as [AttachmentRecordType, Records][]).flatMap(([type, kind]) => {
      const ofKind = eq(attachments.recordType, type);
      if (type !== "event") return [and(ofKind, among(kind, kind.where(actor)))];
      return [and(ofKind, not(invoice), among(kind, kind.where(actor))), and(ofKind, invoice, among(kind, invoiceEvents(actor)))];
    }),
  )!;
}

// 404 unless the person may see this record's files of this group.
export async function requireVisibleParent(db: DbLike, actor: Actor, recordType: AttachmentRecordType, recordId: string, group = "") {
  if (recordType === "document") {
    if (!mayOpenLoose(actor, group)) throw notFound("Document");
    return;
  }
  const kind = records[recordType];
  const invoice = isInvoice(recordType, group);
  const [row] = await db.select({ id: kind.id }).from(kind.from as PgTable)
    .where(and(eq(kind.id, recordId), invoice ? invoiceEvents(actor) : kind.where(actor)));
  if (!row) throw notFound(invoice ? "Document" : kind.name);
}

// The same as a yes or no.
export async function maySeeFile(db: DbLike, actor: Actor, file: Pick<typeof attachments.$inferSelect, "recordType" | "recordId" | "group">) {
  try {
    await requireVisibleParent(db, actor, file.recordType as AttachmentRecordType, file.recordId, file.group);
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return false;
    throw error;
  }
}

// In a query on `attachments`: the newest uploaded version of its document. An
// older one may name a gallery the document has left, so a list asks who may see
// the newest. Of two versions with the same number, the later upload is it.
const newer = alias(attachments, "newer");
export const newestVersion = sql`not exists (select 1 from ${attachments} newer where ${newer.documentId} = ${attachments.documentId}
  and ${newer.status} = 'ready' and ${newer.archivedAt} is null
  and (${newer.versionNumber}, ${newer.createdAt}, ${newer.id}) > (${attachments.versionNumber}, ${attachments.createdAt}, ${attachments.id}))`;
// The same order for a document's versions, newest first.
export const versionOrder = [desc(attachments.versionNumber), desc(attachments.createdAt), desc(attachments.id)];
