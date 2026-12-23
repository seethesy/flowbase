import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import * as s from "../../worker/db/schema";
import { seedUsers } from "../../worker/db/seed";
import { browserDb } from "./database";

// An event's guest restrictions, for the event page, the kitchen event menu and
// the BEO. Invented tags and text only.
export const sampleRestrictions = {
  guestAllergies: ["Peanuts", "Milk", "Shellfish"],
  guestDietary: ["Vegan", "Vegetarian", "Gluten-free"],
  restrictionsDetail: "Synthetic: the fry oil is shared with shellfish",
};
export const sampleLine = "Allergies: Peanuts, Milk, Shellfish · Dietary: Vegan, Vegetarian, Gluten-free";
type Saved = Partial<typeof s.events.$inferInsert>;
export const saveRestrictions = (eventId: string, values: Saved = sampleRestrictions) =>
  browserDb((db) => db.update(s.events).set({ restrictionsSavedAt: new Date(), ...values }).where(eq(s.events.id, eventId)));
export const confirmer = seedUsers.find((user) => user.role === "salesperson")!;
export const confirmNone = (eventId: string) =>
  saveRestrictions(eventId, { noRestrictionsAt: new Date("2026-12-14T15:00:00Z"), noRestrictionsBy: confirmer.id });

export const restrictionsBlock = (scope: Page | Locator) => scope.getByRole("region", { name: "Guest restrictions" });
export const blockColumn = (scope: Page | Locator, tone: "allergy" | "dietary") =>
  restrictionsBlock(scope).locator(`[data-restrictions-column="${tone}"]`);
// The event page's card.
export const restrictionsCard = (page: Page) =>
  page.locator("section.panel", { has: page.getByRole("heading", { name: "Guest restrictions", exact: true }) }).first();
