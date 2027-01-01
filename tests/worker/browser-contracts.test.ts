import { expect, it } from "vitest";
import type { z } from "zod";
import { historyEntrySchema } from "../../shared/audit";
import { attachmentCoversSchema, attachmentSchema } from "../../shared/attachments";
import { placeNotesSchema, tabNoteCountsSchema } from "../../shared/notes";
import { guideSchema, guideSummarySchema } from "../../shared/help-guides";
import { canvaDesignListSchema, canvaDesignSchema, designCountsSchema, designPictureSchema, socialLinksSchema } from "../../shared/marketing";
import {
  eventInfluencerListSchema,
  influencerActivityListSchema,
  influencerEventListSchema,
  influencerListSchema,
  influencerSchema,
  socialLeadListSchema,
  unpostedTagsSchema,
} from "../../shared/influencers";
import { contentReviewSchema } from "../../shared/content";
import { marketingEventListSchema, marketingEventRowSchema } from "../../shared/marketing-events";
import { marketingOrderSchema, openOrdersSchema } from "../../shared/marketing-orders";
import { responseSchema } from "../e2e/response-contracts";
import { appearanceSchema } from "../../shared/appearance";
import { soundsSchema } from "../../shared/sounds";
import { animationsSchema } from "../../shared/animations";
import { pictureSavedSchema, profilePicturesSchema } from "../../shared/profile-pictures";
import { shortcutsSchema } from "../../shared/shortcuts";
import { juniper } from "../e2e/fixtures";
import { productionListSchema, productionOverviewSchema } from "../../shared/production";
import { pullLineSchema, pullListSchema } from "../../shared/pull-list";
import { readinessCheckSchema } from "../../shared/readiness";
import { listDeleteResultSchema } from "../../shared/settings";
import { deletedSkillsSchema, skillCatalogSchema, skillCategorySchema, skillSchema, staffSkillSchema } from "../../shared/skills";
import {
  googleCalendarStatusSchema,
  googleConnectSchema,
  googleEventsSchema,
} from "../../shared/google-calendar";

it("rejects an API response that drifts from the shared browser contract", () => {
  const contract = responseSchema("/api/clients", "GET", 200);
  expect(contract.parse([juniper()])).toHaveLength(1);
  expect(() =>
    contract.parse([{ ...juniper(), contacts: "renamed-or-wrong-type" }]),
  ).toThrow();
  expect(() =>
    responseSchema("/api/new-unmapped-resource", "GET", 200),
  ).toThrow("Missing shared response contract");
});

it("maps production responses to their shared contracts", () => {
  const eventId = "e0000000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/production/overview", "GET", 200)).toBe(productionOverviewSchema);
  expect(responseSchema(`/api/production/events/${eventId}`, "GET", 200)).toBe(productionListSchema);
  expect(responseSchema(`/api/production/events/${eventId}/readiness`, "GET", 200))
    .toEqual(readinessCheckSchema.array());
  expect(responseSchema(`/api/production/events/${eventId}/readiness/check-key`, "POST", 200))
    .toEqual(readinessCheckSchema.array());
});

it("maps the pull list responses to their shared contracts: the line for its edit and check, else the whole list", () => {
  const pull = "/api/events/e0000000-0000-4000-8000-000000000001/pull-list";
  const row = "e0000000-0000-4000-8000-000000000002";
  expect(responseSchema(`${pull}/lines/${row}`, "PATCH", 200)).toBe(pullLineSchema);
  expect(responseSchema(`${pull}/lines/${row}/status`, "POST", 200)).toBe(pullLineSchema);
  for (const [path, method, status] of [
    [pull, "GET", 200], [`${pull}/lines`, "POST", 201], [`${pull}/lines/${row}/move`, "POST", 200],
    [`${pull}/groups`, "POST", 201], [`${pull}/groups/${row}`, "PATCH", 200], [`${pull}/groups/${row}/move`, "POST", 200],
    [`${pull}/groups/${row}`, "DELETE", 200],
  ] as const) expect(responseSchema(path, method, status), `${method} ${path}`).toBe(pullListSchema);
});

it("maps the Google Calendar responses to their shared contracts", () => {
  expect(responseSchema("/api/google-calendar", "GET", 200)).toBe(googleCalendarStatusSchema);
  expect(responseSchema("/api/google-calendar", "DELETE", 200)).toBe(googleCalendarStatusSchema);
  expect(responseSchema("/api/google-calendar/connect", "POST", 200)).toBe(googleConnectSchema);
  expect(responseSchema("/api/google-calendar/events", "GET", 200)).toBe(googleEventsSchema);
});

it("maps the Marketing tabs' notes to their contracts", () => {
  expect(responseSchema("/api/notes/places/tab/marketing.socials", "GET", 200)).toBe(placeNotesSchema);
  // The tabs that hold notes, for Marketing › Notes.
  expect(responseSchema("/api/notes/tabs", "GET", 200)).toBe(tabNoteCountsSchema);
});

it("maps a file and the lists' photos to their contracts", () => {
  expect(responseSchema("/api/attachments/covers", "GET", 200)).toBe(attachmentCoversSchema);
  expect(responseSchema("/api/attachments/d0000000-0000-4000-8000-000000000001", "GET", 200)).toBe(attachmentSchema);
});

it("maps the help guides to their contracts", () => {
  const id = "00000000-0000-4000-8000-000000000800";
  expect(responseSchema("/api/help-guides", "GET", 200)).toEqual(guideSummarySchema.array());
  expect(responseSchema("/api/help-guides/reorder", "POST", 200)).toEqual(guideSummarySchema.array());
  expect(responseSchema(`/api/help-guides/${id}`, "GET", 200)).toBe(guideSchema);
  expect(responseSchema("/api/help-guides", "POST", 201)).toBe(guideSchema);
  expect(responseSchema(`/api/help-guides/${id}`, "PUT", 200)).toBe(guideSchema);
});

it("maps Marketing's social links and Canva designs to their contracts", () => {
  const id = "d0000000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/marketing/socials", "GET", 200)).toBe(socialLinksSchema);
  expect(responseSchema("/api/marketing/socials", "PUT", 200)).toBe(socialLinksSchema);
  expect(responseSchema("/api/marketing/designs", "GET", 200)).toBe(canvaDesignListSchema);
  expect(responseSchema("/api/marketing/designs/counts", "GET", 200)).toBe(designCountsSchema);
  expect(responseSchema(`/api/marketing/designs/${id}/preview`, "GET", 200)).toBe(designPictureSchema);
  expect(responseSchema("/api/marketing/designs", "POST", 201)).toBe(canvaDesignSchema);
  expect(responseSchema(`/api/marketing/designs/${id}`, "PATCH", 200)).toBe(canvaDesignSchema);
  expect(responseSchema(`/api/marketing/designs/${id}/archive`, "POST", 200).parse({ id })).toEqual({ id });
});

it("maps the influencers, event tags and social leads to their contracts", () => {
  const id = "f0000000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/influencers", "GET", 200)).toBe(influencerListSchema);
  expect(responseSchema("/api/influencers", "POST", 201)).toBe(influencerSchema);
  expect(responseSchema(`/api/influencers/${id}`, "GET", 200)).toBe(influencerSchema);
  expect(responseSchema(`/api/influencers/${id}`, "PATCH", 200)).toBe(influencerSchema);
  expect(responseSchema(`/api/influencers/${id}/favorite`, "POST", 200)).toBe(influencerSchema);
  expect(responseSchema(`/api/influencers/${id}/archive`, "POST", 200).parse({ id })).toEqual({ id });
  expect(responseSchema(`/api/influencers/${id}/events`, "GET", 200)).toBe(influencerEventListSchema);
  expect(responseSchema(`/api/influencers/${id}/activity`, "GET", 200)).toBe(influencerActivityListSchema);
  expect(responseSchema(`/api/events/${id}/influencers`, "GET", 200)).toBe(eventInfluencerListSchema);
  expect(responseSchema(`/api/events/${id}/influencers`, "POST", 201)).toBe(eventInfluencerListSchema);
  expect(responseSchema(`/api/events/${id}/influencers/${id}`, "PATCH", 200)).toBe(eventInfluencerListSchema);
  expect(responseSchema(`/api/events/${id}/influencers/${id}/posts`, "POST", 201)).toBe(eventInfluencerListSchema);
  expect(responseSchema("/api/marketing/social-leads", "GET", 200)).toBe(socialLeadListSchema);
});

it("maps Marketing's events and orders to their contracts", () => {
  const id = "e0000000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/marketing/events", "GET", 200)).toBe(marketingEventListSchema);
  expect(responseSchema("/api/marketing/events/past", "GET", 200)).toEqual(marketingEventRowSchema.array());
  expect(responseSchema("/api/marketing/orders", "GET", 200)).toEqual(marketingOrderSchema.array());
  expect(responseSchema("/api/marketing/orders/open", "GET", 200)).toBe(openOrdersSchema);
  expect(responseSchema(`/api/marketing/orders/${id}`, "GET", 200)).toBe(marketingOrderSchema);
  expect(responseSchema(`/api/marketing/orders/${id}/status`, "POST", 200)).toBe(marketingOrderSchema);
});

it("maps Marketing › Overview's cards to their contracts", () => {
  expect(responseSchema("/api/influencers/unposted", "GET", 200)).toBe(unpostedTagsSchema);
  expect(responseSchema("/api/content/review", "GET", 200)).toBe(contentReviewSchema);
});

it("maps the skills responses to their shared contracts", () => {
  const someId = "e0000000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/skills", "GET", 200)).toBe(skillCatalogSchema);
  expect(responseSchema("/api/skills", "POST", 201)).toBe(skillSchema);
  expect(responseSchema("/api/skills/categories", "POST", 201)).toBe(skillCategorySchema);
  expect(responseSchema(`/api/skills/categories/${someId}/archive`, "POST", 200)).toBe(skillCategorySchema);
  expect(responseSchema("/api/skills/categories/order", "POST", 200)).toBe(skillCatalogSchema);
  expect(responseSchema("/api/skills/order", "POST", 200)).toBe(skillCatalogSchema);
  expect(responseSchema("/api/skills/bulk", "POST", 200).parse({ changed: 2 })).toEqual({ changed: 2 });
  expect(responseSchema(`/api/skills/${someId}`, "PATCH", 200).parse({ id: someId, categoryId: someId, name: "Bartending", sortOrder: 0, archived: false }))
    .toMatchObject({ name: "Bartending" });
  expect(responseSchema("/api/skills/archived", "DELETE", 200)).toBe(deletedSkillsSchema);
  for (const path of [`/api/skills/${someId}`, `/api/skills/categories/${someId}`])
    expect(responseSchema(path, "DELETE", 200).parse(null)).toBeNull();
  expect(responseSchema(`/api/staff/${someId}/skills`, "PUT", 200)).toEqual(staffSkillSchema.array());
});

it("maps a deleted list value, and a list's deleted archived values, to their contracts", () => {
  expect(responseSchema("/api/settings/lists/event_type/archived", "DELETE", 200)).toBe(listDeleteResultSchema);
  expect(responseSchema("/api/settings/values/e0000000-0000-4000-8000-000000000001", "DELETE", 200).parse(null)).toBeNull();
});

it("maps the email template responses to their shared contracts", async () => {
  const { emailFillSchema, emailTemplateSchema } = await import("../../shared/email-templates");
  const { communicationSchema } = await import("../../shared/communications");
  const templateId = "e8070000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/email-templates", "GET", 200)).toEqual(emailTemplateSchema.array());
  expect(responseSchema("/api/email-templates", "POST", 201)).toBe(emailTemplateSchema);
  expect(responseSchema(`/api/email-templates/${templateId}`, "PUT", 200)).toBe(emailTemplateSchema);
  expect(responseSchema(`/api/email-templates/${templateId}/promote`, "POST", 201)).toBe(emailTemplateSchema);
  expect(responseSchema("/api/email-templates/fill", "GET", 200)).toBe(emailFillSchema);
  // An event's draft answers the communication, an influencer's the activity entry.
  for (const path of [`/api/email-templates/${templateId}/used`, "/api/email-templates/used"]) {
    const used = responseSchema(path, "POST", 201) as z.ZodUnion<[z.ZodTypeAny, z.ZodTypeAny]>;
    expect(used.options, path).toContain(communicationSchema);
  }
});

// Settings › Appearance.
it("maps the Appearance setting to its shared contract", () => {
  expect(responseSchema("/api/auth/appearance", "GET", 200)).toBe(appearanceSchema);
  expect(responseSchema("/api/auth/appearance", "PUT", 200)).toBe(appearanceSchema);
});

// Settings' three sound switches.
it("maps the Sounds setting to its shared contract", () => {
  expect(responseSchema("/api/auth/sounds", "GET", 200)).toBe(soundsSchema);
  expect(responseSchema("/api/auth/sounds", "PUT", 200)).toBe(soundsSchema);
});

it("maps profile pictures, and a person's own switch, to their shared contracts", () => {
  expect(responseSchema("/api/auth/profile-pictures", "GET", 200)).toBe(profilePicturesSchema);
  expect(responseSchema("/api/auth/profile-pictures", "PUT", 200)).toBe(profilePicturesSchema);
  const picture = "/api/staff/a5000000-0000-4000-8000-000000000001/picture";
  expect(responseSchema(picture, "PUT", 200)).toBe(pictureSavedSchema);
  expect(responseSchema(picture, "DELETE", 200)).toBe(pictureSavedSchema);
});

// Settings › Animations.
it("maps the Animations setting to its shared contract", () => {
  expect(responseSchema("/api/auth/animations", "GET", 200)).toBe(animationsSchema);
  expect(responseSchema("/api/auth/animations", "PUT", 200)).toBe(animationsSchema);
});

// Settings › Keyboard shortcuts.
it("maps the Keyboard shortcuts setting to its shared contract", () => {
  expect(responseSchema("/api/auth/shortcuts", "GET", 200)).toBe(shortcutsSchema);
  expect(responseSchema("/api/auth/shortcuts", "PUT", 200)).toBe(shortcutsSchema);
});

// The order list page's Add items and Update Suggestions answer with lines.
it("maps the order list responses to their shared contracts", async () => {
  const { orderLineSchema, orderListSchema } = await import("../../shared/order-lists");
  const listId = "e8320000-0000-4000-8000-000000000001";
  expect(responseSchema("/api/order-lists/suggested-lines", "POST", 200)).toEqual(orderLineSchema.array());
  expect(responseSchema("/api/order-lists/suggestions", "GET", 200)).toEqual(orderLineSchema.array());
  expect(responseSchema(`/api/order-lists/${listId}/history`, "GET", 200)).toEqual(historyEntrySchema.array());
  expect(responseSchema(`/api/order-lists/${listId}`, "PUT", 200)).toBe(orderListSchema);
  expect(responseSchema("/api/order-lists/draft/lines", "POST", 200)).toBe(orderListSchema);
  expect(responseSchema("/api/order-lists", "GET", 200)).toEqual(orderListSchema.array());
});
