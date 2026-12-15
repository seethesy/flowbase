import { describe, expect, it } from "vitest";
import {
  closedValue,
  eventInfluencerPatchSchema,
  formatFollowers,
  handleLabel,
  influencerInputSchema,
  influencerPatchSchema,
  largestChannel,
  normalizeHandle,
  platformOfSource,
  postTotals,
  profileUrl,
  sameHandle,
} from "../../shared/influencers";
import { emailAudienceOf as audienceOf, emailUsedSchema, fillText } from "../../shared/email-templates";
import { defaultLeadSources, leadManualSchema, socialLeadSources } from "../../shared/leads";

// Influencers, their event tags, the Social leads view
// and the influencer Email button: the shared rules.

describe("handles and channels", () => {
  it("leaves out of a patch what it doesn't name, so an edit keeps the rest", () => {
    expect(influencerPatchSchema.parse({ area: "Queens" })).toEqual({ area: "Queens" });
    expect(influencerInputSchema.parse({ name: "Sunny Eats" })).toMatchObject({ niche: "", favorite: false, channels: [] });
    expect(eventInfluencerPatchSchema.parse({ note: "Posted twice" })).toEqual({ note: "Posted twice" });
  });

  it("normalizes a handle as typed, pasted as a link or with an @", () => {
    expect(normalizeHandle("@sunny.eats")).toBe("sunny.eats");
    expect(normalizeHandle("  sunny.eats ")).toBe("sunny.eats");
    expect(normalizeHandle("https://www.instagram.com/sunny.eats/")).toBe("sunny.eats");
    expect(normalizeHandle("https://www.tiktok.com/@sunny.eats?lang=en")).toBe("sunny.eats");
    expect(handleLabel("@Sunny.Eats")).toBe("@Sunny.Eats");
    expect(handleLabel("")).toBe("");
    expect(sameHandle("@Sunny.Eats", "sunny.eats")).toBe(true);
    expect(sameHandle("", "")).toBe(false);
  });

  it("opens the profile page for the platforms whose address is known", () => {
    expect(profileUrl("instagram", "sunny.eats")).toBe("https://www.instagram.com/sunny.eats/");
    expect(profileUrl("tiktok", "@sunny.eats")).toBe("https://www.tiktok.com/@sunny.eats");
    expect(profileUrl("other", "sunny", "")).toBeNull();
    expect(profileUrl("other", "sunny", "https://example.com/sunny")).toBe("https://example.com/sunny");
  });

  it("names the largest channel and shortens the count", () => {
    const channels = [
      { platform: "instagram", followers: 48_200 },
      { platform: "tiktok", followers: 120_000 },
      { platform: "facebook", followers: null },
    ];
    expect(largestChannel(channels)?.platform).toBe("tiktok");
    expect(largestChannel([{ followers: null }])).toBeNull();
    expect(formatFollowers(48_200)).toBe("48.2k");
    expect(formatFollowers(120_000)).toBe("120k");
    expect(formatFollowers(1_250_000)).toBe("1.3M");
    expect(formatFollowers(640)).toBe("640");
    expect(formatFollowers(null)).toBe("—");
  });
});

describe("event tags", () => {
  it("adds up the posts' numbers and leaves a number nobody typed empty", () => {
    const totals = postTotals([
      { views: 2000, likes: 150, comments: null, linkClicks: 12 },
      { views: 1500, likes: null, comments: null, linkClicks: 8 },
    ]);
    expect(totals).toEqual({ views: 3500, likes: 150, comments: null, linkClicks: 20 });
  });
});

describe("social leads", () => {
  it("knows the four social sources and their platforms", () => {
    expect([...socialLeadSources]).toEqual(["Instagram", "Facebook", "TikTok", "LinkedIn"]);
    for (const source of socialLeadSources) expect(defaultLeadSources).toContain(source);
    expect(platformOfSource("Instagram")).toBe("instagram");
    expect(platformOfSource("TikTok")).toBe("tiktok");
    expect(platformOfSource("Bark")).toBeNull();
  });

  it("says Yes once the record is Closed, Lost when lost, else No", () => {
    expect(closedValue("inquiry")).toBe("no");
    expect(closedValue("negotiation")).toBe("no");
    expect(closedValue("closed")).toBe("yes");
    expect(closedValue("finished")).toBe("yes");
    expect(closedValue("lost")).toBe("lost");
  });

  it("takes the handle on a manual lead and leaves it empty otherwise", () => {
    const social = leadManualSchema.parse({ source: "Instagram", name: "Synthetic Lead", socialHandle: "@synthetic.lead" });
    expect(social.socialHandle).toBe("@synthetic.lead");
    expect(leadManualSchema.parse({ source: "Phone", name: "Synthetic Lead" }).socialHandle).toBe("");
  });
});

describe("the influencer Email button", () => {
  it("drafts from an event or an influencer, each noted on its own record", () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    expect(emailUsedSchema.parse({ eventId: id })).toEqual({ eventId: id });
    expect(emailUsedSchema.parse({ influencerId: id })).toEqual({ influencerId: id });
    expect(emailUsedSchema.safeParse({}).success).toBe(false);
    expect(audienceOf({ influencerId: id })).toBe("influencers");
    expect(audienceOf({ eventId: id })).toBe("clients");
  });

  it("fills the influencer's name and handle and leaves the event fields marked", () => {
    const text = fillText("Hi {{influencer_name}}, we love {{influencer_handle}}. See you at {{event_name}}.", {
      influencer_name: "Sunny", influencer_handle: "@sunny.eats", event_name: "",
    });
    expect(text).toBe("Hi Sunny, we love @sunny.eats. See you at [Event name].");
  });
});
