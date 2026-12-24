import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  session: null as null | { access_token: string },
  configured: true,
  listener: null as null | ((event: string) => void),
  onStatus: null as null | ((status: number) => void),
}));
const user = { id: "36000000-0000-4000-8000-000000000001", name: "Test Admin", email: "admin@example.test", role: "admin", status: "active" };

vi.mock("../../src/services/auth", () => ({
  authClient: async () => {
    if (!auth.configured) throw new Error("Sign-in is not configured. Contact your Admin.");
    return {
      auth: {
        getSession: async () => ({ data: { session: auth.session } }),
        onAuthStateChange: (listener: (event: string) => void) => {
          auth.listener = listener;
          return { data: { subscription: { unsubscribe() {} } } };
        },
        signOut: async () => ({ error: null }),
        exchangeCodeForSession: async () => ({ error: null }),
        signInWithOAuth: vi.fn(async () => ({ error: null })),
      },
    };
  },
  configureAuthRequest: (_token: unknown, onStatus: (status: number) => void) => {
    auth.onStatus = onStatus;
    return () => {};
  },
  authFetch: async () => new Response(JSON.stringify(user)),
}));
vi.mock("../../shared/users", async (original) => ({
  ...(await original<object>()),
  userSchema: { parse: (value: unknown) => value },
}));
vi.mock("../../src/app/liveUpdates", () => ({
  onDataChanged: () => () => {},
  sessionRechecks: () => ({}),
  useLiveUpdates: () => {},
  useMessagePings: () => {},
}));
vi.mock("../../src/offline/db", () => ({
  anyCachedBeo: async () => false,
  cachedProfile: async () => null,
  clearOfflineData: async () => {},
  isNetworkError: () => false,
  rememberProfile: async () => {},
}));

const { AuthGate, useAuth } = await import("../../src/app/auth");
const { setCrmName } = await import("../../src/app/crm-name");

// The page as the server sends it, with nothing run.
const served = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");

describe("the served page", () => {
  it("names the app and says what it is for, with no script run", () => {
    expect(served.title).toBe("Ace CRM");
    expect([...served.querySelectorAll("h1")].map((h) => h.textContent)).toEqual(["Ace CRM"]);
    const home = served.getElementById("home")!;
    expect(home.hidden).toBe(false);
    expect(home.textContent).toContain(
      "Ace CRM is the private workspace our catering and events team uses to manage leads, proposals, events, staffing, inventory and kitchen production.",
    );
    expect(home.textContent).toContain("Only staff invited by an Admin can sign in, using their Google account.");
    expect(home.textContent).toContain("Google Calendar");
    expect(home.textContent).not.toMatch(/flowbase/i);
  });

  it("links to Sign In, the Privacy Policy and the Terms of Service", () => {
    const links = [...served.querySelectorAll("#home a")].map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([["Sign In", "#/sign-in"], ["Privacy Policy", "/privacy.html"], ["Terms of Service", "/terms.html"]]);
  });

  it("takes the dark opening screen away when scripts are off", () => {
    expect(served.querySelector("head noscript")!.innerHTML).toContain("#splash{display:none}");
  });

  it("calls the app Ace CRM on the privacy and terms pages", () => {
    for (const file of ["public/privacy.html", "public/terms.html"]) {
      const text = new DOMParser().parseFromString(readFileSync(file, "utf8"), "text/html").body.textContent!;
      expect(text).toContain("Ace CRM");
      expect(text).not.toMatch(/flowbase/i);
    }
  });
});

function SignOut() {
  const session = useAuth();
  return <button onClick={() => void session?.signOut()}>Sign Out</button>;
}
const home = () => document.getElementById("home");
const signInPage = () => screen.queryByRole("heading", { name: "Sign in to Ace CRM" });
const open = (hash: string) => {
  window.history.replaceState(null, "", `/${hash}`);
  render(<AuthGate><SignOut /></AuthGate>);
};
const goTo = async (hash: string) => {
  await act(async () => {
    window.history.replaceState(null, "", `/${hash}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
};

describe("who sees the home page", () => {
  beforeEach(() => {
    Object.assign(auth, { session: null, configured: true });
    sessionStorage.clear();
    document.body.append(document.importNode(served.getElementById("home")!, true));
  });
  afterEach(() => {
    cleanup();
    home()?.remove();
    localStorage.clear();
  });

  it.each(["", "#/"])("shows it to a signed-out visitor at the root address (%j), not the sign-in form", async (hash) => {
    open(hash);
    expect(home()).toBeNull();
    await waitFor(() => expect(home()).not.toBeNull());
    expect(signInPage()).toBeNull();
  });

  it("opens the sign-in page from it, and the sign-in page links back", async () => {
    open("");
    await waitFor(() => expect(home()).not.toBeNull());
    await goTo("#/sign-in");
    expect(home()).toBeNull();
    expect(signInPage()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/flowbase/i);
    expect(screen.getByRole("link", { name: "Back to the Home Page" }).getAttribute("href")).toBe("#/");
    await goTo("#/");
    expect(home()).not.toBeNull();
    expect(signInPage()).toBeNull();
  });

  it("keeps its own name whatever the CRM is called, which the sign-in page and the tab then show", async () => {
    open("");
    await waitFor(() => expect(home()).not.toBeNull());
    act(() => setCrmName("Harbor CRM"));
    expect(document.title).toBe("Ace CRM");
    expect(home()!.textContent).not.toContain("Harbor CRM");
    await goTo("#/sign-in");
    expect(screen.getByRole("heading", { name: "Sign in to Harbor CRM" })).toBeTruthy();
    expect(document.title).toBe("Harbor CRM");
    await goTo("#/");
    expect(document.title).toBe("Ace CRM");
    act(() => setCrmName("Ace CRM"));
  });

  it("asks a signed-out person with a link into the app to sign in, and keeps the link", async () => {
    open("#/events/overview?view=table");
    await waitFor(() => expect(signInPage()).not.toBeNull());
    expect(home()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(sessionStorage.getItem("flowbase.return-route")).toBe("#/events/overview?view=table"));
  });

  it("returns to the first page after signing in from the sign-in page's own address", async () => {
    open("#/sign-in");
    await waitFor(() => expect(signInPage()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(sessionStorage.getItem("flowbase.return-route")).toBe("#/"));
  });

  it("never shows it to a signed-in person", async () => {
    auth.session = { access_token: "token" };
    open("");
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign Out" })).toBeTruthy());
    expect(home()).toBeNull();
    expect(signInPage()).toBeNull();
  });

  it("puts a refusal and an ended session at the root address on the sign-in page, with the reason", async () => {
    auth.session = { access_token: "token" };
    open("#/");
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign Out" })).toBeTruthy());
    await act(async () => auth.onStatus!(401));
    expect(signInPage()).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("session expired");
    expect(window.location.hash).toBe("#/sign-in");
    expect(home()).toBeNull();
  });

  it("goes to the sign-in page after signing out at the root address", async () => {
    auth.session = { access_token: "token" };
    open("#/");
    fireEvent.click(await screen.findByRole("button", { name: "Sign Out" }));
    await waitFor(() => expect(signInPage()).not.toBeNull());
    expect(sessionStorage.getItem("flowbase.return-route")).toBe("#/");
  });

  it("offers Google sign-in, not the home page, to someone arriving from an invitation email", async () => {
    open("#access_token=invited&type=invite");
    await waitFor(() => expect(signInPage()).not.toBeNull());
    expect(window.location.href).not.toContain("access_token");
  });

  it("stays readable when sign-in can't load, and the sign-in page says why", async () => {
    auth.configured = false;
    open("");
    await waitFor(() => expect(home()).not.toBeNull());
    await goTo("#/sign-in");
    expect(screen.getByRole("alert").textContent).toContain("Sign-in is not configured");
  });

  it("tells someone already signed in on this browser why the app didn't open, instead of the home page", async () => {
    auth.configured = false;
    localStorage.setItem("sb-test-auth-token", "{}");
    open("");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Sign-in is not configured"));
    expect(signInPage()).not.toBeNull();
    expect(home()).toBeNull();
  });
});
