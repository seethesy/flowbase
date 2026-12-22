import { eq } from "drizzle-orm";
import { test, expect } from "../auth-fixture";
import * as s from "../../../worker/db/schema";
import { fallGala, juniper } from "../fixtures";
import { browserDb, seedRecords, leadIdOf } from "../database";

// A proposal shows its lead's client and a BEO its event's, and the BEO
// editor's guest count writes the event. Synthetic client and event only.
test("a new client reaches the lead's proposal and the event's BEO, and the BEO's guest count the event", async ({ page }) => {
  const maple = { ...juniper(), id: "c0000000-0000-4000-8000-000000000395", name: "Maple Studio", contacts: [] };
  await seedRecords({ clients: [juniper(), maple], events: [fallGala()] });
  const proposalId = await browserDb(async (db) => {
    await db.insert(s.beos).values({ eventId: fallGala().id });
    const [proposal] = await db.insert(s.proposals)
      .values({ leadId: leadIdOf(fallGala().id), clientId: null, title: "Gala dinner" }).returning();
    return proposal.id;
  });
  // A proposal takes its client from its lead, whatever was written.
  const clientOf = () => browserDb(async (db) =>
    (await db.select({ clientId: s.proposals.clientId }).from(s.proposals).where(eq(s.proposals.id, proposalId)))[0].clientId);
  expect(await clientOf()).toBe(juniper().id);

  // The client changes on the lead and on its event: the proposal follows its
  // lead, the BEO its event.
  await browserDb(async (db) => {
    await db.update(s.leads).set({ clientId: maple.id, pocContactId: null }).where(eq(s.leads.id, leadIdOf(fallGala().id)));
    await db.update(s.events).set({ clientId: maple.id, pocContactId: null }).where(eq(s.events.id, fallGala().id));
  });
  expect(await clientOf()).toBe(maple.id);
  // The event's BEO card is on its Operations page.
  await page.goto(`/#/events/${fallGala().id}/operations`);
  await page.getByRole("link", { name: "Open BEO", exact: true }).click();
  await page.locator('[data-page-header="beo.detail"]').getByRole("link", { name: "Edit", exact: true }).click();
  const summary = page.getByRole("region", { name: "Event summary", exact: true });
  await expect(summary.getByRole("combobox", { name: "Client" })).toHaveText("Maple Studio");

  // The guest count edited in the BEO editor is the event's, saved as it is left.
  const count = summary.getByLabel("# of Guests");
  await expect(count).toBeEnabled();
  await count.fill("150");
  await count.blur();
  const guests = () => browserDb(async (db) =>
    (await db.select({ guestCount: s.events.guestCount }).from(s.events).where(eq(s.events.id, fallGala().id)))[0].guestCount);
  await expect.poll(guests).toBe(150);
  // And the event's is the BEO's.
  await browserDb((db) => db.update(s.events).set({ guestCount: 160 }).where(eq(s.events.id, fallGala().id)));
  await page.reload();
  await expect(summary.getByLabel("# of Guests")).toHaveValue("160");
});
