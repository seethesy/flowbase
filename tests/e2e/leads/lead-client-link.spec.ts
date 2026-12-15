import { test, expect } from "../auth-fixture";
import { juniper } from "../fixtures";
import { seedRecords } from "../database";

// A lead from someone who is already a client opens with that client
// linked, on the real Worker and database.
test("a lead created with a known client's email opens with that client linked", async ({ page }) => {
  await seedRecords({ clients: [juniper()] });
  const authRequest = page.waitForRequest((request) => request.url().includes("/api/") && Boolean(request.headers().authorization));
  await page.goto("/#/leads");
  const authorization = (await authRequest).headers().authorization ?? "";
  const created = await page.request.post("/api/leads", {
    headers: { authorization, "content-type": "application/json" },
    data: { source: "Referral", name: "Olivia Bennett", email: "OLIVIA@juniper.example", phone: "", eventDate: null, eventName: "Spring launch" },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  await page.goto(`/#/events/${id}`);
  await expect(page.getByText("Juniper & Co.", { exact: true }).first()).toBeVisible();
});
