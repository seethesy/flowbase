import { screenFor, type UsageStep } from "../../shared/app-usage";
import { authFetch } from "../services/auth";
import { UsageRecorder, UsageSendError, type UsageRecord } from "./usage-recorder";

// The one usage recorder of this tab (src/app/usage-recorder.ts). The app
// shell turns it on while the company collects (useUsageRecording); screens
// and services report workflow steps through usageStep, and the API layer
// and error lines report errors. While it is off every call does nothing.

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
// This tab's session code: random, made here, tied to no person.
const session = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => alphabet[byte % alphabet.length]).join("");

async function sendUsage(events: unknown[], keepalive: boolean) {
  const response = await authFetch("/api/app-usage/events", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session, events }),
    // Lets the last batch go out while the page is being closed.
    keepalive,
  });
  if (!response.ok) throw new UsageSendError(response.status);
}

export const usageRecorder = new UsageRecorder({
  now: () => Date.now(),
  send: sendUsage,
  visible: typeof document === "undefined" || document.visibilityState === "visible",
  // The app's addresses are in the hash.
  locate: () => screenFor(window.location.hash.replace(/^#/, "").split("?")[0] || "/"),
});

// A workflow step, the moment it happens, on its record.
export const usageStep = (name: UsageStep, record: UsageRecord) => usageRecorder.step(name, record);
// The API refused a request with this code.
export const usageApiFailed = (code: string) => usageRecorder.apiFailed(code);
// The screen showed an error line, or a page failed.
export const usageErrorShown = (kind: "line" | "page" = "line") => usageRecorder.errorShown(kind);
