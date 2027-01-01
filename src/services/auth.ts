import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import { authConfigSchema } from "../../shared/users";
import { CLIENT_HEADER } from "../../shared/realtime";
import { setCrmName } from "../app/crm-name";

let config: Promise<z.infer<typeof authConfigSchema>> | undefined;
// The Worker's public sign-in config, read once (and again after a failure). It
// brings what the CRM calls itself, so the sign-in page can say it.
export function authConfig() {
  if (!config)
    config = fetch("/api/auth/config")
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Sign-in is not configured. Contact your Admin.");
        const parsed = authConfigSchema.parse(await response.json());
        setCrmName(parsed.crmName);
        return parsed;
      })
      .catch((error) => {
        config = undefined;
        throw error;
      });
  return config;
}

let client: Promise<SupabaseClient> | undefined;
export function authClient() {
  if (!client)
    client = authConfig()
      .then((settings) =>
        createClient(settings.url, settings.publishableKey, {
          auth: {
            flowType: "pkce",
            detectSessionInUrl: false,
            persistSession: true,
            autoRefreshToken: true,
          },
        }),
      )
      .catch((error) => {
        client = undefined;
        throw error;
      });
  return client;
}

// Installed by AuthGate after initialization, before any workspace service mounts.
let token: () => Promise<string | undefined> = async () => undefined;
let refused: (status: number) => void = () => {};
export function configureAuthRequest(
  getToken: typeof token,
  onRefused: typeof refused,
) {
  token = getToken;
  refused = onRefused;
  return () => {
    token = async () => undefined;
    refused = () => {};
  };
}

// This tab's random id, sent with every API request; the Worker hands
// it on in a write's "changed" ping, so this tab skips refetching its own change
// (src/app/liveUpdates.ts). It names the tab, nothing about the person.
export const CLIENT_ID: string =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

export async function authFetch(input: RequestInfo | URL, init?: RequestInit) {
  const signedInBy = refused;
  const accessToken = await token();
  const headers = new Headers(init?.headers);
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  // Only on the app's own API: a custom header would make another origin ask first.
  if (typeof input === "string" && input.startsWith("/api/")) headers.set(CLIENT_HEADER, CLIENT_ID);
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401 || response.status === 403) {
    const json = await response
      .clone()
      .json()
      .catch(() => null);
    // A request sent before sign-in was ready carried no token: its refusal says
    // nothing about the session that is there now.
    if (signedInBy === refused && (response.status === 401 || json?.error?.code === "ACCOUNT_NOT_ALLOWED"))
      refused(response.status);
  }
  return response;
}
