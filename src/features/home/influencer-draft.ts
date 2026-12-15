import { email } from "../../../shared/schema-primitives";
import type { Influencer, InfluencerChannel, InfluencerPatch, InfluencerPlatform } from "../../../shared/influencers";

// The influencer's channels as rows to edit: Add influencer's form and the
// influencer page's Edit (FLOW-834) share them.
export type ChannelRow = { key: string; platform: InfluencerPlatform; handle: string; link: string; followers: number | null; followersReadOn: string | null };
let nextKey = 0;
export const newChannel = (platform: InfluencerPlatform = "instagram"): ChannelRow =>
  ({ key: `channel-${nextKey++}`, platform, handle: "", link: "", followers: null, followersReadOn: null });
export const channelRowsOf = (channels: readonly InfluencerChannel[]): ChannelRow[] =>
  channels.map((channel) => ({ key: channel.id, platform: channel.platform, handle: channel.handle, link: channel.link, followers: channel.followers, followersReadOn: channel.followersReadOn }));
export const channelInputsOf = (rows: readonly ChannelRow[]) =>
  rows.map(({ platform, handle, link, followers, followersReadOn }) => ({ platform, handle: handle.trim(), link: link.trim(), followers, followersReadOn }));

// The influencer page's Edit (FLOW-834): the name (the page title), the
// Profile card (niche, area, photo link, bio, channels), the Facts card's
// email, phone and Worked with us, and Notes. Email and phone are null for a
// viewer who may not see them, and are then left alone.
export type InfluencerDraft = {
  name: string;
  niche: string;
  area: string;
  photoUrl: string;
  bio: string;
  channels: ChannelRow[];
  email: string | null;
  phone: string | null;
  workedWithUs: boolean;
  notes: string;
};
export const influencerDraftOf = (influencer: Influencer): InfluencerDraft => ({
  name: influencer.name,
  niche: influencer.niche,
  area: influencer.area,
  photoUrl: influencer.photoUrl,
  bio: influencer.bio,
  channels: channelRowsOf(influencer.channels),
  email: influencer.email,
  phone: influencer.phone,
  workedWithUs: influencer.workedWithUs,
  notes: influencer.notes,
});

type Problem = { field: string; message: string };
// What Save changes checks, in reading order: the name, the Profile card's
// channels, then the Facts card's email.
export const influencerChecks: ((draft: InfluencerDraft) => Problem | null | false)[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => {
    const at = draft.channels.findIndex((row) => !row.handle.trim());
    return at >= 0 && { field: `channels.${draft.channels[at].key}.handle`, message: `Profile › Channel ${at + 1}: enter the handle.` };
  },
  (draft) => {
    if (draft.email === null) return null;
    const checked = email.safeParse(draft.email.trim());
    return !checked.success && { field: "email", message: `Facts › Email: ${checked.error.issues[0]?.message ?? "Enter a valid email address."}` };
  },
];

// One PATCH with only what changed since Edit started; the favorite star is
// never in it, so a star pressed meanwhile stays as it is.
export function influencerPatchOf(base: Influencer, draft: InfluencerDraft): InfluencerPatch {
  const before = influencerDraftOf(base);
  const changed = <K extends keyof InfluencerDraft>(key: K) => JSON.stringify(draft[key]) !== JSON.stringify(before[key]);
  return {
    ...(changed("name") && { name: draft.name.trim() }),
    ...(changed("niche") && { niche: draft.niche.trim() }),
    ...(changed("area") && { area: draft.area.trim() }),
    ...(changed("photoUrl") && { photoUrl: draft.photoUrl.trim() }),
    ...(changed("bio") && { bio: draft.bio }),
    ...(changed("channels") && { channels: channelInputsOf(draft.channels) }),
    ...(draft.email !== null && changed("email") && { email: draft.email.trim() }),
    ...(draft.phone !== null && changed("phone") && { phone: draft.phone.trim() }),
    ...(changed("workedWithUs") && { workedWithUs: draft.workedWithUs }),
    ...(changed("notes") && { notes: draft.notes }),
  };
}
