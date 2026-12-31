import { asc, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db, DbLike } from "../../db/client";
import { leads } from "../../db/schema";
import { audienceOf } from "../../notifications/audience";
import { deliverNow, type Recipient } from "../../notifications/fanout";
import { leadSalespeopleOf } from "../sales/salespeople";
import { leadTitle } from "./lead-columns";
import { counted } from "../../../shared/plural";

// New Inquiry Received. Run by the cron, right after its jobs, which are what
// turn the inquiries that came in into leads. createLead marks a lead from
// outside as waiting; those that came in together are told about in one notice,
// once a whole run has brought no other.

// Longer than one run's jobs take, shorter than the five minutes to the next
// run: a lead from the run before is quiet, one from this run isn't.
export const INQUIRY_QUIET_MS = 3 * 60_000;
// Inquiries that keep coming are told about after this long anyway.
export const INQUIRY_WAIT_MS = 15 * 60_000;
// How many inquiries one notice names.
const NAMED = 10;

const waitingLeads = (db: DbLike) => db.select({
  id: leads.id, name: leads.name, eventName: leads.eventName, source: leads.source, archivedAt: leads.archivedAt, since: leads.noticeWaitingSince,
}).from(leads).where(isNotNull(leads.noticeWaitingSince)).orderBy(asc(leads.noticeWaitingSince), asc(leads.id));
type WaitingLead = Awaited<ReturnType<typeof waitingLeads>>[number];

const isDue = (rows: WaitingLead[], now: Date) => {
  const age = (row: WaitingLead) => now.getTime() - row.since!.getTime();
  return rows.length > 0 && (age(rows.at(-1)!) >= INQUIRY_QUIET_MS || age(rows[0]) >= INQUIRY_WAIT_MS);
};

const nameOf = (lead: WaitingLead) => leadTitle(lead.eventName, lead.name);
function noticeOf(rows: WaitingLead[]): Omit<Recipient, "userId"> {
  if (rows.length === 1)
    return { title: `New inquiry: ${nameOf(rows[0])}`, body: `From ${rows[0].source}.`, link: `/leads/${rows[0].id}` };
  const named = rows.slice(0, NAMED).map((row) => `${nameOf(row)} (${row.source})`).join(", ");
  return {
    title: counted(rows.length, "new inquiry", "new inquiries"),
    body: rows.length > NAMED ? `${named} and ${rows.length - NAMED} more` : named,
    link: "/leads",
  };
}

// Returns how many inquiries were told about.
export async function sendInquiryNotices(db: Db, now = new Date()): Promise<number> {
  // Most runs find none: check without locks first.
  if (!isDue(await waitingLeads(db), now)) return 0;
  return db.transaction(async (tx) => {
    // A run at the same time waits here, then finds none waiting.
    const rows = await waitingLeads(tx).for("update");
    if (!isDue(rows, now)) return 0;
    // Telling people is no change to the lead: its last update stays.
    await tx.update(leads).set({ noticeWaitingSince: null, updatedAt: sql`${leads.updatedAt}` })
      .where(inArray(leads.id, rows.map((row) => row.id)));
    // One deleted or merged since is no news.
    const open = rows.filter((row) => !row.archivedAt);
    if (!open.length) return 0;
    const salespeople = await leadSalespeopleOf(tx, open.map((row) => row.id));
    const recipients = (await audienceOf(tx, "inquiry_received")).flatMap((userId) => {
      // Whoever it was assigned to by now has Lead Assigned for it.
      const others = open.filter((row) => !salespeople.get(row.id)?.some((person) => person.id === userId));
      return others.length ? [{ userId, ...noticeOf(others) }] : [];
    });
    await deliverNow(tx, "inquiry_received", `lead.inquiries_received:${open[0].id}`, recipients, now);
    return open.length;
  });
}
