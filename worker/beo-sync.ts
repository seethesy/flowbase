import type { MiddlewareHandler } from "hono";
import { afterResponseDb, type AppEnv, type RunWithDb } from "./hono";
import type { Publish } from "./realtime";
import { syncBeo } from "./records/beo/beo";
import { errorFields } from "./errors";

// After any successful write under /api/events/<id> (the event itself,
// its kitchen menu, roster, timeline or pull list) or to its Kitchen BEO
// (/api/kitchen/events/<id>, which can change Food Ready By), compares the event's BEO with
// its last snapshot, so every edit is logged on the BEO and its PDF made again.
// The BEO's own routes check themselves. A failed check is logged and
// never fails the edit that was already saved: the next check compares against
// the same snapshot, so nothing is lost. Events without a BEO cost one query.
//
// The check runs after the response (it assembles the whole BEO, which
// a pull list check shouldn't wait for). When it records a change, a second
// "changed" ping tells open BEO screens to show it.
const eventPath = /^\/api\/(?:kitchen\/)?events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/(.*))?$/i;

export const beoSync =
  (withDb: RunWithDb | undefined, publish?: Publish): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    await next();
    if (!withDb || ["GET", "HEAD", "OPTIONS"].includes(c.req.method) || c.res.status >= 400) return;
    const match = eventPath.exec(c.req.path);
    if (!match || /^beo(\/|$)/.test(match[2] ?? "")) return;
    const actor = c.get("actor");
    if (!actor) return;
    const eventId = match[1];
    await afterResponseDb(
      c,
      withDb,
      async (db) => {
        const synced = await db.transaction((tx) => syncBeo(tx, actor, eventId));
        if (synced?.changed) await publish?.(c.env, ["events"]);
      },
      (error) =>
        console.error(
          JSON.stringify({
            event: "beo_sync_failed",
            eventId,
            ...errorFields(error),
          }),
        ),
    );
  };
