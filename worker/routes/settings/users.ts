import { Hono } from "hono";
import { createClient } from "@supabase/supabase-js";
import {
  authConfigSchema,
  inviteInputSchema,
  userEmailChangeSchema,
  userActionSchema,
} from "../../../shared/users";
import { id as uuid } from "../../../shared/schema-primitives";
import { requirePermission } from "../../auth";
import {
  ApiError,
  parseBody,
  recordRunner,
  type AppEnv,
  type RunWithDb,
} from "../../hono";
import { changeUser, changeUserEmail, dismissTrackingNotice, dismissVersionNotice, inviteUser, listUsers, saveAnimations, saveAppearance, saveShortcuts, saveSounds, toUser, trackingNoticeSeen, userAnimations, userAppearance, userShortcuts, userSounds, versionNoticeSeen } from "../../records/settings/users";
import { appearanceSchema } from "../../../shared/appearance";
import { soundsChangeSchema } from "../../../shared/sounds";
import { animationsSchema } from "../../../shared/animations";
import { shortcuts, shortcutsSchema } from "../../../shared/shortcuts";
import { badShortcut } from "../../../shared/shortcut-rules";
import { versionNoticeDismissSchema } from "../../../shared/changelog";
import { users } from "../../db/schema";
import { eq } from "drizzle-orm";
import type { Bindings } from "../../bindings";
import { emailProviderFromEnv, EmailSendError } from "../../notifications/email";

// The sign-in email for someone who already has a sign-in. Flowbase
// accepts only Google sessions, so the link opens the app's sign-in page.
function signInLinkEmail(appUrl: string) {
  const url = `${appUrl.replace(/\/$/, "")}/`;
  const body = "You already have a Flowbase sign-in. Open Flowbase and choose Continue with Google with this email address.";
  return {
    subject: "Sign in to Flowbase",
    text: `${body}\n\nSign in: ${url}`,
    html: `<p>${body}</p><p><a href="${url}">Sign in to Flowbase</a></p>`,
  };
}

// What Supabase answered when it couldn't send. The log line holds
// the error and the request id, never the address.
type AuthFailure = { status?: number; code?: string; message?: string };
const mailSettingsBroken = (error: AuthFailure) =>
  (error.status ?? 0) >= 500 || /\bsmtp\b|\b535\b|sending .*email/i.test(error.message ?? "");
const signInExists = (error: AuthFailure) => error.code === "email_exists";

export type InviteDelivery = "invite" | "sign_in_link";

function mailer(env: Bindings, requestId: string) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY || !env.APP_URL)
    throw new ApiError(
      503,
      "INVITES_NOT_CONFIGURED",
      "Invitation delivery is not configured.",
    );
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const fail = (step: string, error: AuthFailure, settings = mailSettingsBroken(error)): never => {
    console.error(JSON.stringify({
      event: "invite_delivery_failed",
      requestId,
      step,
      status: error.status ?? null,
      code: error.code ?? null,
      message: error.message ?? null,
    }));
    if (settings)
      throw new ApiError(
        502,
        "INVITE_MAIL_SETTINGS",
        "The invitation is saved, but email sending is set up wrong, so it couldn't be sent. An Admin must fix the mail settings.",
      );
    throw new ApiError(
      502,
      "INVITE_DELIVERY_FAILED",
      "The invitation is saved, but its email couldn't be sent. Use Resend invite to retry.",
    );
  };
  const appUrl = env.APP_URL;
  const notifications = emailProviderFromEnv(env);
  return async (user: { id: string; email: string }): Promise<InviteDelivery> => {
    const { error } = await client.auth.admin.inviteUserByEmail(user.email, {
      redirectTo: appUrl,
    });
    if (!error) return "invite";
    if (!signInExists(error)) return fail("invite", error);
    // They already have a sign-in: send a sign-in link instead, through the
    // app's own email provider when it is set up, otherwise Supabase's.
    if (notifications) {
      try {
        await notifications.send({
          to: user.email,
          ...signInLinkEmail(appUrl),
          idempotencyKey: `sign-in-link:${user.id}:${requestId}`,
        });
      } catch (cause) {
        // The provider refusing a send is a settings problem (key, sender).
        const status = cause instanceof EmailSendError ? cause.status : undefined;
        return fail("sign_in_link", { status, message: (cause as Error).message }, true);
      }
      return "sign_in_link";
    }
    const link = await client.auth.signInWithOtp({
      email: user.email,
      options: { shouldCreateUser: false, emailRedirectTo: appUrl },
    });
    if (link.error) return fail("sign_in_link", link.error);
    return "sign_in_link";
  };
}

export function authRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/config", (c) => {
    const config = authConfigSchema.safeParse({
      url: c.env?.SUPABASE_URL,
      publishableKey: c.env?.SUPABASE_PUBLISHABLE_KEY,
      devSite: c.env?.DEV_SITE === "true",
    });
    c.header("Cache-Control", "no-store");
    if (!config.success)
      throw new ApiError(
        503,
        "AUTH_NOT_CONFIGURED",
        "Sign-in is not configured.",
      );
    return c.json(config.data);
  });
  routes.get("/me", requirePermission("auth.read"), async (c) => {
    const user = await record(c, async (db, actor) => {
      const [row] = await db
        .select()
        .from(users)
        .where(eq(users.id, actor.userId));
      if (!row)
        throw new ApiError(401, "UNAUTHENTICATED", "Sign-in is required.");
      return toUser(row);
    });
    c.header("Cache-Control", "no-store");
    return c.json(user);
  });
  // The time tracking notice, dismissed once per person.
  routes.get("/tracking-notice", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => trackingNoticeSeen(db, actor)));
  });
  routes.post("/tracking-notice/dismiss", requirePermission("auth.read"), async (c) =>
    c.json(await record(c, (db, actor) => dismissTrackingNotice(db, actor))),
  );
  // The after-update note, shown once per version per person.
  routes.get("/version-notice", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => versionNoticeSeen(db, actor)));
  });
  routes.post("/version-notice/dismiss", requirePermission("auth.read"), async (c) => {
    const { version } = await parseBody(c, versionNoticeDismissSchema);
    return c.json(await record(c, (db, actor) => dismissVersionNotice(db, actor, version)));
  });
  // The person's Appearance (Light, Dark or Match my device).
  routes.get("/appearance", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => userAppearance(db, actor)));
  });
  routes.put("/appearance", requirePermission("auth.read"), async (c) => {
    const { appearance } = await parseBody(c, appearanceSchema);
    return c.json(await record(c, (db, actor) => saveAppearance(db, actor, appearance)));
  });
  // The person's Sound effects and Message sounds switches.
  routes.get("/sounds", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => userSounds(db, actor)));
  });
  routes.put("/sounds", requirePermission("auth.read"), async (c) => {
    const change = await parseBody(c, soundsChangeSchema);
    return c.json(await record(c, (db, actor) => saveSounds(db, actor, change)));
  });
  // The person's Animations switch.
  routes.get("/animations", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => userAnimations(db, actor)));
  });
  routes.put("/animations", requirePermission("auth.read"), async (c) => {
    const { animations } = await parseBody(c, animationsSchema);
    return c.json(await record(c, (db, actor) => saveAnimations(db, actor, animations)));
  });
  // The person's own keyboard shortcuts.
  routes.get("/shortcuts", requirePermission("auth.read"), async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json(await record(c, (db, actor) => userShortcuts(db, actor)));
  });
  routes.put("/shortcuts", requirePermission("auth.read"), async (c) => {
    const { shortcuts: changes } = await parseBody(c, shortcutsSchema);
    const bad = badShortcut(changes);
    if (bad) throw new ApiError(400, "SHORTCUT_NOT_ALLOWED", `${shortcuts[bad].name} can't have those keys.`);
    return c.json(await record(c, (db, actor) => saveShortcuts(db, actor, changes)));
  });
  return routes;
}

export function userRoutes(options: { withDb?: RunWithDb }) {
  const routes = new Hono<AppEnv>();
  const record = recordRunner(options.withDb);
  routes.get("/", requirePermission("users.manage"), async (c) =>
    c.json(await record(c, (db) => listUsers(db))),
  );
  routes.post("/", requirePermission("users.manage"), async (c) => {
    const input = await parseBody(c, inviteInputSchema);
    const send = mailer(c.env, c.get("requestId"));
    const user = await record(c, (db, actor) => inviteUser(db, actor, input));
    const delivery = await send(user);
    return c.json({ ...user, delivery }, 201);
  });
  routes.put("/:id/email", requirePermission("users.manage"), async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    if (!id.success) throw new ApiError(400, "INVALID_REQUEST", "Invalid user.");
    const input = await parseBody(c, userEmailChangeSchema);
    return c.json(await record(c, (db, actor) => changeUserEmail(db, actor, id.data, input.email)));
  });
  routes.post("/:id/:action", requirePermission("users.manage"), async (c) => {
    const id = uuid.safeParse(c.req.param("id"));
    const action = userActionSchema.safeParse(c.req.param("action"));
    if (!id.success || !action.success)
      throw new ApiError(400, "INVALID_REQUEST", "Invalid user action.");
    const send = action.data === "resend" ? mailer(c.env, c.get("requestId")) : null;
    const user = await record(c, (db, actor) =>
      changeUser(db, actor, id.data, action.data),
    );
    if (!send) return c.json(user);
    return c.json({ ...user, delivery: await send(user) });
  });
  return routes;
}
