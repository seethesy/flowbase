import { z } from "zod";
import { beoViewSchema } from "./beo";
import { eventSchema } from "./core-records";
import { pullListKeySchema } from "./pull-list";
import { id, timestamp } from "./schema-primitives";
import { structuredBeoSchema } from "./structured-beo";

// Reading BEOs with no signal (ADR-18): the BEOs a person chose to keep on their
// device, as their role may see them.

// The most BEOs one request answers; the browser asks for them a few at a time.
export const MAX_OFFLINE_BEOS = 10;

// POST /api/offline-beos: the chosen BEOs, by id. It reads, and is a POST only to
// carry the ids. A BEO that was replaced answers with the one that took its place.
// One that was deleted, or that the person may not open, is left out, and its copy
// is then removed from the device.
export const offlineBeosInputSchema = z.object({ beoIds: z.array(id).min(1).max(MAX_OFFLINE_BEOS) }).strict();

export const offlineBeoSchema = z.object({
  event: eventSchema,
  beo: beoViewSchema,
  // What its pages and its PDF are drawn from, with links to its pictures.
  document: structuredBeoSchema,
  // The pull lists they may check lines off, also with no signal.
  checks: z.array(pullListKeySchema).default([]),
});
export type OfflineBeo = z.infer<typeof offlineBeoSchema>;

export const offlineBeosSchema = z.object({
  syncedAt: timestamp,
  beos: z.array(offlineBeoSchema),
});
export type OfflineBeos = z.infer<typeof offlineBeosSchema>;
