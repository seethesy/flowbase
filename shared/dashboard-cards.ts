import { z } from "zod";

// A card a person can put on their own Dashboard, as the API lists it. What is
// in the list is worked out in shared/dashboard-library.ts.

// The drawn preview on a card's tile.
export const cardSketches = ["list", "table", "tiles", "chart", "calendar", "gallery", "note"] as const;
export type CardSketch = (typeof cardSketches)[number];

// A heading or page name. `id` is its nav wording key (nav.<id>), so it follows
// the sidebar's wording; null for one an Admin named (plain text).
const placeNameSchema = z.object({ id: z.string().nullable(), name: z.string() }).strict();
export const dashboardCardSchema = z
  .object({
    // The id a Dashboard layout names it by.
    id: z.string(),
    pageKey: z.string(),
    blockId: z.string(),
    title: z.string(),
    description: z.string(),
    sketch: z.enum(cardSketches),
    // The sidebar heading and page it comes from, and that page's address.
    // `groupId` keeps one heading's cards together.
    groupId: z.string(),
    group: placeNameSchema,
    page: placeNameSchema,
    path: z.string(),
  })
  .strict();
export type DashboardCard = z.infer<typeof dashboardCardSchema>;
// GET /api/home/dashboard-cards.
export const dashboardCardsSchema = z.array(dashboardCardSchema);
