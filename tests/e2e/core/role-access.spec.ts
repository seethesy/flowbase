import { databaseTest as test, expect, mockBrowserAuth } from "../auth-fixture";
import { browserDb, seedRecords } from "../database";
import { emptyNavHidden } from "../../../shared/nav-visibility";
import { saveNavHidden } from "../../../worker/records/settings/nav-visibility";
import { fallGala, juniper } from "../fixtures";
import { expectNoCrowding } from "../no-crowding";
import { seedUsers } from "../../../worker/db/seed";

// A page a role may open but has nothing on says so. a
// record the role can't open is a short no-access page with Back and the
// request reference in a small grey line. Staff can't read leads or clients.
// Both screens only show to a role that can't edit the page, so the
// 1280×800 check runs with the editor closed (an Admin in live edit sees
// every part).
const staff = () => seedUsers.find((user) => user.role === "staff")!;

test("as Staff, Sales › Overview says Nothing here for your role, with a link to the dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockBrowserAuth(page, { userId: staff().id });
  await page.goto("/#/sales/overview");
  const empty = page.getByTestId("nothing-for-role");
  await expect(empty.getByRole("heading", { name: "Nothing here for your role" })).toBeVisible();
  await expectNoCrowding(empty);
  await empty.getByRole("link", { name: "Go to my dashboard" }).click();
  await expect(page).toHaveURL(/#\/$/);
});

test("a heading whose tabs are all hidden for Staff isn't in Staff's sidebar", async ({ page }) => {
  // Time Tracking is the only Sales tab Staff may open; the Admin hides it.
  const admin = seedUsers.find((user) => user.role === "admin")!;
  await browserDb((db) => saveNavHidden(db, { userId: admin.id, role: admin.role }, { ...emptyNavHidden(), staff: ["sales.time-tracking"] }));
  await mockBrowserAuth(page, { userId: staff().id });
  await page.goto("/#/");
  const sidebar = page.getByRole("navigation", { name: "Main" });
  await expect(sidebar.getByRole("link", { name: "Events", exact: true })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Sales", exact: true })).toHaveCount(0);
});

test("as Staff, a client page is the no-access page with Back and the reference in grey", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const client = juniper();
  await seedRecords({ clients: [client] });
  await mockBrowserAuth(page, { userId: staff().id });
  await page.goto(`/#/clients/${client.id}`);
  const panel = page.getByTestId("no-access");
  await expect(panel.getByRole("heading", { name: "You can't open this client" })).toBeVisible();
  await expect(panel.getByText("Ask an Admin if you need it.")).toBeVisible();
  await expect(panel.getByText(/^Reference [0-9a-f-]{36}$/)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expectNoCrowding(panel);
  await panel.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/sales\/network/);
});

test("as Staff, an event that isn't theirs is the no-access page on the event and on Operations", async ({ page }) => {
  const event = fallGala();
  await seedRecords({ clients: [juniper()], events: [event] });
  await mockBrowserAuth(page, { userId: staff().id });
  for (const path of [`/events/${event.id}`, `/events/${event.id}/operations`]) {
    await page.goto(`/#${path}`);
    const panel = page.getByTestId("no-access");
    await expect(panel.getByRole("heading", { name: "You can't open this event" })).toBeVisible();
    await expect(panel.getByRole("link", { name: "Back" })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("a 500 on a record page still shows the error text", async ({ page }) => {
  const client = juniper();
  await seedRecords({ clients: [client] });
  await mockBrowserAuth(page);
  await page.route(`**/api/clients/${client.id}`, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "INTERNAL", message: "Something went wrong.", requestId: "7f3a91c2-0000-4000-8000-000000000717" } }),
    }));
  await page.goto(`/#/clients/${client.id}`);
  await expect(page.getByRole("alert")).toContainText("Something went wrong. Reference: 7f3a91c2-0000-4000-8000-000000000717");
  await expect(page.getByTestId("no-access")).toHaveCount(0);
});
