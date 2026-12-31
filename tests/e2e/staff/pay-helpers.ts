import { and, eq } from "drizzle-orm";
import type { Page } from "@playwright/test";
import { browserDb } from "../database";
import { businessDay } from "../business-day";
import { signedInUser } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { askForEventHours, confirmCard } from "../../../worker/records/staff/event-hours";
import { savePositionPay } from "../../../worker/records/staff/pay-rates";
import { savePaySchedule } from "../../../worker/records/staff/pay-schedule";
import { saveStaffHours } from "../../../worker/records/staff/staff-hours";
import type { Actor } from "../../../shared/access";
import type { EventHoursLine } from "../../../shared/event-hours";

// What the Compensation specs start from, written by the Worker's own code:
// pay periods of two weeks around today, rates, hours and an event whose staff
// are asked for theirs. Names and amounts are invented.

export const day = businessDay();
// The pay period that ended a week ago, and the one today is in.
export const lastPeriod = day.date(-20);
export const thisPeriod = day.date(-6);
export const admin: Actor = { userId: signedInUser.id, role: "admin" };
const userOf = (role: Actor["role"]) => seedUsers.find((user) => user.role === role)!;
export const server = userOf("staff");
export const helper = userOf("kitchen_staff");
export const salesManager = userOf("sales_manager");
export const technical = userOf("technical");

export const card = (page: Page, name: string) => page.locator("section.panel").filter({ has: page.getByRole("heading", { name, exact: true }) });
// The answer to a change the page sends.
export const saved = (page: Page, path: RegExp, method = "POST") =>
  page.waitForResponse((response) => path.test(new URL(response.url()).pathname) && response.request().method() === method && response.ok());

export const seedPaySchedule = () => browserDb((db) => savePaySchedule(db, admin, { firstDay: lastPeriod, dueDays: 2, paycheckDays: 5 }));

export const positionId = (label: string) => browserDb(async (db) => {
  const [row] = await db.select({ id: s.listValues.id }).from(s.listValues).where(and(eq(s.listValues.listKey, "staff_position"), eq(s.listValues.label, label)));
  return row.id;
});
export const seedRate = async (label: string, rateCents: number) => {
  const id = await positionId(label);
  await browserDb((db) => savePositionPay(db, admin, id, { rateCents }));
};

// Approved hours of someone's, as an Admin adds them.
type Worked = { date: string; start: string; end: string; position?: string };
export async function seedHours(userId: string, rows: Worked[]) {
  const add = await Promise.all(rows.map(async ({ position = "Server", ...row }) => ({ ...row, positionId: await positionId(position), eventId: null })));
  await browserDb((db) => saveStaffHours(db, admin, { userId, name: "", add, change: [], remove: [] }));
}

// Yesterday's Harbor gala, 2:00 PM to 11:00 PM, over and finished, with people on
// it who are now asked for their hours.
export const harborGala = "c4100000-0000-4000-8000-0000000000e1";
export const seedWorkedEvent = (staff: { userId: string; position: string }[]) => browserDb(async (db) => {
  const times = { startsAt: day.at("14:00", -1), endsAt: day.at("23:00", -1) };
  await db.insert(s.events).values({ id: harborGala, title: "Harbor gala", status: "finished", ...times });
  const [shift] = await db.insert(s.eventShifts).values({ eventId: harborGala, kind: "event_day", ...times }).returning({ id: s.eventShifts.id });
  await db.insert(s.eventStaffSlots).values(staff.map(({ userId, position }, sortOrder) => (
    { shiftId: shift.id, position, department: "service" as const, assigneeId: userId, sortOrder })));
  await askForEventHours(db);
});
// Someone confirms their hours for it.
export async function confirmHours(who: { id: string; role: Actor["role"] }, line: Pick<EventHoursLine, "start" | "end" | "position">) {
  const position = await positionId(line.position);
  await browserDb(async (db) => {
    const [asked] = await db.select({ id: s.eventHours.id }).from(s.eventHours).where(and(eq(s.eventHours.eventId, harborGala), eq(s.eventHours.userId, who.id)));
    await confirmCard(db, { userId: who.id, role: who.role }, asked.id, [{ date: day.date(-1), ...line, positionId: position }]);
  });
}
