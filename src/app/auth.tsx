import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { userSchema, type User } from "../../shared/users";
import {
  permissionsSchema,
  policyMatrix,
  setPolicyMatrix,
} from "../../shared/role-permissions";
import { navHidden, setNavHidden, type NavHidden } from "../../shared/nav-visibility";
import type { NavLayoutDoc } from "../../shared/navigation-layout";
import { savedNavigationLayout, setNavLayout } from "./navigation";
import { roleInfoSchema, setRoles, storedRoles } from "../../shared/access";
import { fieldAvailability, normalizeFieldAvailability, setFieldAvailability } from "../../shared/field-availability";
import { authClient, authFetch, configureAuthRequest } from "../services/auth";
import { Button } from "../components/ui/button";
import { clearLoaded, queryClient, reloadAll } from "./queryClient";
import { onDataChanged, sessionRechecks, useLiveUpdates, useMessagePings } from "./liveUpdates";
import { anyCachedBeo, anyWaitingCheck, cachedProfile, clearOfflineData, isNetworkError, rememberProfile } from "../offline/db";
import { onSignal } from "../offline/signal";
import { entranceReady } from "./entrance";
import { useCrmName } from "./crm-name";
import { HOME_HASH, atHome, atSignIn, goToSignIn, onAddressChange, showHomePage, signedInBefore } from "./home-page";

// Loads the roles and permissions matrix so `can` in the browser
// answers like the API does, and which roles see each sidebar heading and tab,
// which comes with it. Resolves true when either changed. A failed
// load keeps what is in force (the built-in rules and everything shown until the
// first load succeeds).
async function refreshPolicy(): Promise<boolean> {
  try {
    // Which fields each record type offers loads alongside.
    const [response, fields] = await Promise.all([
      authFetch("/api/permissions"),
      authFetch("/api/settings/fields").catch(() => null),
    ]);
    if (!response.ok) return false;
    const body = (await response.json()) as { navHidden?: NavHidden; navLayout?: NavLayoutDoc | null; roles?: unknown };
    const before = JSON.stringify([policyMatrix(), navHidden(), storedRoles(), fieldAvailability(), savedNavigationLayout()]);
    if (fields?.ok) setFieldAvailability(normalizeFieldAvailability((await fields.json()) as Record<string, unknown>));
    // The stored roles first: the matrix and sidebar setting are
    // keyed by them, and a custom role acts as its based-on role.
    const roleList = roleInfoSchema.array().safeParse(body.roles);
    if (roleList.success) setRoles(roleList.data);
    const { matrix } = permissionsSchema.parse(body);
    setPolicyMatrix(matrix);
    // No schema here: setNavHidden keeps only each role's string keys.
    if (body.navHidden && typeof body.navHidden === "object") setNavHidden(body.navHidden);
    // The Admin's arrangement of headings and tabs, checked on save.
    if (body.navLayout !== undefined) setNavLayout(body.navLayout && Array.isArray(body.navLayout.groups) ? body.navLayout : null);
    return JSON.stringify([policyMatrix(), navHidden(), storedRoles(), fieldAvailability(), savedNavigationLayout()]) !== before;
  } catch {
    return false;
  }
}

export const AuthContext = createContext<{
  user: User;
  signOut: () => Promise<void>;
} | null>(null);
export const useAuth = () => useContext(AuthContext);
const routeKey = "flowbase.return-route";
// The sign-in page is no place to return to: a page saved before it stays saved.
const saveRoute = () => {
  if (!atSignIn()) sessionStorage.setItem(routeKey, window.location.hash || HOME_HASH);
  else if (!sessionStorage.getItem(routeKey)) sessionStorage.setItem(routeKey, HOME_HASH);
};
// Signed out for a reason to read (an ended session, a refused account): the
// root address shows the home page, so the message goes on the sign-in page.
const toSignIn = () => {
  saveRoute();
  if (atHome()) goToSignIn();
};
const restoreRoute = () => {
  const route = sessionStorage.getItem(routeKey);
  sessionStorage.removeItem(routeKey);
  if (route?.startsWith("#/")) window.location.hash = route;
};

const bringUpToDate = (userId: string) => import("../offline/sync").then((sync) => sync.syncOfflineBeos(userId));
// A check made on a pull list with no signal goes out once there is one.
function useWaitingChecks(userId: string | undefined) {
  useEffect(() => (userId
    ? onSignal(() => void anyWaitingCheck().then((any) => (any ? bringUpToDate(userId) : undefined)).catch(() => undefined))
    : undefined), [userId]);
}

export function AuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  // Cached data belongs to the signed-in user: drop it whenever
  // the user changes, including sign-out and an expired session.
  useEffect(() => clearLoaded, [user?.id]);
  // It also depends on what they may see: when an Admin changes
  // their role or employment type, empty every screen and load it again.
  const shownUser = useRef<User | null>(null);
  useEffect(() => {
    const previous = shownUser.current;
    shownUser.current = user;
    if (
      previous &&
      user &&
      previous.id === user.id &&
      previous.role !== user.role
    )
      reloadAll();
  }, [user]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [client, setClient] = useState<SupabaseClient | null>(null);
  // Open screens follow other users' changes while someone is signed in.
  useLiveUpdates(user ? client : null);
  useWaitingChecks(client ? user?.id : undefined);
  // Messages: the signed-in person's own ping topic.
  useMessagePings(user ? client : null, user?.id);
  // Opened with no signal: once it is back, the person is signed in where they are.
  // `attempt` counts the tries.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let dispose = () => {};
    let unsubscribe = () => {};
    let revision = 0;
    // `stay` leaves a visitor who never signed in on the home page.
    const fail = (message: string, stay = false) => {
      if (!active) return;
      revision++;
      if (stay) saveRoute();
      else toSignIn();
      setUser(null);
      setError(message);
      setLoading(false);
    };
    authClient()
      .then(async (auth) => {
        if (!active) return;
        setClient(auth);
        dispose = configureAuthRequest(
          async () => (await auth.auth.getSession()).data.session?.access_token,
          (status) => {
            fail(
              status === 403
                ? "Your account isn't invited or is inactive. Contact your Admin."
                : "Your session expired. Sign in to continue.",
            );
            void clearOfflineData();
            void auth.auth.signOut({ scope: "local" });
          },
        );
        const loadUser = async () => {
          const current = ++revision;
          const { data, error: sessionError } = await auth.auth.getSession();
          if (!data.session) {
            // A signal too weak to renew the session leaves who reads offline where they are.
            if (attempt && sessionError?.name === "AuthRetryableFetchError") throw sessionError;
            if (active && current === revision) {
              setUser(null);
              setLoading(false);
            }
            return;
          }
          const response = await authFetch("/api/auth/me");
          if (!response.ok) {
            // The server's own trouble leaves who reads offline where they are.
            if (attempt && response.status >= 500) throw new Error("Unable to verify your account. Please retry.");
            if (active && current === revision)
              fail(
                "Your account isn't invited or is inactive. Contact your Admin.",
              );
            return;
          }
          const profile = userSchema.parse(await response.json());
          await refreshPolicy();
          if (active && current === revision) {
            setUser(profile);
            setLoading(false);
            setError("");
            restoreRoute();
            // The BEOs kept on this device are brought up to date each time
            // Flowbase opens online. A failed update leaves the last copy.
            void rememberProfile(profile);
            void anyCachedBeo()
              .then(async (any) => (any || await anyWaitingCheck() ? bringUpToDate(profile.id) : undefined))
              .catch(() => undefined);
          }
        };
        const url = new URL(window.location.href);
        const oauthError =
          url.searchParams.get("error_description") ||
          new URLSearchParams(url.hash.slice(1)).get("error_description");
        const code = url.searchParams.get("code");
        const flowId = url.searchParams.get("sb_flow_id");
        if (url.hash.includes("access_token=")) {
          // Supabase's invitation confirmation may return an email session. The
          // app only accepts Google OAuth; discard it and offer Google sign-in.
          window.history.replaceState(
            null,
            "",
            `${url.pathname}${sessionStorage.getItem(routeKey) || "#/"}`,
          );
          toSignIn();
        }
        if (code || oauthError) {
          // Never leave authorization codes or provider error payloads in history.
          window.history.replaceState(
            null,
            "",
            `${url.pathname}${sessionStorage.getItem(routeKey) || "#/"}`,
          );
          if (oauthError) {
            fail(
              "This account isn't invited. Contact your Admin, then sign in with Google.",
            );
            return;
          }
          const { error: exchangeError } =
            await auth.auth.exchangeCodeForSession(
              code!,
              flowId ? { flowId } : undefined,
            );
          if (exchangeError) {
            fail(
              "Sign-in could not be completed. Please sign in with Google again.",
            );
            return;
          }
        }
        const subscription = auth.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_OUT" && active) {
            void clearOfflineData();
            revision++;
            toSignIn();
            setUser(null);
            setLoading(false);
            setError(
              (current) =>
                current || "Your session ended. Sign in to continue.",
            );
          } else if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
            // Do not await SDK methods inside its auth-state lock.
            window.setTimeout(() => {
              if (active)
                void loadUser().catch(() =>
                  fail("Unable to verify your account. Please retry."),
                );
            }, 0);
          }
        });
        // Another user's change may be to this user's own role or status:
        // re-check the profile when users change, and the
        // roles and permissions matrix when settings change. A refresh that
        // names no areas (a poll, lost pings) re-checks both.
        // A refused account is signed out by authFetch; other failures keep
        // the current profile until the next check.
        const stopWatching = onDataChanged((areas) => {
          const current = revision;
          const recheck = sessionRechecks(areas);
          // An Admin may have changed what roles can do: show it without a reload.
          if (recheck.policy)
            void refreshPolicy().then((changed) => {
              if (changed && active && current === revision) {
                setUser((shown) => (shown ? { ...shown } : shown));
                reloadAll();
              }
            });
          if (!recheck.profile) return;
          void authFetch("/api/auth/me")
            .then(async (response) => {
              if (!response.ok) return;
              const profile = userSchema.parse(await response.json());
              if (active && current === revision)
                setUser((shown) => {
                  if (JSON.stringify(shown) === JSON.stringify(profile)) return shown;
                  // A new role or status changes what every screen may show:
                  // refetch them all, not only the users area.
                  if (shown) queueMicrotask(() => void queryClient.invalidateQueries());
                  return profile;
                });
            })
            .catch(() => undefined);
        });
        // The Admin just saved the matrix in this browser (Company settings › Roles &
        // permissions): re-render everything that asks `can`.
        const onPolicyChanged = () => {
          if (!active) return;
          setUser((shown) => (shown ? { ...shown } : shown));
          reloadAll();
        };
        window.addEventListener("flowbase:policy-changed", onPolicyChanged);
        unsubscribe = () => {
          subscription.data.subscription.unsubscribe();
          stopWatching();
          window.removeEventListener("flowbase:policy-changed", onPolicyChanged);
        };
        await loadUser();
        // What was opened with no signal asked without a session: it asks again.
        if (attempt) void queryClient.invalidateQueries();
      })
      .catch(async (err: unknown) => {
        // No signal: the person who signed in on this device reads
        // their saved BEOs, read-only, without contacting the server.
        if (attempt || isNetworkError(err)) {
          const saved = await cachedProfile();
          if (saved && active) {
            revision++;
            setUser(saved);
            setLoading(false);
            setError("");
            // Only when it opens: a later try also fails because the page is being
            // left, and a new address would stop that (Safari).
            if (!attempt && !window.location.hash.startsWith("#/offline"))
              window.location.hash = "#/offline";
            const stopWatching = unsubscribe;
            const stopLooking = onSignal(() => setAttempt((count) => count + 1));
            unsubscribe = () => { stopWatching(); stopLooking(); };
            return;
          }
        }
        fail(err instanceof Error ? err.message : "Unable to sign in.", !signedInBefore());
      });
    return () => {
      active = false;
      dispose();
      unsubscribe();
    };
  }, [attempt]);
  const signOut = async () => {
    toSignIn();
    setLoading(true);
    setUser(null);
    setError("");
    // Signing out removes every BEO saved for offline use.
    await clearOfflineData();
    const { error: signOutError } = (await client?.auth.signOut({
      scope: "local",
    })) ?? { error: null };
    setLoading(false);
    if (signOutError)
      setError("Sign-out could not be completed. Please retry.");
  };
  const crmName = useCrmName();
  // Signed out at the root address: the public home page, which index.html holds.
  const home = useSyncExternalStore(onAddressChange, atHome) && !loading && !user;
  useLayoutEffect(() => {
    showHomePage(home);
    return () => showHomePage(false);
  }, [home]);
  // Signed out: the dark logo screen crossfades into the home or sign-in page.
  useLayoutEffect(() => {
    if (!loading && !user) entranceReady("sign-in");
  }, [loading, user]);
  if (loading) return <p role="status">Checking your session…</p>;
  if (user)
    return (
      <AuthContext.Provider value={{ user, signOut }}>
        {children}
      </AuthContext.Provider>
    );
  if (home) return null;
  return (
    <main className="auth-page">
      <section className="auth-card">
        <h1>Sign in to {crmName}</h1>
        <p>Use the Google account invited by your Admin.</p>
        {error && <p role="alert">{error}</p>}
        <Button
          onClick={async () => {
            try {
              saveRoute();
              setError("");
              const auth = client ?? (await authClient());
              const { error: loginError } = await auth.auth.signInWithOAuth({
                provider: "google",
                options: {
                  redirectTo: `${window.location.origin}${window.location.pathname}`,
                },
              });
              if (loginError)
                setError("Sign-in could not be started. Please retry.");
            } catch (err) {
              setError(
                err instanceof Error ? err.message : "Unable to sign in.",
              );
            }
          }}
        >
          Continue with Google
        </Button>
        <p className="auth-back">
          <a className="text-link" href={HOME_HASH}>Back to the Home Page</a>
        </p>
      </section>
    </main>
  );
}
