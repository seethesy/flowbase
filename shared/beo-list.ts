import { z } from "zod";
import { eventStatusSchema } from "./core-records";
import { id, timestamp } from "./schema-primitives";

// The BEOs tab: every event's BEO the viewer may open, one row each.
export const beoListWhens = ["upcoming", "past", "all"] as const;
export const beoListWhenSchema = z.enum(beoListWhens);
export type BeoListWhen = z.infer<typeof beoListWhenSchema>;
export const beoListWhenLabels: Record<BeoListWhen, string> = {
  upcoming: "Upcoming",
  past: "Past",
  all: "All",
};

// GET /api/beos?when=&owner=
export const beoListQuerySchema = z.object({
  when: beoListWhenSchema.default("upcoming"),
  owner: id.optional(),
});
export type BeoListQuery = z.infer<typeof beoListQuerySchema>;

export const beoListRowSchema = z.object({
  id,
  eventId: id,
  eventTitle: z.string(),
  eventStatus: eventStatusSchema,
  // The event's start, a UTC instant.
  eventStartsAt: timestamp,
  guestCount: z.number().int().nullable(),
  owner: z.object({ id, name: z.string() }).nullable(),
  lastEditedBy: z.object({ id, name: z.string() }).nullable(),
  updatedAt: timestamp,
  // The BEO's PDF in Documents, once it has been made.
  pdf: z.object({ documentId: id, name: z.string() }).nullable(),
});
export type BeoListRow = z.infer<typeof beoListRowSchema>;
