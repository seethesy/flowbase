import { beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import type { Db } from "../../worker/db/client";
import type { RunWithDb } from "../../worker/hono";
import { changeUser, inviteUser, listUsers } from "../../worker/records/settings/users";

const sendInvite = vi.hoisted(() => vi.fn());
const sendSignInLink = vi.hoisted(() => vi.fn());
const makeLink = vi.hoisted(() => vi.fn());
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { admin: { inviteUserByEmail: sendInvite, generateLink: makeLink }, signInWithOtp: sendSignInLink },
  }),
}));
vi.mock("../../worker/records/settings/users", async (original) => ({
  ...(await original<typeof import("../../worker/records/settings/users")>()),
  inviteUser: vi.fn(),
  changeUser: vi.fn(),
  listUsers: vi.fn(),
}));
vi.mock("../../worker/records/settings/crm-name", () => ({ loadCrmName: async () => "Harbor & CRM" }));
const id = "37000000-0000-4000-8000-000000000001";
const actor = {
  userId: id,
  role: "admin",
} as const;
const user = {
  id,
  name: "invited@gmail.com",
  email: "invited@gmail.com",
  secondaryEmail: null,
  role: "part_time_staff",
  mobile: "2025550101",
  status: "pending",
  invitedAt: new Date().toISOString(),
  activatedAt: null,
} as const;
const env = {
  ASSETS: { fetch },
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_SECRET_KEY: "server-only",
  APP_URL: "https://app.example",
};
const withDb: RunWithDb = (_env, run) => run({} as Db);
// Invitation tests mock delivery; realtime has its own tests and must not
// contact the invented Supabase host after a successful write.
const app = createApp({ withDb, resolveActor: async () => actor, publishChanged: async () => {} });
const input = {
  email: user.email,
  role: user.role,
  mobile: user.mobile,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(inviteUser).mockResolvedValue(user);
  vi.mocked(changeUser).mockResolvedValue(user);
  vi.mocked(listUsers).mockResolvedValue([{ ...user, hasAccount: true }]);
  sendInvite.mockResolvedValue({ data: {}, error: null });
  sendSignInLink.mockResolvedValue({ data: {}, error: null });
});
it("Admin creates a pending invitation and sends it through Supabase with the configured redirect", async () => {
  const response = await app.request(
    "/api/admin/users",
    {
      method: "POST",
      body: JSON.stringify({ ...input, email: "INVITED@gmail.com" }),
    },
    env,
  );
  expect(response.status).toBe(201);
  expect((await response.json()).delivery).toBe("invite");
  expect(sendSignInLink).not.toHaveBeenCalled();
  expect(inviteUser).toHaveBeenCalledWith(expect.anything(), actor, input);
  expect(sendInvite).toHaveBeenCalledWith(user.email, {
    redirectTo: env.APP_URL,
    data: { crm_name: "Harbor & CRM" },
  });
  expect(makeLink).not.toHaveBeenCalled();
  expect((await app.request("/api/admin/users", {}, env)).status).toBe(200);
});
it("rejects invalid invitations and unconfigured delivery before writing the allowlist", async () => {
  for (const body of [
    "{",
    JSON.stringify({ ...input, mobile: "" }),
    JSON.stringify({ ...input, role: "owner" }),
  ])
    expect(
      (await app.request("/api/admin/users", { method: "POST", body }, env))
        .status,
    ).toBe(400);
  expect(
    (
      await app.request(
        "/api/admin/users",
        { method: "POST", body: JSON.stringify(input) },
        { ASSETS: { fetch } },
      )
    ).status,
  ).toBe(503);
  expect(inviteUser).not.toHaveBeenCalled();
  expect(sendInvite).not.toHaveBeenCalled();
});
it("keeps a failed invitation retryable and resends only a pending invitation", async () => {
  sendInvite.mockResolvedValueOnce({
    error: { message: "private provider detail" },
  });
  const response = await app.request(
    "/api/admin/users",
    { method: "POST", body: JSON.stringify(input) },
    env,
  );
  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.error.code).toBe("INVITE_DELIVERY_FAILED");
  expect(body.error.message).toContain("Resend");
  expect(JSON.stringify(body)).not.toContain("private provider");
  expect(
    (
      await app.request(
        `/api/admin/users/${id}/resend`,
        { method: "POST" },
        env,
      )
    ).status,
  ).toBe(200);
  expect(changeUser).toHaveBeenCalledWith(
    expect.anything(),
    actor,
    id,
    "resend",
  );
  expect(sendInvite).toHaveBeenCalledTimes(2);
});
it("revocation and deactivation need no mail credentials and don't send email", async () => {
  for (const action of ["revoke", "deactivate", "reactivate"])
    expect(
      (
        await app.request(
          `/api/admin/users/${id}/${action}`,
          { method: "POST" },
          { ASSETS: { fetch } },
        )
      ).status,
    ).toBe(200);
  expect(sendInvite).not.toHaveBeenCalled();
});

// The Admin sees why the email failed, and the log says what
// Supabase answered (no address).
it("explains a mail-settings failure and logs the Supabase error with the request id", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  sendInvite.mockResolvedValueOnce({
    data: null,
    error: { status: 500, code: "unexpected_failure", message: '535 "Invalid username"' },
  });
  const response = await app.request(
    "/api/admin/users",
    { method: "POST", body: JSON.stringify(input) },
    env,
  );
  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.error.code).toBe("INVITE_MAIL_SETTINGS");
  expect(body.error.message).toContain("mail settings");
  expect(body.error.message).not.toContain("Resend Invite");
  const line = log.mock.calls.map((call) => String(call[0])).find((text) => text.includes("invite_delivery_failed"));
  expect(line).toBeDefined();
  expect(JSON.parse(line!)).toMatchObject({
    requestId: body.error.requestId,
    status: 500,
    code: "unexpected_failure",
    message: '535 "Invalid username"',
  });
  expect(line).not.toContain(user.email);
  log.mockRestore();
});
it("sends a sign-in link when Resend invite finds an existing sign-in", async () => {
  sendInvite.mockResolvedValueOnce({
    data: null,
    error: { status: 422, code: "email_exists", message: "A user with this email address has already been registered" },
  });
  const response = await app.request(`/api/admin/users/${id}/resend`, { method: "POST" }, env);
  expect(response.status).toBe(200);
  expect((await response.json()).delivery).toBe("sign_in_link");
  expect(sendSignInLink).toHaveBeenCalledWith({
    email: user.email,
    options: { shouldCreateUser: false, emailRedirectTo: env.APP_URL },
  });
});
it("sends the sign-in link through the app's email provider when it is set up", async () => {
  makeLink.mockResolvedValueOnce({ data: null, error: { status: 422, code: "email_exists", message: "exists" } });
  const mail = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 200 }));
  const response = await app.request(
    `/api/admin/users/${id}/resend`,
    { method: "POST" },
    { ...env, EMAIL_API_KEY: "re_test", EMAIL_FROM: "Flowbase <n@example.com>" },
  );
  expect(response.status).toBe(200);
  expect((await response.json()).delivery).toBe("sign_in_link");
  const [url, init] = mail.mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails");
  const sent = JSON.parse(String((init as RequestInit).body));
  expect(sent.to).toEqual([user.email]);
  expect(sent.text).toContain("https://app.example/");
  expect(sent).toMatchObject({ from: "Harbor & CRM <n@example.com>", subject: "Sign in to Harbor & CRM" });
  expect(JSON.stringify(sent)).not.toMatch(/\bFlowbase\b/);
  expect(sendSignInLink).not.toHaveBeenCalled();
  mail.mockRestore();
});
it("invites through the app's email provider when it is set up, naming the CRM as sender and in the text", async () => {
  const link = "https://test.supabase.co/auth/v1/verify?token=synthetic&type=invite";
  makeLink.mockResolvedValueOnce({ data: { properties: { action_link: link } }, error: null });
  const mail = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 200 }));
  const response = await app.request("/api/admin/users", { method: "POST", body: JSON.stringify(input) },
    { ...env, EMAIL_API_KEY: "re_test", EMAIL_FROM: "Flowbase <n@example.com>" });
  expect(response.status).toBe(201);
  expect((await response.json()).delivery).toBe("invite");
  expect(makeLink).toHaveBeenCalledWith({ type: "invite", email: user.email, options: { redirectTo: env.APP_URL } });
  expect(sendInvite).not.toHaveBeenCalled();
  const sent = JSON.parse(String((mail.mock.calls[0][1] as RequestInit).body));
  expect(sent).toMatchObject({ from: "Harbor & CRM <n@example.com>", to: [user.email], subject: "You're invited to Harbor & CRM" });
  expect(sent.text).toContain("You've been invited to join Harbor & CRM.");
  expect(sent.text).toContain(link);
  expect(sent.html).toContain("join Harbor &amp; CRM.");
  expect(sent.html).toContain(`href="${link.replaceAll("&", "&amp;")}"`);
  expect(JSON.stringify(sent)).not.toMatch(/\bFlowbase\b/);
  mail.mockRestore();
});
it("says the mail settings are wrong when the app's provider refuses the invitation", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  makeLink.mockResolvedValueOnce({ data: { properties: { action_link: "https://test.supabase.co/verify" } }, error: null });
  const mail = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response('{"message":"domain not verified"}', { status: 403 }));
  const response = await app.request("/api/admin/users", { method: "POST", body: JSON.stringify(input) },
    { ...env, EMAIL_API_KEY: "re_test", EMAIL_FROM: "n@example.com" });
  expect(response.status).toBe(502);
  expect((await response.json()).error.code).toBe("INVITE_MAIL_SETTINGS");
  const line = log.mock.calls.map((call) => String(call[0])).find((text) => text.includes("invite_delivery_failed"))!;
  expect(JSON.parse(line)).toMatchObject({ step: "invite", status: 403 });
  expect(line).not.toContain(user.email);
  log.mockRestore();
  mail.mockRestore();
});
it("keeps the retry message for other errors", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  sendInvite.mockResolvedValueOnce({ data: null, error: { status: 429, code: "over_email_send_rate_limit", message: "rate limited" } });
  const response = await app.request(`/api/admin/users/${id}/resend`, { method: "POST" }, env);
  expect(response.status).toBe(502);
  expect((await response.json()).error.code).toBe("INVITE_DELIVERY_FAILED");
  log.mockRestore();
});
