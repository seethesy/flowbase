import { describe, expect, it } from "vitest";
import {
  canvaDesignInputSchema,
  designInTab,
  isCanvaLink,
  isHttpsLink,
  savedLinkCount,
  socialChannels,
  socialLinksInputSchema,
} from "../../shared/marketing";

// FLOW-780 AC4 and FLOW-781 AC3: the link checks the browser and API share.
describe("social links (FLOW-780)", () => {
  it("keeps the seven built-in channels in order", () => {
    expect(socialChannels.map((channel) => channel.name)).toEqual(["Instagram", "Facebook", "TikTok", "LinkedIn", "Partiful", "Eventbrite", "Fever"]);
  });

  it("accepts https:// links only", () => {
    expect(isHttpsLink("https://instagram.com/example")).toBe(true);
    for (const link of ["http://instagram.com/example", "instagram.com/example", "javascript:alert(1)", "https://", ""])
      expect(isHttpsLink(link), link).toBe(false);
  });

  it("leaves a channel without a link empty, and refuses a bad one", () => {
    const parsed = socialLinksInputSchema.parse({ links: { instagram: " https://instagram.com/example " } });
    expect(parsed.links).toMatchObject({ instagram: "https://instagram.com/example", fever: "" });
    expect(savedLinkCount(parsed)).toBe(1);
    expect(socialLinksInputSchema.safeParse({ links: { fever: "http://feverup.com" } }).success).toBe(false);
    expect(socialLinksInputSchema.safeParse({ links: {}, custom: [{ id: crypto.randomUUID(), name: "Blog", url: "ftp://x.example" }] }).success).toBe(false);
    expect(socialLinksInputSchema.safeParse({ links: {}, custom: [{ id: crypto.randomUUID(), name: "", url: "https://x.example" }] }).success).toBe(false);
  });
});

describe("Canva design links (FLOW-781)", () => {
  it("accepts www.canva.com and canva.link over https only", () => {
    expect(isCanvaLink("https://www.canva.com/design/DAExample/view")).toBe(true);
    expect(isCanvaLink("https://canva.link/abc123")).toBe(true);
    for (const link of ["http://www.canva.com/design/x", "https://example.com/design", "https://canva.com.evil.example/x", "https://www.canva.co/x"])
      expect(isCanvaLink(link), link).toBe(false);
  });

  it("starts a design on Overview with no event or preview", () => {
    expect(canvaDesignInputSchema.parse({ title: "Poster", url: "https://canva.link/abc" })).toEqual({
      title: "Poster", url: "https://canva.link/abc", tab: "overview", eventId: null, preview: null,
    });
    expect(canvaDesignInputSchema.safeParse({ title: "Poster", url: "https://canva.link/abc", preview: "data:image/svg+xml;base64,PHN2Zz4=" }).success).toBe(false);
  });
});

// FLOW-853: which chip on Overview (and which tab header's Designs count) a
// design belongs to.
describe("a design's tab (FLOW-853)", () => {
  it("is its own tab, and Events also has every design tagged with an event", () => {
    const onOrders = { tab: "orders" as const, eventId: null };
    const forEvent = { tab: "socials" as const, eventId: "e0000000-0000-4000-8000-000000000853" };
    expect(designInTab(onOrders, "orders")).toBe(true);
    expect(designInTab(onOrders, "events")).toBe(false);
    expect(designInTab(forEvent, "socials")).toBe(true);
    expect(designInTab(forEvent, "events")).toBe(true);
    expect(designInTab(forEvent, "overview")).toBe(false);
  });
});
