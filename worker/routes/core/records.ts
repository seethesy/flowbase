import { internalArchiveCounts } from "../../records/events/internal-events";
import { Hono } from "hono";
import { eventCardChoiceInputSchema } from "../../../shared/event-cards";
import { eventTabInputSchema, eventTabSchema } from "../../../shared/event-tabs";
import { eventMarketingInputSchema, posterInputSchema } from "../../../shared/marketing-events";
import { eventPaymentMethodInputSchema } from "../../../shared/payments";
import { eventActivityFilterSchema } from "../../../shared/event-activity";
import { eventActivity } from "../../records/events/event-activity";
import { guestRestrictionsInputSchema } from "../../../shared/guest-restrictions";
import { getEventCards, setEventCards } from "../../records/events/event-cards";
import { setEventTab } from "../../records/events/event-tab-changes";
import { ensureEventDoc, getEventDocs } from "../../records/events/event-docs";
import { creatableEventDocTypeSchema } from "../../../shared/event-hub";
import { linkedInventoryLines } from "../../records/events/linked-inventory";
import {
  clientCreateSchema,
  clientInputSchema,
  eventInputSchema,
  eventUpdateSchema,
  eventPeriodSchema,
  eventStatusSchema,
  eventTransitionSchema,
  venueInputSchema,
} from "../../../shared/core-records";
import { id as uuid, localDate, withVersion } from "../../../shared/schema-primitives";
import { requireActor, requireAnyPermission, requirePermission, type ResolveActor } from "../../auth";
import {
  archiveRoutes,
  historyRoute,
  ApiError,
  idParam,
  pageRequest,
  parseBody,
  queryList,
  queryParam,
  recordRunner,
  sendPage,
  type AppContext,
  type AppEnv,
  type RunWithDb,
  notFound,
} from "../../hono";
import {
  clientHistory,
  createClient,
  getClient,
  listClients,
  setClientArchived,
  updateClient,
} from "../../records/sales/clients";
import {
  createEvent,
  eventHistory,
  eventStatusChanges,
  getEvent,
  getEventHub,
  listEvents,
  overrideEventStatus,
  setEventArchived,
  setEventMarketing,
  setEventPaymentMethod,
  setEventPoster,
  setGuestRestrictions,
  updateEvent,
} from "../../records/events/events";
import { touches } from "../../realtime";
import {
  createVenue,
  getVenue,
  listVenues,
  setVenueArchived,
  updateVenue,
  venueHistory,
} from "../../records/sales/venues";

// Core records API (with history): /api/clients, /api/venues, /api/events. Every
// route needs a signed-in user; records the user can't see answer 404.
export function recordRoutes(options: {
  withDb?: RunWithDb;
  resolveActor?: ResolveActor;
}) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  // Mounted at /api, so the sign-in check is scoped to these resources only.
  const signedIn = requireActor(options.resolveActor);
  for (const resource of ["clients", "venues", "events"])
    routes.use(`/${resource}`, signedIn).use(`/${resource}/*`, signedIn);
  const flag = (c: AppContext, key: string) => c.req.query(key) === "true";

  routes.get("/clients", requirePermission("clients.read"), async (c) =>
    sendPage(
      c,
      await record(c, (db, actor) =>
        listClients(
          db,
          actor,
          {
            archived: flag(c, "archived"),
            flagged: flag(c, "flagged"),
            search: queryParam(c, "search"),
          },
          pageRequest(c),
        ),
      ),
    ),
  );
  routes.get("/clients/:id", requirePermission("clients.read"), async (c) => {
    const id = idParam(c, "Client");
    return c.json(await record(c, (db, actor) => getClient(db, actor, id)));
  });
  // Record history: read-only for anyone who can see the record. There
  // are deliberately no routes that change or remove audit rows.
  for (const [resource, what, read] of [
    ["clients", "Client", clientHistory],
    ["venues", "Venue", venueHistory],
    ["events", "Event", eventHistory],
  ] as const)
    historyRoute(routes, record, { path: `/${resource}/:id`, what, guard: requirePermission(`${resource}.read`), read });
  routes.post("/clients", requirePermission("clients.write"), async (c) => {
    const input = await parseBody(c, clientCreateSchema);
    return c.json(
      await record(c, (db, actor) => createClient(db, actor, input)),
      201,
    );
  });
  routes.put("/clients/:id", requirePermission("clients.write"), async (c) => {
    const id = idParam(c, "Client");
    const input = await parseBody(c, withVersion(clientInputSchema));
    return c.json(
      await record(c, (db, actor) => updateClient(db, actor, id, input)),
    );
  });
  archiveRoutes(routes, record, { path: "/clients/:id", what: "Client", guard: requirePermission("clients.write"), set: setClientArchived });
  archiveRoutes(routes, record, { path: "/venues/:id", what: "Venue", guard: requirePermission("venues.write"), set: setVenueArchived });
  archiveRoutes(routes, record, { path: "/events/:id", what: "Event", guard: requirePermission("events.write"), set: setEventArchived });

  routes.get("/venues", requirePermission("venues.read"), async (c) =>
    sendPage(
      c,
      await record(c, (db, actor) =>
        listVenues(
          db,
          actor,
          { archived: flag(c, "archived"), search: queryParam(c, "search") },
          pageRequest(c),
        ),
      ),
    ),
  );
  routes.get("/venues/:id", requirePermission("venues.read"), async (c) => {
    const id = idParam(c, "Venue");
    return c.json(await record(c, (db, actor) => getVenue(db, actor, id)));
  });
  routes.post("/venues", requirePermission("venues.write"), async (c) => {
    const input = await parseBody(c, venueInputSchema);
    return c.json(
      await record(c, (db, actor) => createVenue(db, actor, input)),
      201,
    );
  });
  routes.put("/venues/:id", requirePermission("venues.write"), async (c) => {
    const id = idParam(c, "Venue");
    const input = await parseBody(c, withVersion(venueInputSchema));
    return c.json(
      await record(c, (db, actor) => updateVenue(db, actor, id, input)),
    );
  });

  routes.get("/events", requirePermission("events.read"), async (c) => {
    const filter = {
      archived: flag(c, "archived"),
      clientId: queryParam(c, "clientId"),
      venueId: queryParam(c, "venueId"),
      from: queryParam(c, "from"),
      to: queryParam(c, "to"),
      search: queryParam(c, "search"),
      period: eventPeriodSchema.safeParse(c.req.query("period")).data,
      // ?heading=events: only what the Events heading lists (Canceled only
      // when ?status= names it).
      heading: c.req.query("heading") === "events" ? ("events" as const) : undefined,
      // ?id=a&id=b: these events, whatever their status.
      ids: queryList(c, "id", uuid),
      // ?order=coming: the coming events first, for a list to pick from.
      order: c.req.query("order") === "coming" ? ("coming" as const) : undefined,
      // ?status=a,b: events in any of these statuses; unknown values are ignored.
      statuses: (c.req.query("status") ?? "")
        .split(",")
        .flatMap((value) => eventStatusSchema.safeParse(value).data ?? []),
    };
    for (const key of ["clientId", "venueId"] as const)
      if (filter[key] && !uuid.safeParse(filter[key]).success)
        return sendPage(c, { rows: [], next: null });
    for (const key of ["from", "to"] as const)
      if (filter[key] && !localDate.safeParse(filter[key]).success)
        filter[key] = undefined;
    return sendPage(
      c,
      await record(c, (db, actor) =>
        listEvents(db, actor, filter, pageRequest(c)),
      ),
    );
  });
  routes.get("/events/:id", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    // The event with its linked inventory items.
    return c.json(await record(c, async (db, actor) => ({
      ...(await getEvent(db, actor, id)),
      linkedInventory: await linkedInventoryLines(db, actor, id),
    })));
  });
  // The event hub: the event, its client and the sections the user may see.
  routes.get("/events/:id/hub", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getEventHub(db, actor, id)));
  });
  // The event's Cards dropdown. Anyone who can open the event reads
  // which cards it hides; Events write ticks and unticks them.
  routes.get("/events/:id/cards", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getEventCards(db, actor, id)));
  });
  routes.put("/events/:id/cards", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, eventCardChoiceInputSchema);
    return c.json(await record(c, (db, actor) => setEventCards(db, actor, id, input)));
  });
  // A tab of the Menu or Pull List card, added or removed: Food and Drinks by
  // Events write, the pull lists by whoever edits them (setEventTab).
  routes.put("/events/:id/tabs/:tab", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    const tab = eventTabSchema.safeParse(c.req.param("tab"));
    if (!tab.success) throw notFound("Tab");
    const { on } = await parseBody(c, eventTabInputSchema);
    return c.json(await record(c, (db, actor) => setEventTab(db, actor, id, tab.data, on)));
  });
  // The event's current poster, one of its files. Events write or
  // marketing.write (the Marketing team keeps posters).
  routes.put("/events/:id/poster", requireAnyPermission("events.write", "marketing.write"), async (c) => {
    const id = idParam(c, "Event");
    const { attachmentId } = await parseBody(c, posterInputSchema);
    return c.json(await record(c, (db, actor) => setEventPoster(db, actor, id, attachmentId)));
  });
  // Whether Marketing › Events lists the event, from the event page's More.
  routes.put("/events/:id/marketing", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const { marketing } = await parseBody(c, eventMarketingInputSchema);
    return c.json(await record(c, (db, actor) => setEventMarketing(db, actor, id, marketing)));
  });
  // The event's preferred payment method, picked on its Financials card.
  routes.put("/events/:id/payment-method", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const { paymentMethod } = await parseBody(c, eventPaymentMethodInputSchema);
    return c.json(await record(c, (db, actor) => setEventPaymentMethod(db, actor, id, paymentMethod)));
  });
  // The guests' allergies and dietary needs (the Guest restrictions card).
  routes.put("/events/:id/guest-restrictions", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, guestRestrictionsInputSchema);
    return c.json(await record(c, (db, actor) => setGuestRestrictions(db, actor, id, input)));
  });
  // The event's documents and what the viewer may do with each.
  routes.get("/events/:id/docs", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, (db, actor) => getEventDocs(db, actor, id)));
  });
  // The Documents menu makes a missing Proposal, BEO or Invoice
  // (once; a repeat answers the one already there) and answers its link.
  routes.post("/events/:id/docs/:type/ensure", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    const type = creatableEventDocTypeSchema.safeParse(c.req.param("type"));
    if (!type.success) throw new ApiError(404, "NOT_FOUND", "Choose a proposal, BEO or invoice.");
    return c.json(await record(c, (db, actor) => ensureEventDoc(db, actor, id, type.data)));
  });
  routes.post("/events", requirePermission("events.write"), async (c) => {
    const input = await parseBody(c, eventInputSchema);
    return c.json(
      await record(c, (db, actor) => createEvent(db, actor, input, { book: true })),
      201,
    );
  });
  routes.put("/events/:id", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    const input = await parseBody(c, withVersion(eventUpdateSchema));
    return c.json(
      await record(c, async (db, actor) => {
        const event = await updateEvent(db, actor, id, input);
        // The phone and email of its client.
        if (input.clientContact) touches(c, "clients");
        return event;
      }),
    );
  });
  // What turning Internal on would archive, for the app's confirm.
  routes.get("/events/:id/internal-archive", requirePermission("events.write"), async (c) => {
    const id = idParam(c, "Event");
    return c.json(await record(c, async (db, actor) => {
      await getEvent(db, actor, id);
      return internalArchiveCounts(db, id);
    }));
  });
  // Manual status changes: Admin or the event's salesperson, checked per
  // event in shared/event-lifecycle.ts. Automatic moves have no route.
  routes.post(
    "/events/:id/status",
    requirePermission("events.status"),
    async (c) => {
      const id = idParam(c, "Event");
      const input = await parseBody(c, eventTransitionSchema);
      return c.json(
        await record(c, (db, actor) => overrideEventStatus(db, actor, id, input)),
      );
    },
  );
  // The event page's History: the event, its menu, staffing, timeline, payments and files
  // in one list, narrowed to one of them by ?filter=.
  routes.get("/events/:id/activity", requirePermission("events.read"), async (c) => {
    const id = idParam(c, "Event");
    const filter = eventActivityFilterSchema.catch("all").parse(queryParam(c, "filter"));
    return sendPage(c, await record(c, (db, actor) => eventActivity(db, actor, id, filter, pageRequest(c))));
  });
  routes.get(
    "/events/:id/status-history",
    requirePermission("events.read"),
    async (c) => {
      const id = idParam(c, "Event");
      return sendPage(
        c,
        await record(c, (db, actor) =>
          eventStatusChanges(db, actor, id, pageRequest(c)),
        ),
      );
    },
  );
  return routes;
}
