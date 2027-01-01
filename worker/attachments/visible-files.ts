import { and, desc, eq, inArray, isNull, ne, not, notExists, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn, type PgTable, type PgView } from "drizzle-orm/pg-core";
import type { Actor } from "../../shared/access";
import type { AttachmentRecordType } from "../../shared/attachments";
import { isPhotoArea, photoAreaActions, photoAreas, type PhotoArea } from "../../shared/photos";
import { canSeePayments } from "../../shared/visibility";
import type { DbLike } from "../db/client";
import { allInventoryItems, attachments, beoAreas, clients, events, helpGuides, leads, recipes, roleNavHidden, sops, tasks, vendors, venues } from "../db/schema";
import { ApiError, notFound } from "../hono";
import { can } from "../policy";
import { visibleEvents } from "../records/events/events";
import { readableGuides } from "../records/home/help-guides";
import { visibleLeads } from "../records/leads/leads";
import { visibleClients } from "../records/sales/clients";
import { hasSalesperson } from "../records/sales/salespeople";
import { rowClosingPage } from "../records/settings/nav-visibility";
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
// loose file is everyone's who reads files. Inventory and Bar Inventory share an
// area, and what separates them is who the page is shown to (Company settings ›
// Navigation), so Bar Inventory's photos are closed to a role its page is.
const galleryPages: Partial<Record<PhotoArea, { heading: string; tab: string }>> = { bar: { heading: "inventory", tab: "bar" } };
const closingRow = (actor: Actor, area: PhotoArea) => {
  const page = galleryPages[area];
  return page && rowClosingPage(actor, page.heading, page.tab);
};
export async function mayOpenLoose(db: DbLike, actor: Actor, group: string): Promise<boolean> {
  if (!isPhotoArea(group)) return true;
  if (!can(actor, photoAreaActions[group].read)) return false;
  const closing = closingRow(actor, group);
  if (!closing) return true;
  const [row] = await db.select({ id: roleNavHidden.id }).from(roleNavHidden).where(closing).limit(1);
  return !row;
}
// The same in a query on `attachments`, one condition for each gallery that has one.
const looseFiles = (db: DbLike, actor: Actor) => photoAreas.map((area) => {
  const other = ne(attachments.group, area);
  if (!can(actor, photoAreaActions[area].read)) return other;
  const closing = closingRow(actor, area);
  return closing && or(other, notExists(db.select({ id: roleNavHidden.id }).from(roleNavHidden).where(closing)));
});

// In a query on `attachments`: the files this person may see. Each kind's
// records are looked up once for the query, not once per file.
export function visibleFiles(db: DbLike, actor: Actor): SQL {
  const among = ({ from, id }: Records, where: SQL | undefined) => inArray(attachments.recordId, db.select({ id }).from(from as PgTable).where(where));
  const invoice = eq(attachments.group, "invoice");
  return or(
    and(eq(attachments.recordType, "document"), ...looseFiles(db, actor)),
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
    if (!(await mayOpenLoose(db, actor, group))) throw notFound("Document");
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

// The same for many files at once, in one statement for each kind of record they
// were on: whether the person may open a file's record, may not, or it is gone
// for good.
type Parent = Pick<typeof attachments.$inferSelect, "recordType" | "recordId" | "group">;
export async function fileParents(db: DbLike, actor: Actor, files: Parent[]): Promise<(file: Parent) => "open" | "closed" | "gone"> {
  const states = new Map<string, "open" | "closed" | "gone">();
  const loose = new Map<string, boolean>();
  const kindOf = ({ recordType, group }: Parent) => `${recordType}:${isInvoice(recordType, group) ? "invoice" : ""}`;
  const asked = new Map<string, Parent[]>();
  for (const file of files) if (file.recordType !== "document") asked.set(kindOf(file), [...(asked.get(kindOf(file)) ?? []), file]);
  for (const group of new Set(files.filter((file) => file.recordType === "document").map((file) => file.group)))
    loose.set(group, await mayOpenLoose(db, actor, group));
  await Promise.all([...asked].map(async ([key, ofKind]) => {
    const { from, id, where } = records[ofKind[0].recordType as keyof typeof records];
    const open = isInvoice(ofKind[0].recordType, ofKind[0].group) ? invoiceEvents(actor) : where(actor);
    const ids = [...new Set(ofKind.map((file) => file.recordId))];
    for (const each of ids) states.set(`${key}:${each}`, "gone");
    const rows = await db.select({ id, open: open ? sql<boolean>`coalesce(${open}, false)` : sql<boolean>`true` })
      .from(from as PgTable).where(inArray(id, ids));
    for (const row of rows) states.set(`${key}:${row.id}`, row.open ? "open" : "closed");
  }));
  return (file) => file.recordType === "document"
    ? (loose.get(file.group) ? "open" : "closed")
    : states.get(`${kindOf(file)}:${file.recordId}`) ?? "closed";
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
