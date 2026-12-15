import { z } from "zod";
import {
  eventInfluencerListSchema,
  influencerActivityListSchema,
  influencerEventListSchema,
  influencerListSchema,
  influencerSchema,
  socialLeadListSchema,
  unpostedTagsSchema,
  type EventInfluencerInput,
  type EventInfluencerPatch,
  type InfluencerInput,
  type InfluencerPatch,
  type InfluencerPostInput,
} from "../../shared/influencers";
import { at, request } from "./core";

// Influencers (FLOW-782), their event tags (FLOW-784), the Social leads view
// (FLOW-783) and the page's activity (FLOW-809).
const archived = z.object({ id: z.string().uuid() });
export const influencersApi = {
  list: (options: { archived?: boolean } = {}) =>
    request(influencerListSchema, options.archived ? "/api/influencers?archived=true" : "/api/influencers"),
  get: (id: string) => request(influencerSchema, at("influencers", id)),
  create: (input: InfluencerInput) => request(influencerSchema, "/api/influencers", "POST", input),
  update: (id: string, patch: InfluencerPatch) => request(influencerSchema, at("influencers", id), "PATCH", patch),
  setFavorite: (id: string, favorite: boolean) => request(influencerSchema, at("influencers", id, "favorite"), "POST", { favorite }),
  setArchived: (id: string, isArchived: boolean) => request(archived, at("influencers", id, isArchived ? "archive" : "restore"), "POST", {}),
  events: (id: string) => request(influencerEventListSchema, at("influencers", id, "events")),
  activity: (id: string) => request(influencerActivityListSchema, at("influencers", id, "activity")),
  socialLeads: () => request(socialLeadListSchema, "/api/marketing/social-leads"),
  // Marketing › Overview's "Tagged, not posted yet".
  unposted: () => request(unpostedTagsSchema, "/api/influencers/unposted"),
};

// The event page's Influencers card: every answer is the event's whole list.
const link = (eventId: string, linkId: string, action = "") =>
  `${at("events", eventId, "influencers")}/${encodeURIComponent(linkId)}${action && `/${action}`}`;
export const eventInfluencersApi = {
  list: (eventId: string) => request(eventInfluencerListSchema, at("events", eventId, "influencers")),
  add: (eventId: string, input: EventInfluencerInput) => request(eventInfluencerListSchema, at("events", eventId, "influencers"), "POST", input),
  update: (eventId: string, linkId: string, patch: EventInfluencerPatch) => request(eventInfluencerListSchema, link(eventId, linkId), "PATCH", patch),
  remove: (eventId: string, linkId: string) => request(eventInfluencerListSchema, link(eventId, linkId), "DELETE"),
  addPost: (eventId: string, linkId: string, input: InfluencerPostInput) => request(eventInfluencerListSchema, link(eventId, linkId, "posts"), "POST", input),
  removePost: (eventId: string, linkId: string, postId: string) =>
    request(eventInfluencerListSchema, `${link(eventId, linkId, "posts")}/${encodeURIComponent(postId)}`, "DELETE"),
};
