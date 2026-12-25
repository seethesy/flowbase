import { databaseTest, expect, mockBrowserAuth, test, type Page } from "../auth-fixture";
import { pageLoaded } from "../loading";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { openLeadPage } from "../event-page";
import { cancelEditing, startEditing } from "../live-edit";
import { expectNoCrowding } from "../no-crowding";
import { emptyLayout } from "../../../shared/layout";
import { seedUsers } from "../../../worker/db/seed";
import * as s from "../../../worker/db/schema";

// The Client field of At a glance: the client's record link, or the name alone
// while there is no record, with the phone and email under it to call or write
// to. The same on a lead, its event, its proposal and its BEO.
const contact = juniper().contacts[0];
const field = (page: Page, key: string) => page.locator(`[data-glance="${key}"]`);

async function expectClient(page: Page, key: string) {
  const client = field(page, key);
  await expect(client.getByRole("link")).toHaveText([juniper().name, "(202) 555-0101", contact.email!]);
  await expect(client.getByRole("link", { name: juniper().name })).toHaveAttribute("href", `#/clients/${juniper().id}`);
  await expect(client.getByRole("link", { name: "(202) 555-0101" })).toHaveAttribute("href", "tel:2025550101");
  await expect(client.getByRole("link", { name: contact.email! })).toHaveAttribute("href", `mailto:${contact.email}`);
}

test("a client with a record shows its link, phone and email the same on the lead, event, proposal and BEO pages", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  const leadId = leadIdOf(fallGala().id);
  const proposalId = "f0000000-0000-4000-8000-000000000701";
  const beoId = await browserDb(async (db) => {
    await db.insert(s.proposals).values({ id: proposalId, leadId, clientId: juniper().id, title: "Gala proposal", active: true });
    // The event page's At a glance shows the fields an Admin chose.
    await db.insert(s.uiLayout).values({ pageKey: "events.detail", layout: { ...emptyLayout(), glance: ["client", "lead"] } });
    const [beo] = await db.insert(s.beos).values({ eventId: fallGala().id }).returning({ id: s.beos.id });
    return beo.id;
  });
  await openLeadPage(page, fallGala().id);
  await expectClient(page, "name");
  await startEditing(page);
  await expectNoCrowding(page.locator('[data-block-id="at-a-glance"]').first());
  await cancelEditing(page);
  for (const path of [`/events/${fallGala().id}`, `/proposals/${proposalId}`, `/events/${fallGala().id}/beo/${beoId}`]) {
    await page.goto(`/#${path}`);
    await expectClient(page, "client");
  }
});

test("a lead with no client record shows the name as plain text with the lead's own phone and email", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", email: "maya@example.com", phone: "202-555-0100" });
  const noEmail = lead({ name: "Noah Kim", email: "", phone: "202-555-0144" });
  await seedLeads([maya, noEmail]);
  await page.goto(`/#/leads/${maya.id}`);
  const client = field(page, "name");
  await expect(client.locator(".field-value")).toHaveText("Maya Ortiz");
  await expect(client.getByRole("link")).toHaveText(["(202) 555-0100", "maya@example.com"]);
  // A detail that is missing leaves nothing in its place.
  await page.goto(`/#/leads/${noEmail.id}`);
  await expect(client.locator(".field-value")).toHaveText("Noah Kim");
  await expect(client.getByRole("link")).toHaveText(["(202) 555-0144"]);
});

databaseTest("someone without contact details sees the client's name only, on the page and in its answers", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await browserDb((db) => db.insert(s.rolePermissions).values({ role: "sales_manager", area: "contacts", level: "none" })
    .onConflictDoUpdate({ target: [s.rolePermissions.role, s.rolePermissions.area], set: { level: "none" } }));
  await mockBrowserAuth(page, { userId: seedUsers.find((user) => user.role === "sales_manager")!.id });
  const answers: Promise<string>[] = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname.startsWith("/api/")) answers.push(response.text().catch(() => ""));
  });
  await openLeadPage(page, fallGala().id);
  const client = field(page, "name");
  await expect(client.getByRole("link")).toHaveText([juniper().name]);
  await pageLoaded(page);
  for (const answer of await Promise.all(answers)) {
    expect(answer).not.toContain(contact.email!);
    expect(answer).not.toContain(contact.phone!);
  }
});

test("at 390px the name, phone and email stack and none is cut off", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedRecords({ clients: [juniper()], events: [fallGala()] });
  await openLeadPage(page, fallGala().id);
  const links = field(page, "name").getByRole("link");
  await expect(links).toHaveCount(3);
  const lines = await links.evaluateAll((nodes) => nodes.map((node) => {
    const { top, bottom, right } = node.getBoundingClientRect();
    return { top, bottom, right, cut: node.scrollWidth - node.clientWidth };
  }));
  for (const [index, line] of lines.slice(1).entries()) expect(line.top).toBeGreaterThanOrEqual(lines[index].bottom - 1);
  for (const line of lines) {
    expect(line.right).toBeLessThanOrEqual(390);
    expect(line.cut).toBeLessThanOrEqual(1);
  }
});
