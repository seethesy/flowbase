import { describe, expect, it } from "vitest";
import {
  closedValue,
  eventInfluencerPatchSchema,
  followerTotal,
  formatFollowers,
  handleLabel,
  influencerInputSchema,
  influencerPatchSchema,
  largestChannel,
  lastPostedOn,
  normalizeHandle,
  platformOfSource,
  postTotals,
  profileUrl,
  sameHandle,
  type Influencer,
} from "../../shared/influencers";
import { influencerChecks, influencerDraftOf, influencerPatchOf, newChannel } from "../../src/features/home/influencer-draft";
import { firstProblem } from "../../src/components/shared/page-edit";
import { emailAudienceOf as audienceOf, emailUsedSchema, fillText } from "../../shared/email-templates";
import { defaultLeadSources, leadManualSchema, socialLeadSources } from "../../shared/leads";

// Influencers (FLOW-782), their event tags (FLOW-784), the Social leads view
// (FLOW-783) and the influencer Email button (FLOW-809): the shared rules.

describe("handles and channels (FLOW-782)", () => {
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

  it("names the largest channel and shortens the count (Art, Q21)", () => {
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

describe("event tags (FLOW-784)", () => {
  it("adds up the posts' numbers and leaves a number nobody typed empty", () => {
    const totals = postTotals([
      { views: 2000, likes: 150, comments: null, linkClicks: 12 },
      { views: 1500, likes: null, comments: null, linkClicks: 8 },
    ]);
    expect(totals).toEqual({ views: 3500, likes: 150, comments: null, linkClicks: 20 });
  });
});

describe("social leads (FLOW-783)", () => {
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

describe("the influencer Email button (FLOW-809)", () => {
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

// FLOW-834: the influencer page's At a glance and its page-wide Edit.
const sunnyRecord: Influencer = {
  id: "a0000000-0000-4000-8000-000000000834", name: "Sunny Eats", niche: "Food", area: "Brooklyn", bio: "Street food.", photoUrl: "",
  email: "sunny@example.com", phone: "", notes: "", favorite: false, workedWithUs: false,
  channels: [
    { id: "c0000000-0000-4000-8000-000000000001", platform: "instagram", handle: "sunny.eats", link: "", followers: 48200, followersReadOn: null, url: null },
    { id: "c0000000-0000-4000-8000-000000000002", platform: "tiktok", handle: "sunny.eats", link: "", followers: null, followersReadOn: null, url: null },
  ],
  largest: null, eventCount: 0, lastEventAt: null, totalRevenueCents: null, canEdit: true, archivedAt: null,
  createdAt: "2026-12-01T15:00:00.000Z", updatedAt: "2026-12-01T15:00:00.000Z",
};

describe("influencer page At a glance (FLOW-834)", () => {
  it("adds up the channels with a count, and none counted is unknown", () => {
    expect(followerTotal(sunnyRecord.channels)).toEqual({ total: 48200, counted: 1 });
    expect(followerTotal([{ followers: 48200 }, { followers: 12000 }])).toEqual({ total: 60200, counted: 2 });
    expect(followerTotal([{ followers: null }])).toEqual({ total: null, counted: 0 });
    expect(followerTotal([])).toEqual({ total: null, counted: 0 });
  });
  it("takes the latest post across the events, unknown without one", () => {
    expect(lastPostedOn([{ lastPostedOn: "2026-10-02" }, { lastPostedOn: null }, { lastPostedOn: "2026-11-03" }])).toBe("2026-11-03");
    expect(lastPostedOn([{ lastPostedOn: null }])).toBeNull();
    expect(lastPostedOn([])).toBeNull();
  });
});

describe("influencer page Edit (FLOW-834)", () => {
  it("sends only what changed: a new channel and the bio, never the star", () => {
    const draft = influencerDraftOf(sunnyRecord);
    expect(influencerPatchOf(sunnyRecord, draft)).toEqual({});
    const added = { ...newChannel("youtube"), handle: " @sunny.tv ", followers: 900 };
    const patch = influencerPatchOf(sunnyRecord, { ...draft, bio: "Street food and markets.", channels: [...draft.channels, added] });
    expect(Object.keys(patch).sort()).toEqual(["bio", "channels"]);
    expect(patch.bio).toBe("Street food and markets.");
    expect(patch.channels?.map((channel) => [channel.platform, channel.handle, channel.followers])).toEqual([
      ["instagram", "sunny.eats", 48200], ["tiktok", "sunny.eats", null], ["youtube", "@sunny.tv", 900],
    ]);
    expect(influencerPatchSchema.safeParse(patch).success).toBe(true);
  });
  it("leaves contact details hidden from the viewer alone", () => {
    const hidden = { ...sunnyRecord, email: null, phone: null };
    const draft = influencerDraftOf(hidden);
    expect(draft.email).toBeNull();
    expect(influencerPatchOf(hidden, { ...draft, area: " Queens " })).toEqual({ area: "Queens" });
    expect(firstProblem(draft, influencerChecks)).toBeNull();
  });
  it("names the first problem in reading order: the name, a channel's handle, then the email", () => {
    const draft = influencerDraftOf(sunnyRecord);
    const blank = newChannel();
    expect(firstProblem({ ...draft, name: " ", email: "nope", channels: [...draft.channels, blank] }, influencerChecks))
      .toEqual({ field: "name", message: "Name is required." });
    expect(firstProblem({ ...draft, email: "nope", channels: [...draft.channels, blank] }, influencerChecks))
      .toEqual({ field: `channels.${blank.key}.handle`, message: "Profile › Channel 3: enter the handle." });
    expect(firstProblem({ ...draft, email: "nope" }, influencerChecks))
      .toEqual({ field: "email", message: "Facts › Email: Enter a valid email address." });
  });
});
