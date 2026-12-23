import { z } from "zod";

// The Marketing tabs that keep notes of their own: every tab but Notes itself.
// A tab's notes are notes docs placed on the tab (shared/notes.ts): Company
// notes, which everyone who sees Marketing reads and writes (marketing.read),
// and each person's own. They show in one place, Marketing › Notes' "Tab
// notes", where a picker chooses the tab.

export const areaNoteKeys = [
  "marketing.overview",
  "marketing.socials",
  "marketing.influencers",
  "marketing.content",
  "marketing.partners",
  "marketing.events",
  "marketing.orders",
  "marketing.seo",
  "marketing.website",
  "marketing.analytics",
] as const;
export const areaNoteKeySchema = z.enum(areaNoteKeys);
export type AreaNoteKey = z.infer<typeof areaNoteKeySchema>;

// The Marketing tab a note belongs to: "marketing.events" → "events".
export const areaNoteTab = (key: AreaNoteKey) => key.slice("marketing.".length);
