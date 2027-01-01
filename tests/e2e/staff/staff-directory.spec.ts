import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › Directory: Positions shows what someone is scheduled as when their
// profile has no positions.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const gala = "c4100000-0000-4000-8000-0000000000e1";
const today = utcToBusinessTime(new Date()).date;
const on = (time: string) => businessTimeToUtc(addLocalDays(today, 3), time);

test("someone scheduled as a Server with no profile positions shows Server in Positions", async ({ page }) => {
  await browserDb(async (db) => {
    await db.update(s.users).set({ positions: [] }).where(eq(s.users.id, staffUser.id));
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on("17:00"), status: "preparation" });
    const [shift] = await db.insert(s.eventShifts).values({ eventId: gala, kind: "event_day", startsAt: on("16:00"), endsAt: on("23:00") })
      .returning({ id: s.eventShifts.id });
    await db.insert(s.eventStaffSlots).values({ shiftId: shift.id, position: "Server", department: "service", assigneeId: staffUser.id,
      notifiedAssigneeId: staffUser.id, notifiedDetail: { date: addLocalDays(today, 3), position: "Server", time: "4PM–11PM", eventTitle: "Fall gala" } });
  });
  await page.goto("/#/staff");
  await page.getByPlaceholder("Search name or email…").fill(staffUser.name);
  const row = page.getByRole("row", { name: staffUser.name });
  await expect(row.locator(".staff-position-chips")).toHaveText("Server");
});
