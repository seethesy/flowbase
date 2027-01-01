import type { Context, MiddlewareHandler } from "hono";
import type { Bindings } from "./bindings";
import type { AppEnv } from "./hono";
import {
  CHANGED_AREAS_HEADER,
  CHANGED_EVENT,
  CHANGES_CHANNEL,
  CLIENT_HEADER,
  isClientId,
  type ChangeArea,
  type ChangedPing,
} from "../shared/realtime";
import { MESSAGE_EVENT, messagesTopic, type MessagePing } from "../shared/messages";
import { errorFields, ServiceError } from "./errors";

const READS = ["GET", "HEAD", "OPTIONS"];
// Writes that change no shared record: sign-in,
// a person's own notification read state and email preferences, and
// messages, whose pings go only to each conversation's members on
// their own topics (publishMessagePings), never to everyone.
const UNSHARED = /^\/api\/(auth|notifications|messages)\//;
// Writes that change nothing anyone else sees: the activity
// tracker's minute-by-minute session posts, a person's own Dashboard
// arrangement and action bar pin, the read-only regeneration previews, which
// only compute what a regeneration would do, and the document editors' locks,
// which the editor renews every 45 seconds and which no other screen shows
// (whoever opens the editor reads the lock then).
const NO_PING = [
  /^\/api\/time\/sessions\/?$/,
  /^\/api\/proposals\/[^/]+\/edit-lock\/?$/,
  /^\/api\/events\/[^/]+\/beo\/structured\/edit-lock\/?$/,
  // A person's own Dashboard arrangement.
  /^\/api\/home\/dashboard-layout\/?$/,
  // A person's own action bar pin.
  /^\/api\/home\/action-bar-pin\/?$/,
  // Speech to text: answers with text and keeps nothing anyone sees.
  /^\/api\/transcribe\/?$/,
  // An import's dry run only reports what the import would do.
  /^\/api\/imports\/dry-run\/?$/,
  // A person's own usage events: no screen shows them as they arrive.
  /^\/api\/app-usage\/events\/?$/,
  // The BEOs kept on a device: it reads, and is a POST to carry their ids.
  /^\/api\/offline-beos\/?$/,
  /^\/api\/events\/[^/]+\/planning\/outputs\/[^/]+\/preview\/?$/,
  /^\/api\/events\/[^/]+\/(pull-list|kitchen-menu)\/regenerate\/preview\/?$/,
];

// A write to this path pings nobody.
export const pingsNobody = (path: string) => UNSHARED.test(path) || NO_PING.some((pattern) => pattern.test(path));

// The areas a write changes, by the router's mount path: the first
// matching rule wins, so sub-paths that also change other areas come first. A
// handler adds more with `touches`. A path no rule covers pings without areas,
// which refetches everything; tests/worker/realtime.test.ts fails for a write
// route left without a rule.
const ROUTE_AREAS: [RegExp, ChangeArea[]][] = [
  [/^\/api\/admin\/users(\/|$)/, ["users", "staff"]],
  [/^\/api\/admin(\/|$)/, ["settings"]],
  // A lead's status change can make its event (with the client, the BEO and
  // the event's tasks) or move it, and takes the lead's proposals along.
  [/^\/api\/leads\/[^/]+\/status(\/|$)/, ["leads", "clients", "events", "proposals", "sales", "tasks", "inventory", "production"]],
  [/^\/api\/leads(\/|$)/, ["leads", "events", "proposals", "sales"]],
  [/^\/api\/ingest(\/|$)/, ["leads", "communications"]],
  // Square's message is only stored here; its job tells the open pages.
  [/^\/api\/webhooks(\/|$)/, ["settings"]],
  [/^\/api\/communications(\/|$)/, ["communications"]],
  [/^\/api\/(clients|venues)(\/|$)/, ["clients"]],
  // Checking a pull list line or editing its details changes only the
  // screens that show pull lines (a quantity or list change also touches
  // inventory, in the route). So does moving one, or changing the sections.
  [/^\/api\/events\/[^/]+\/pull-list\/lines\/[^/]+(\/(status|move))?\/?$/, ["pull-lists"]],
  [/^\/api\/events\/[^/]+\/pull-list\/groups(\/|$)/, ["pull-lists"]],
  // An event's kitchen menu, recipes and Drinks tab feed the kitchen screens.
  [/^\/api\/events\/[^/]+\/(kitchen-menu|recipes|drinks)(\/|$)/, ["events", "kitchen", "inventory", "tasks", "production"]],
  // Adding or removing a Menu or Pull List tab changes everything read from it.
  [/^\/api\/events\/[^/]+\/tabs(\/|$)/, ["events", "kitchen", "pull-lists", "inventory", "tasks", "production"]],
  // Guest restrictions show on the event, its kitchen menu and its BEO.
  [/^\/api\/events\/[^/]+\/guest-restrictions(\/|$)/, ["events", "kitchen"]],
  // An event's payment method, and a Finished one's revenue and costs, feed only
  // its own page; whether Marketing lists it feeds that list too.
  [/^\/api\/events\/[^/]+\/(financials|payment-method|marketing)(\/|$)/, ["events"]],
  [/^\/api\/events\/[^/]+\/(staff|timeline|trucks)(\/|$)/, ["events", "staff", "tasks", "production"]],
  // An event save can schedule planning (tasks and inventory holds) and the
  // production scan.
  // An event's move between Pending and Confirmed moves its lead.
  [/^\/api\/events\/[^/]+\/status(\/|$)/, ["events", "leads", "proposals", "sales", "tasks", "inventory", "production"]],
  [/^\/api\/(events|reservations|reservation-conflicts|beos|day-of|calendar)(\/|$)/, ["events", "tasks", "inventory", "production"]],
  [/^\/api\/google-calendar(\/|$)/, ["events", "settings"]],
  // Drink packages feed events' Drinks tabs.
  [/^\/api\/drink-packages(\/|$)/, ["settings", "inventory", "events"]],
  [/^\/api\/food-packages(\/|$)/, ["kitchen", "events"]],
  // An option is on its proposal's own page only, until it is applied.
  [/^\/api\/proposals\/[^/]+\/options(\/[^/]+(\/(name|restore))?)?\/?$/, ["proposals"]],
  [/^\/api\/proposals(\/|$)/, ["proposals", "leads", "events", "sales"]],
  [/^\/api\/approvals(\/|$)/, ["approvals", "proposals", "events"]],
  [/^\/api\/sales(\/|$)/, ["sales"]],
  [/^\/api\/(inventory|order-lists)(\/|$)/, ["inventory", "vendors"]],
  [/^\/api\/vendors(\/|$)/, ["vendors", "inventory"]],
  [/^\/api\/(recipes|kitchen)(\/|$)/, ["kitchen", "events"]],
  [/^\/api\/tasks(\/|$)/, ["tasks", "production"]],
  [/^\/api\/production(\/|$)/, ["production", "events"]],
  [/^\/api\/(documents|attachments|photos|sops)(\/|$)/, ["documents"]],
  [/^\/api\/staff(\/|$)/, ["staff", "users"]],
  [/^\/api\/time(\/|$)/, ["time", "staff"]],
  // Compensation: everyone's hours, what they earn and the payroll.
  [/^\/api\/(hours|earnings|staff-hours|payroll)(\/|$)/, ["pay"]],
  // Pay rates show in the directory too.
  [/^\/api\/(staff-pay|pay-settings)(\/|$)/, ["pay", "staff"]],
  // The skills people and positions have, which the directory and the staff
  // pickers show.
  [/^\/api\/skills(\/|$)/, ["staff"]],
  // Staffing › Schedule: someone's availability, the sheet's roles (an event's
  // staff slots), and its events (an ordinary event save; making one internal
  // archives its sales records).
  [/^\/api\/schedule\/(availability|unavailable)(\/|$)/, ["staff"]],
  [/^\/api\/schedule\/sheet\/events\/[^/]+\/roles(\/|$)/, ["events", "staff", "tasks", "production"]],
  [/^\/api\/schedule\/sheet\/events(\/|$)/, ["events", "leads", "proposals", "sales", "staff", "tasks", "inventory", "production"]],
  [/^\/api\/schedule(\/|$)/, ["events", "staff", "tasks", "production"]],
  // Address suggestions for events and venues.
  [/^\/api\/places(\/|$)/, ["events", "clients"]],
  // An invoice's total and balance feed its event's payments and financials.
  [/^\/api\/invoices(\/|$)/, ["events", "sales"]],
  // The price list and the templates proposals are built from.
  [/^\/api\/(pricing|document-templates)(\/|$)/, ["proposals"]],
  // Drafting an email from a template logs a communication.
  [/^\/api\/email-templates(\/|$)/, ["communications"]],
  // The switches of the emails the app sends to clients.
  [/^\/api\/automated-emails(\/|$)/, ["settings"]],
  [/^\/api\/(marketing|influencers)(\/|$)/, ["marketing"]],
  // The content library's files are attachments, which Photos and the event show.
  [/^\/api\/content(\/|$)/, ["documents", "marketing"]],
  [/^\/api\/help-guides(\/|$)/, ["documents"]],
  // Bulk delete, Undo and Delete permanently: the areas of the record's own
  // archive. Clear history can purge any type.
  [/^\/api\/deletions\/lead(\/|$)/, ["leads", "events", "proposals", "sales"]],
  [/^\/api\/deletions\/(client|venue)(\/|$)/, ["clients"]],
  [/^\/api\/deletions\/(event|beo)(\/|$)/, ["events", "tasks", "inventory", "production"]],
  [/^\/api\/deletions\/(vendor|inventory_item|order_list)(\/|$)/, ["inventory", "vendors"]],
  [/^\/api\/deletions\/recipe(\/|$)/, ["kitchen", "events"]],
  [/^\/api\/deletions\/staff_member(\/|$)/, ["staff", "users"]],
  [/^\/api\/deletions\/sop(\/|$)/, ["documents"]],
  [/^\/api\/deletions\/proposal(\/|$)/, ["proposals", "leads", "events", "sales"]],
  [/^\/api\/deletions(\/|$)/, ["settings"]],
  // Everything the import modules write: events with their leads and clients,
  // inventory with its vendors, and recipes.
  [/^\/api\/imports(\/|$)/, ["events", "leads", "clients", "proposals", "sales", "tasks", "inventory", "vendors", "kitchen", "production"]],
  // Roles and permissions change what everyone may see; removing a role moves
  // the people who hold it, so their sessions re-check too.
  [/^\/api\/roles(\/|$)/, ["settings", "users", "staff"]],
  [/^\/api\/(settings|permissions)(\/|$)/, ["settings"]],
  // The App analytics collection switch, and Analytics' yearly targets.
  [/^\/api\/(app-usage|analytics)(\/|$)/, ["settings"]],
  [/^\/api\/notes(\/|$)/, ["notes"]],
  [/^\/api\/(layout|layout-palette)(\/|$)/, ["layout"]],
  [/^\/api\/copy(\/|$)/, ["copy"]],
];
export function routeAreas(path: string): ChangeArea[] | null {
  return ROUTE_AREAS.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}

// A handler's write also changes these areas.
export function touches(c: Context<AppEnv>, ...areas: ChangeArea[]) {
  c.set("areas", [...(c.get("areas") ?? []), ...areas]);
}
// The handler's write changed nothing (a reset of what was never saved): no
// ping, and the browser that sent it marks nothing stale.
export function unchanged(c: Context<AppEnv>) {
  c.set("unchanged", true);
}

// The write changed something only this person may know of (their personal
// note): the ping goes to their own topic, and nobody else hears of it.
export function onlyFor(c: Context<AppEnv>, userId: string) {
  c.set("onlyFor", userId);
}

// Sends the "changed" ping through Supabase Realtime's broadcast REST
// endpoint, to everyone or on one person's own topic. Without Supabase configured it does nothing; clients then rely on
// the 30-second polling fallback.
export async function publishChanged(
  env: Bindings | undefined,
  areas: ChangeArea[] | null = null,
  send: typeof fetch = fetch,
  origin?: string,
  userId?: string,
) {
  if (!env?.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return;
  const payload: ChangedPing = {
    at: new Date().toISOString(),
    ...(areas && { areas }),
    ...(isClientId(origin) && { origin }),
  };
  const response = await send(
    `${env.SUPABASE_URL.replace(/\/$/, "")}/realtime/v1/api/broadcast`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.SUPABASE_SECRET_KEY,
        // A legacy service-role key is a JWT and also goes in Authorization;
        // a new sb_secret_ key is accepted only as the apikey.
        ...(!env.SUPABASE_SECRET_KEY.startsWith("sb_") && {
          Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
        }),
      },
      body: JSON.stringify({
        // A private channel: only signed-in staff may listen, and only
        // this secret-key call may send.
        messages: [{ topic: userId ? messagesTopic(userId) : CHANGES_CHANNEL, event: CHANGED_EVENT, payload, private: true }],
      }),
    },
  );
  if (!response.ok)
    throw new ServiceError(`Realtime broadcast failed (${response.status}).`);
}

// Tells each of `userIds` that a conversation changed, on their own
// private topic (flowbase-messages:<user id>; drizzle/0181 lets a session join
// only its own). The ping names the conversation, never a message's text. One
// request carries up to 100 people.
export async function publishMessagePings(
  env: Bindings | undefined,
  conversationId: string,
  userIds: readonly string[],
  send: typeof fetch = fetch,
) {
  if (!env?.SUPABASE_URL || !env.SUPABASE_SECRET_KEY || !userIds.length) return;
  const payload: MessagePing = { at: new Date().toISOString(), conversationId };
  const people = [...new Set(userIds)];
  for (let start = 0; start < people.length; start += 100) {
    const response = await send(
      `${env.SUPABASE_URL.replace(/\/$/, "")}/realtime/v1/api/broadcast`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: env.SUPABASE_SECRET_KEY,
          ...(!env.SUPABASE_SECRET_KEY.startsWith("sb_") && {
            Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
          }),
        },
        body: JSON.stringify({
          messages: people.slice(start, start + 100).map((userId) => ({
            topic: messagesTopic(userId), event: MESSAGE_EVENT, payload, private: true,
          })),
        }),
      },
    );
    if (!response.ok)
      throw new ServiceError(`Realtime broadcast failed (${response.status}).`);
  }
}

const setAreasHeader = (c: Context<AppEnv>, areas: ChangeArea[]) => {
  try {
    c.res.headers.set(CHANGED_AREAS_HEADER, areas.join(","));
  } catch {
    // A response with immutable headers keeps the browser's fallback.
  }
};

// After a successful API write, announce it with the areas it changed. Handlers
// commit their transaction before they respond, so a 2xx means the change is
// committed; a rolled-back write answers with an error and sends nothing. The
// ping never delays or fails the response: it runs after it (waitUntil) and
// failures are only logged.
export type Publish = (env: Bindings | undefined, areas: ChangeArea[] | null, origin?: string, userId?: string) => Promise<void>;
export const publishPing: Publish = (env, areas, origin, userId) => publishChanged(env, areas, fetch, origin, userId);
export function announceChanges(
  publish: Publish = publishPing,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await next();
    if (c.res.status < 200 || c.res.status >= 300) return;
    // A request that changes nothing shared itself still tells of what it
    // touched (someone's first sign-in, on whichever request came first).
    const quiet = READS.includes(c.req.method) || UNSHARED.test(c.req.path);
    if (quiet && !c.get("areas")?.length) return;
    if (!quiet && (c.get("unchanged") || pingsNobody(c.req.path))) {
      setAreasHeader(c, []);
      return;
    }
    const declared = quiet ? [] : routeAreas(c.req.path);
    const areas = declared ? [...new Set([...declared, ...(c.get("areas") ?? [])])] : null;
    if (areas) setAreasHeader(c, areas);
    // The tab that saved, so it skips refetching its own change.
    const origin = c.req.header(CLIENT_HEADER);
    const from = isClientId(origin) ? origin : undefined;
    const userId = c.get("onlyFor");
    const sent = (userId ? publish(c.env, areas, from, userId) : from ? publish(c.env, areas, from) : publish(c.env, areas)).catch((error: unknown) =>
      console.error(
        JSON.stringify({
          event: "realtime_ping_failed",
          requestId: c.get("requestId"),
          ...errorFields(error),
        }),
      ),
    );
    let ctx: { waitUntil: (promise: Promise<unknown>) => void } | undefined;
    try {
      ctx = c.executionCtx;
    } catch {
      // No execution context outside the Workers runtime (tests): wait here.
    }
    if (ctx) ctx.waitUntil(sent);
    else await sent;
  };
}
