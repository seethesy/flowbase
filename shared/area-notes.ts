import { z } from "zod";
import { text, timestamp } from "./schema-primitives";

// Shared notes on a working area's page: every Marketing tab but
// Notes itself has one Notes card that everyone who sees the tab may
// type in (marketing.read), not only the Admin in live edit. One text per tab;
// the last save wins, and the card says who saved it. Movies and Other Events
// became Events: migration 0173 moved both texts into its note.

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

export const areaNoteSchema = z.object({
  key: areaNoteKeySchema,
  body: z.string(),
  // Null until someone saves.
  updatedAt: timestamp.nullable(),
  updatedByName: z.string().nullable(),
});
export type AreaNote = z.infer<typeof areaNoteSchema>;

export const areaNoteInputSchema = z.object({ body: text(20000) }).strict();
export type AreaNoteInput = z.infer<typeof areaNoteInputSchema>;
