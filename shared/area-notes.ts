import { z } from "zod";
import { text, timestamp } from "./schema-primitives";

// Shared notes on a working area (FLOW-341 A2): one text per Marketing tab but
// Notes itself (FLOW-779) that everyone who sees Marketing may type in
// (marketing.read), not only the Admin in live edit. The last save wins, and
// the note says who saved it. Movies and Other Events became Events (FLOW-779):
// migration 0173 moved both texts into its note. FLOW-853: the notes show and
// are edited in one place, Marketing › Notes' "Tab notes"; each tab's header
// links there. They stay stored per tab.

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

// GET /api/area-notes (FLOW-853): every tab note that has text, in tab order.
export const areaNoteListSchema = z.array(areaNoteSchema);

// The Marketing tab a note belongs to: "marketing.events" → "events".
export const areaNoteTab = (key: AreaNoteKey) => key.slice("marketing.".length);

export const areaNoteInputSchema = z.object({ body: text(20000) }).strict();
export type AreaNoteInput = z.infer<typeof areaNoteInputSchema>;
