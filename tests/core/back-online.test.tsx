import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Opened with no signal, the app shows the saved BEOs; once the signal is back the
// person is signed in where they are. The requests are the real ones.
const device = vi.hoisted(() => ({
  session: async (): Promise<{ data: { session: null | { access_token: string } }; error?: Error }> => ({ data: { session: { access_token: "token" } } }),
  cleared: vi.fn(async () => {}),
  // Sign-in changes being listened for.
  watching: 0,
}));
const user = { id: "36000000-0000-4000-8000-000000000001", name: "Test Admin", email: "admin@example.test", role: "admin", status: "active" };

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: {
    getSession: () => device.session(),
    onAuthStateChange: () => {
      device.watching += 1;
      return { data: { subscription: { unsubscribe: () => { device.watching -= 1; } } } };
    },
    signOut: async () => ({ error: null }),
  } }),
}));
vi.mock("../../shared/users", async (original) => ({ ...(await original<object>()), userSchema: { parse: (value: unknown) => value } }));
vi.mock("../../src/app/liveUpdates", () => ({ onDataChanged: () => () => {}, sessionRechecks: () => ({}), useLiveUpdates: () => {}, useMessagePings: () => {} }));
vi.mock("../../src/offline/db", () => ({
  anyCachedBeo: async () => false,
  anyWaitingCheck: async () => false,
  cachedProfile: async () => user,
  clearOfflineData: device.cleared,
  isNetworkError: (error: unknown) => error instanceof TypeError,
  rememberProfile: async () => {},
}));

const { AuthGate } = await import("../../src/app/auth");
const { authFetch } = await import("../../src/services/auth");

const noSignal = async (): Promise<Response> => { throw new TypeError("Load failed"); };
let answers: Record<string, () => Promise<Response>>;
const asked = (path: string) => vi.mocked(fetch).mock.calls.filter(([url]) => url === path).length;
const signalBack = () => act(async () => { window.dispatchEvent(new Event("online")); });
const online = { "/api/auth/config": async () => Response.json({ url: "https://auth.example.test", publishableKey: "key" }) };

describe("the signal comes back", () => {
  beforeEach(async () => {
    answers = {};
    device.cleared.mockClear();
    device.session = async () => ({ data: { session: { access_token: "token" } } });
    vi.mocked(fetch).mockReset().mockImplementation((url) => (answers[String(url)] ?? noSignal)());
    window.history.replaceState(null, "", "/#/");
    render(<AuthGate><p>Signed In</p></AuthGate>);
    await screen.findByText("Signed In");
    expect(window.location.hash).toBe("#/offline");
    vi.mocked(fetch).mockClear();
  });
  afterEach(() => {
    cleanup();
    expect(device.watching).toBe(0);
  });

  it("keeps the address when a try fails, as it does when the page is being left, and tries again", async () => {
    window.history.replaceState(null, "", "/#/events");
    answers = online;
    await signalBack();
    await waitFor(() => expect(asked("/api/auth/me")).toBe(1));
    expect(window.location.hash).toBe("#/events");

    answers = { ...online, "/api/auth/me": async () => Response.json(user) };
    await signalBack();
    await waitFor(() => expect(asked("/api/permissions")).toBe(1));
    expect(window.location.hash).toBe("#/events");
    // The try before has let go of what it listened to.
    expect(device.watching).toBe(1);
    expect(screen.getByText("Signed In")).toBeInTheDocument();
  });

  it("keeps the person and their copies when a request sent before sign-in was ready is refused", async () => {
    let refuse: (response: Response) => void = () => {};
    answers = { ...online, "/api/messages": () => new Promise((resolve) => { refuse = resolve; }), "/api/auth/me": async () => Response.json(user) };
    const early = authFetch("/api/messages");
    await signalBack();
    await waitFor(() => expect(asked("/api/auth/me")).toBe(1));
    await act(async () => { refuse(Response.json({ error: { code: "UNAUTHENTICATED" } }, { status: 401 })); await early; });
    expect(device.cleared).not.toHaveBeenCalled();
    expect(screen.getByText("Signed In")).toBeInTheDocument();
  });

  it("leaves the person reading when the signal is too weak to renew their session", async () => {
    answers = online;
    const renew = vi.fn(async () => ({ data: { session: null }, error: Object.assign(new Error("Load failed"), { name: "AuthRetryableFetchError" }) }));
    device.session = renew;
    await signalBack();
    await waitFor(() => expect(renew).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.getByText("Signed In")).toBeInTheDocument();
  });
});
