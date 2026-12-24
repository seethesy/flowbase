import type { ClientEmailSetup } from "../../../shared/client-emails";
import type { Bindings } from "../../bindings";
import { ApiError } from "../../hono";
import { resendProvider, splitSender, type EmailProvider } from "../../notifications/email";

// How the emails the app sends to clients are set up, read from the Worker's
// configuration. Nothing is sent until the provider's key (EMAIL_API_KEY), the
// company sender (EMAIL_FROM) and the shared inbox (EMAIL_COPY_TO) are all set.
// Test mode is on unless EMAIL_TEST_MODE is exactly "off", and always on outside
// production (APP_ENV), so no other environment can email a client.

type Env = Partial<Bindings> | undefined;

const usesTestEngine = (env: Env) => env?.EMAIL_ENGINE === "test";

export function clientEmailSetup(env: Env): ClientEmailSetup {
  const from = env?.EMAIL_FROM?.trim() ?? "";
  const copyTo = env?.EMAIL_COPY_TO?.trim() ?? "";
  if (!(env?.EMAIL_API_KEY || usesTestEngine(env)) || !from || !copyTo) return { state: "not_set_up", from: "", copyTo: "" };
  const live = env?.EMAIL_TEST_MODE?.trim().toLowerCase() === "off" && env.APP_ENV === "production";
  return { state: live ? "live" : "test", from: splitSender(from).address, copyTo };
}

export const emailNotSetUp = () =>
  new ApiError(409, "EMAIL_NOT_SET_UP", "Client email is not set up yet.");

// The name beside the sender's address on what goes to clients: the
// company's, else the one EMAIL_FROM carries.
export const clientSenderName = (env: Env, companyName: string) => companyName.trim() || splitSender(env?.EMAIL_FROM ?? "").name;

// Stands in for Resend where nothing may leave (browser tests): it accepts
// every email and sends none.
const testProvider: EmailProvider = {
  name: "test",
  send: async () => ({ id: `test-${crypto.randomUUID()}` }),
};

export function clientEmailProvider(env: Env): EmailProvider | undefined {
  if (clientEmailSetup(env).state === "not_set_up") return undefined;
  if (usesTestEngine(env)) return testProvider;
  return resendProvider({ apiKey: env!.EMAIL_API_KEY!, from: env!.EMAIL_FROM! });
}

// How many emails one address, and everyone together, may get in 24 hours.
export const RECIPIENT_DAILY_CAP = 5;
export const DAILY_CAP = 100;
const cap = (value: string | undefined, fallback: number) => {
  const given = Number(value);
  return Number.isInteger(given) && given > 0 ? given : fallback;
};
export const emailCaps = (env: Env) => ({
  perRecipient: cap(env?.EMAIL_RECIPIENT_DAILY_CAP, RECIPIENT_DAILY_CAP),
  perDay: cap(env?.EMAIL_DAILY_CAP, DAILY_CAP),
});
