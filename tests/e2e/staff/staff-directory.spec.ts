import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import { browserDb } from "../database";
import { choose } from "../dropdown";
import { startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import * as s from "../../../worker/db/schema";
import { seedUsers } from "../../../worker/db/seed";
import { userDeliverySchema } from "../../../shared/users";
import { signedInUser } from "../auth-fixture";
import { addLocalDays, businessTimeToUtc, utcToBusinessTime } from "../../../shared/time";

// Staffing › Staff directory: Invite staff is the main button, Add
// without an account sits in its More menu, and Positions shows what someone is
// scheduled as when their profile has no positions.
const staffUser = seedUsers.find((user) => user.role === "staff")!;
const gala = "c4100000-0000-4000-8000-0000000000e1";
const today = utcToBusinessTime(new Date()).date;
const on = (time: string) => businessTimeToUtc(addLocalDays(today, 3), time);

test("Invite staff sends an invite from the directory; More holds Add without an account", async ({ page }) => {
  // Invitation delivery depends on Supabase mail, so the invite call is answered here.
  let sent: unknown = null;
  await page.route("**/api/admin/users", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: userDeliverySchema.parse({ ...signedInUser,
      id: "36000000-0000-4000-8000-000000000009", name: "new@example.com", email: "new@example.com",
      status: "pending", role: "staff", delivery: "invite" }) });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/#/staff");
  await expect(page.getByRole("button", { name: "Add staff without an account" })).toHaveCount(0);
  await page.getByRole("button", { name: "Invite staff" }).click();
  const drawer = page.getByRole("dialog", { name: "Invite staff" });
  await drawer.getByLabel("Email").fill("new@example.com");
  await drawer.getByLabel("Mobile number").fill("2025550199");
  await drawer.getByRole("button", { name: "Send invite" }).click();
  await expect(drawer.getByRole("status")).toHaveText("Invitation email sent. The account activates on first Google sign-in.");
  expect(sent).toMatchObject({ email: "new@example.com", role: "staff", mobile: "2025550199" });
  await page.keyboard.press("Escape");
  await choose(page.getByRole("combobox", { name: "More ways to add staff" }), "Add without an account");
  await expect(page.getByRole("dialog", { name: "Add staff without an account" })).toBeVisible();
  await page.keyboard.press("Escape");
  // 1280×800 with the page editor open: the header's buttons don't crowd.
  await startEditing(page);
  await expectNoCrowding(page.getByRole("button", { name: "Invite staff" }).locator(".."));
});

test("someone scheduled as a Server with no profile positions shows Server in Positions", async ({ page }) => {
  await browserDb(async (db) => {
    await db.update(s.users).set({ positions: [] }).where(eq(s.users.id, staffUser.id));
    await db.insert(s.events).values({ id: gala, title: "Fall gala", startsAt: on("17:00"), status: "closed" });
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
