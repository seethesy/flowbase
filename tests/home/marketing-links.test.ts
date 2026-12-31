import { describe, expect, it } from "vitest";
import {
  canvaDesignInputSchema,
  canvaDesignPatchSchema,
  isCanvaLink,
  isHttpsLink,
  savedLinkCount,
  socialChannels,
  socialLinksInputSchema,
} from "../../shared/marketing";

// The link checks the browser and API share.
describe("social links", () => {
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

describe("Canva design links", () => {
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

  it("changes only what a change holds, and takes a picture, a tab or an event away when told to", () => {
    expect(canvaDesignPatchSchema.parse({ title: "Poster" })).toEqual({ title: "Poster" });
    expect(canvaDesignPatchSchema.parse({})).toEqual({});
    expect(canvaDesignPatchSchema.parse({ tab: "overview", eventId: null, preview: null })).toEqual({ tab: "overview", eventId: null, preview: null });
    for (const change of [{ title: "" }, { url: "https://example.com/design" }, { tab: "notes" }, { preview: "data:image/svg+xml;base64,PHN2Zz4=" }, { createdBy: "me" }])
      expect(canvaDesignPatchSchema.safeParse(change).success, JSON.stringify(change)).toBe(false);
  });
});
