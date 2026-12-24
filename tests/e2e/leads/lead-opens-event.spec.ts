import { eq } from "drizzle-orm";
import { test, expect, signedInUser, type Page } from "../auth-fixture";
import { fallGala, juniper, lead } from "../fixtures";
import { browserDb, leadIdOf, seedLeads, seedRecords } from "../database";
import { choose } from "../dropdown";
import { glanceTile, openLeadPage } from "../event-page";
import { personOf } from "../notes-card";
import * as s from "../../../worker/db/schema";

// A lead that has an event opens the event wherever it is opened from; its own
// page opens from the event's Lead chip only. A lead with no event opens its
// page everywhere. Invented records.
const gala = fallGala();
const leadId = leadIdOf(gala.id);
const eventUrl = new RegExp(`#/events/${gala.id}$`);
const leadUrl = new RegExp(`#/leads/${leadId}$`);
const backLink = (page: Page) => page.locator("#main-content .back-link").first();
const rowOf = (page: Page, text: string) => page.locator(".lead-pipeline-table tbody tr").filter({ hasText: text });

// Opens each place that lists the lead named `name` and follows it there.
const places: Record<string, (page: Page, name: string, status?: string) => Promise<void>> = {
  "Sales › Pipeline": async (page, name, status) => {
    await page.goto("/#/sales/pipeline");
    if (status) await choose(page.getByLabel("Statuses", { exact: true }), [status]);
    await rowOf(page, name).getByRole("cell").nth(1).click();
  },
  Search: async (page, name) => {
    await page.goto("/#/");
    await page.getByRole("button", { name: "Search Anything" }).click();
    await page.getByPlaceholder(/^Search pages, clients, leads/).fill(name);
    await page.getByRole("button", { name: new RegExp(name) }).filter({ hasText: "Lead" }).first().click();
  },
  "a completed task's record link": async (page, name) => {
    await page.goto(`/#/staff/${personOf("staff").id}`);
    const card = page.locator("section.panel", { has: page.getByRole("heading", { name: "Completed Tasks", exact: true }) });
    await card.getByRole("list", { name: "Completed Tasks", exact: true }).getByRole("link", { name }).click();
  },
  "its own address": async (page) => {
    await page.goto(`/#/leads/${leadId}`);
  },
};
// Finished by the person it was assigned to, whose page lists it.
const finishTask = (id: string) => browserDb(async (db) => {
  const [task] = await db.insert(s.tasks).values({
    title: "Call back about the date", leadId: id, status: "done", completedAt: new Date(), completedBy: personOf("staff").id, createdBy: personOf("admin").id,
  }).returning({ id: s.tasks.id });
  await db.insert(s.taskAssignees).values({ taskId: task.id, userId: personOf("staff").id });
});

for (const status of ["preparation", "canceled"] as const)
  test(`a lead whose event is ${status === "canceled" ? "Canceled" : "Confirmed"} opens the event from every place`, async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [{ ...gala, status }] });
    await finishTask(leadId);
    for (const [name, open] of Object.entries(places)) await test.step(name, async () => {
      await open(page, "Fall gala", status === "canceled" ? "Lost" : undefined);
      await expect(page, name).toHaveURL(eventUrl);
      await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
    });
  });

test("the Dashboard's My Leads opens the event of a lead that has one, and the lead of one that doesn't", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", assignedSalespersonId: signedInUser.id });
  await seedLeads([maya]);
  await seedRecords({ events: [{ ...gala, client: null, pocContactId: null, assignedSalespersonId: signedInUser.id }] });
  // My Leads lists a lead up to P Sent, whose event was made and then canceled.
  await browserDb(async (db) => {
    await db.update(s.leads).set({ name: "Noah Kim", status: "p_sent" }).where(eq(s.leads.id, leadId));
    await db.update(s.events).set({ status: "canceled" }).where(eq(s.events.id, gala.id));
  });
  await page.goto("/#/");
  const card = page.locator(".dashboard-card--leads");
  // A page opened from the Dashboard says so in its address, for its back link.
  await card.getByRole("link", { name: "Noah Kim", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/events/${gala.id}\\?fromDashboard=1$`));
  await expect(page.getByRole("heading", { name: "Fall gala", level: 1 })).toBeVisible();
  await page.goto("/#/");
  await card.getByRole("link", { name: "Maya Ortiz", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`#/leads/${maya.id}\\?fromDashboard=1$`));
});

test("a lead with no event opens its own page from each of those places", async ({ page }) => {
  const maya = lead({ name: "Maya Ortiz", eventName: "Ortiz wedding", status: "negotiation" });
  await seedLeads([maya]);
  await finishTask(maya.id);
  for (const [name, title] of [["Sales › Pipeline", "Maya Ortiz"], ["Search", "Maya Ortiz"], ["a completed task's record link", "Ortiz wedding"]]) await test.step(name, async () => {
    await places[name](page, title);
    await expect(page, name).toHaveURL(new RegExp(`#/leads/${maya.id}$`));
    await expect(page.getByRole("heading", { name: "Ortiz wedding", level: 1 })).toBeVisible();
  });
});

for (const operations of [false, true])
  test(`the Lead chip on ${operations ? "Operations" : "the event page"} opens the lead page, which a reload, a back arrow and Back keep, and its back link returns to the event`, async ({ page }) => {
    await seedRecords({ clients: [juniper()], events: [gala] });
    await openLeadPage(page, gala.id, operations);
    const status = page.locator(".record-heading").getByRole("combobox", { name: "Lead Status" });
    await expect(status).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(leadUrl);
    await expect(status).toBeVisible();
    // Another page's back arrow and the browser's Back open it too.
    const openClient = async () => {
      await page.locator('[data-glance="name"]').getByRole("link", { name: juniper().name }).click();
      await expect(page).toHaveURL(new RegExp(`#/clients/${juniper().id}$`));
    };
    await openClient();
    await expect(backLink(page)).toHaveText("← Fall gala");
    await backLink(page).click();
    await expect(page).toHaveURL(leadUrl);
    await expect(status).toBeVisible();
    await openClient();
    await page.goBack();
    await expect(page).toHaveURL(leadUrl);
    await expect(status).toBeVisible();
    await expect(backLink(page)).toHaveText("← Fall gala");
    await backLink(page).click();
    await expect(page).toHaveURL(eventUrl);
    await expect(glanceTile(page, "lead").getByRole("link", { name: "Fall gala" })).toBeVisible();
  });

test("the event opened from the pipeline by its lead leads back to the pipeline", async ({ page }) => {
  await seedRecords({ clients: [juniper()], events: [gala] });
  await places["Sales › Pipeline"](page, "Fall gala");
  await expect(page).toHaveURL(eventUrl);
  await expect(backLink(page)).toHaveText("← Pipeline");
});
