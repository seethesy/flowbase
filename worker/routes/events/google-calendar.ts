import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { STATE_TTL_MS } from "../../google/crypto";
import { calendarRangeSchema } from "../../../shared/calendar";
import { googleConnectResultPath } from "../../../shared/google-calendar";
import { requirePermission } from "../../auth";
import { ApiError, recordRunner, runDb, type AppEnv, type RunWithDb } from "../../hono";
import {
  completeConnect,
  disconnect,
  googleStatus,
  overlayEvents,
  startConnect,
} from "../../records/events/google-calendar";
import { errorFields } from "../../errors";

// Per-user Google Calendar, mounted at /api/google-calendar. Every
// route answers the signed-in person about their own Google account only. The
// callback is a plain browser redirect from Google, so it skips the bearer
// check (app.ts) and identifies the user by the signed state instead. The
// state only works in the browser that started the connect: /connect sets a
// random binding cookie scoped to the callback, and the state carries its hash.
// SameSite=Lax still sends it on Google's top-level redirect.
const BROWSER_COOKIE = "flowbase_google_connect";
const CALLBACK_PATH = "/api/google-calendar/callback";

export function googleCalendarRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/callback", async (c) => {
    const path = await runDb(options.withDb, c, (db) =>
      completeConnect(db, c.env, {
        code: c.req.query("code"),
        state: c.req.query("state"),
        error: c.req.query("error"),
        browser: getCookie(c, BROWSER_COOKIE),
      }),
    ).catch((error) => {
      console.error(JSON.stringify({ event: "google_connect_failed", requestId: c.get("requestId"), ...errorFields(error) }));
      return googleConnectResultPath("failed");
    });
    deleteCookie(c, BROWSER_COOKIE, { path: CALLBACK_PATH, secure: true, httpOnly: true, sameSite: "Lax" });
    const base = (c.env?.APP_URL ?? "").replace(/\/$/, "");
    return c.redirect(`${base}${path}`, 302);
  });
  routes.get("/", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => googleStatus(db, c.env, actor))),
  );
  routes.post("/connect", requirePermission("events.read"), async (c) => {
    const { url, browser } = await startConnect(c.env, c.get("actor"));
    setCookie(c, BROWSER_COOKIE, browser, {
      path: CALLBACK_PATH,
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      maxAge: STATE_TTL_MS / 1000,
    });
    return c.json({ url });
  });
  routes.delete("/", requirePermission("events.read"), async (c) =>
    c.json(await record(c, (db, actor) => disconnect(db, c.env, actor))),
  );
  routes.get("/events", requirePermission("events.read"), async (c) => {
    const range = calendarRangeSchema.safeParse(c.req.query());
    if (!range.success)
      throw new ApiError(400, "INVALID_REQUEST", range.error.issues[0]?.message ?? "Invalid calendar range.");
    return c.json({
      events: await record(c, (db, actor) => overlayEvents(db, c.env, actor, range.data)),
    });
  });
  return routes;
}
