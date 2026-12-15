import { Hono } from "hono";
import {
  eventInfluencerInputSchema,
  eventInfluencerPatchSchema,
  favoriteInputSchema,
  influencerInputSchema,
  influencerPatchSchema,
  influencerPostInputSchema,
} from "../../../shared/influencers";
import { requireActor, requirePermission, type ResolveActor } from "../../auth";
import { archiveRoutes, idParam, parseBody, queryParam, recordRunner, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import {
  addEventInfluencer,
  addInfluencerPost,
  createInfluencer,
  getInfluencer,
  listEventInfluencers,
  listInfluencerActivity,
  listInfluencerEvents,
  listInfluencers,
  listUnpostedTags,
  removeEventInfluencer,
  removeInfluencerPost,
  setFavorite,
  setInfluencerArchived,
  updateEventInfluencer,
  updateInfluencer,
} from "../../records/home/influencers";

// /api/influencers (FLOW-782, FLOW-784, FLOW-809): the Influencers list and
// page. marketing.read reads; marketing.write adds, edits, stars and deletes.
export function influencerRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.use("*", requireActor(options.resolveActor));
  const read = requirePermission("marketing.read");
  const write = requirePermission("marketing.write");
  const influencerId = (c: AppContext) => idParam(c, "Influencer");

  routes.get("/", read, async (c) =>
    c.json(await record(c, (db, actor) => listInfluencers(db, actor, { archived: queryParam(c, "archived") === "true" }))));
  routes.post("/", write, async (c) => {
    const input = await parseBody(c, influencerInputSchema);
    return c.json(await record(c, (db, actor) => createInfluencer(db, actor, input)), 201);
  });
  // Marketing › Overview's "Tagged, not posted yet" card. Before /:id.
  routes.get("/unposted", read, async (c) =>
    c.json(await record(c, (db, actor) => listUnpostedTags(db, actor))));
  routes.get("/:id", read, async (c) => {
    const id = influencerId(c);
    return c.json(await record(c, (db, actor) => getInfluencer(db, actor, id)));
  });
  routes.patch("/:id", write, async (c) => {
    const id = influencerId(c);
    const patch = await parseBody(c, influencerPatchSchema);
    return c.json(await record(c, (db, actor) => updateInfluencer(db, actor, id, patch)));
  });
  routes.post("/:id/favorite", write, async (c) => {
    const id = influencerId(c);
    const { favorite } = await parseBody(c, favoriteInputSchema);
    return c.json(await record(c, (db, actor) => setFavorite(db, actor, id, favorite)));
  });
  archiveRoutes(routes, record, { path: "/:id", what: "Influencer", guard: write, set: setInfluencerArchived });
  // FLOW-784: the page's Events table; FLOW-809: what was done with them.
  routes.get("/:id/events", read, async (c) => {
    const id = influencerId(c);
    return c.json(await record(c, (db, actor) => listInfluencerEvents(db, actor, id)));
  });
  routes.get("/:id/activity", read, async (c) => {
    const id = influencerId(c);
    return c.json(await record(c, (db, actor) => listInfluencerActivity(db, actor, id)));
  });
  return routes;
}

// /api/events/<id>/influencers (FLOW-784): the event page's Influencers card.
// Every answer is the event's whole list, so the card shows the saved state.
export function eventInfluencerRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  const read = requirePermission("marketing.read");
  const write = requirePermission("marketing.write");
  const eventId = (c: AppContext) => idParam(c, "Event");
  const linkId = (c: AppContext) => idParam(c, "Influencer tag", "linkId");

  routes.get("/:id/influencers", read, async (c) => {
    const id = eventId(c);
    return c.json(await record(c, (db, actor) => listEventInfluencers(db, actor, id)));
  });
  routes.post("/:id/influencers", write, async (c) => {
    const id = eventId(c);
    const input = await parseBody(c, eventInfluencerInputSchema);
    return c.json(await record(c, (db, actor) => addEventInfluencer(db, actor, id, input)), 201);
  });
  routes.patch("/:id/influencers/:linkId", write, async (c) => {
    const id = eventId(c);
    const link = linkId(c);
    const patch = await parseBody(c, eventInfluencerPatchSchema);
    return c.json(await record(c, (db, actor) => updateEventInfluencer(db, actor, id, link, patch)));
  });
  routes.delete("/:id/influencers/:linkId", write, async (c) => {
    const id = eventId(c);
    const link = linkId(c);
    return c.json(await record(c, (db, actor) => removeEventInfluencer(db, actor, id, link)));
  });
  routes.post("/:id/influencers/:linkId/posts", write, async (c) => {
    const id = eventId(c);
    const link = linkId(c);
    const input = await parseBody(c, influencerPostInputSchema);
    return c.json(await record(c, (db, actor) => addInfluencerPost(db, actor, id, link, input)), 201);
  });
  routes.delete("/:id/influencers/:linkId/posts/:postId", write, async (c) => {
    const id = eventId(c);
    const link = linkId(c);
    const postId = idParam(c, "Post", "postId");
    return c.json(await record(c, (db, actor) => removeInfluencerPost(db, actor, id, link, postId)));
  });
  return routes;
}
