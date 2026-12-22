import { useEffect, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHANGED_EVENT,
  CHANGES_CHANNEL,
  isClientId,
  parseAreas,
  POLL_FALLBACK_MS,
  type ChangeArea,
} from "../../shared/realtime";
import { MESSAGE_EVENT, messagesTopic } from "../../shared/messages";
import { queryClient } from "./queryClient";
import { affectedBy, markStale } from "./queryAreas";
import { noteRefetch, refetchInBackground, type RefetchCause } from "./refetch-causes";
import { CLIENT_ID } from "../services/auth";

// Shared freshness (ADR-11): an open screen shows another user's
// committed change without navigating. A "changed" ping from Supabase Realtime
// (no record data) names the areas the write changed, and every
// screen on view that shows one of them refetches what it shows through the
// API, so the reader's access rules apply to what comes back. A ping without
// areas refetches every screen on view. While Realtime isn't connected, visible
// screens refetch every 30 seconds instead.
//
// None of these refetches shows on screen (refetch-causes.ts): each names its
// cause, and a screen refetches the same data in the background at most once
// every 10 seconds. A connection that drops and returns refreshes the screens
// on view once, and not again for RECONNECT_GAP_MS however often it flaps.
//
// One connection serves the whole app: every useResource / usePagedList screen
// takes part with nothing to opt into, and mounting the service again only
// counts another user of the same channel and timer.

// Connects to the ping source. Calls onPing for each ping, with the areas it
// names (null or undefined: anything may have changed) and the id of the tab
// that saved, and onConnected with whether pings can currently arrive; returns
// a function that disconnects.
export type ChangeTransport = (handlers: {
  onPing: (areas?: readonly ChangeArea[] | null, origin?: string) => void;
  onConnected: (connected: boolean) => void;
}) => () => void;

// The Supabase Realtime broadcast channel the Worker pings (worker/realtime.ts).
// It is private: the socket first takes the signed-in session's
// access token (supabase-js keeps it current on refresh), so Realtime checks
// the staff policies on join; a publishable key alone can't join.
export const supabaseTransport =
  (client: SupabaseClient): ChangeTransport =>
  ({ onPing, onConnected }) => {
    let stopped = false;
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    void client.realtime
      .setAuth()
      .catch(() => undefined)
      .then(() => {
        if (stopped) return;
        channel = client
          .channel(CHANGES_CHANNEL, { config: { private: true } })
          .on("broadcast", { event: CHANGED_EVENT }, (message) => {
            const payload = (message as { payload?: { areas?: unknown; origin?: unknown } }).payload;
            const areas = parseAreas(payload?.areas);
            if (isClientId(payload?.origin)) onPing(areas, payload.origin);
            else onPing(areas);
          })
          .subscribe((status) => onConnected(status === "SUBSCRIBED"));
      });
    return () => {
      stopped = true;
      onConnected(false);
      if (channel) void client.removeChannel(channel);
    };
  };

// After a reconnect has refreshed the screens on view, further reconnects within
// this time wait for its end and then refresh once more.
export const RECONNECT_GAP_MS = 30_000;

type Options = {
  client?: QueryClient;
  // This tab's id; pings carrying it are this tab's own writes.
  clientId?: string;
  pollMs?: number;
  // Pings within this window cause one refetch: a save that writes several
  // records, or several users saving at once.
  settleMs?: number;
};

// Called after each refresh of visible data with the areas that changed (null:
// anything), e.g. to re-check the signed-in user's own role and status on a
// users change (see AuthGate).
type ChangeListener = (areas: readonly ChangeArea[] | null) => void;
const changeListeners = new Set<ChangeListener>();
export function onDataChanged(listener: ChangeListener) {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

// What the signed-in user's own session must re-read after a change:
// the roles and permissions matrix after a settings change, their profile (role
// and status) after a users change, and both when the change names no areas.
export function sessionRechecks(areas: readonly ChangeArea[] | null) {
  return {
    policy: !areas || areas.includes("settings"),
    profile: !areas || areas.includes("users"),
  };
}

function createLiveUpdates(transport: ChangeTransport, options: Options = {}) {
  const client = options.client ?? queryClient;
  const pollMs = options.pollMs ?? POLL_FALLBACK_MS;
  const settleMs = options.settleMs ?? 500;
  const clientId = options.clientId ?? CLIENT_ID;
  let connected = false;
  let wasConnected = false;
  // Changes not yet refetched: areas, or null for "anything". Kept while the
  // page is hidden and while pings settle.
  let missed: Set<ChangeArea> | null | undefined;
  // This tab's own writes not yet caught up on. The save already
  // marked their areas stale, and the screen showed its change (optimistic
  // update or its own reload), so only queries still marked stale refetch: no
  // second fetch of what the screen just loaded.
  let mine: Set<ChangeArea> | null | undefined;
  let stopped = false;
  let poll: ReturnType<typeof setInterval> | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let lastReconnect = -Infinity;
  let reconnectLater: ReturnType<typeof setTimeout> | undefined;
  const hidden = () => document.visibilityState === "hidden";
  const note = (areas: readonly ChangeArea[] | null) => {
    if (!areas) missed = null;
    else if (missed !== null) missed = new Set([...(missed ?? []), ...areas]);
  };

  const refresh = (cause: RefetchCause) => {
    if (mine !== undefined && !hidden()) {
      const own = mine === null ? null : [...mine];
      mine = undefined;
      const predicate = (query: { queryKey: readonly unknown[]; queryHash: string; state: { isInvalidated: boolean; fetchStatus: string } }) =>
        query.state.isInvalidated && query.state.fetchStatus !== "fetching" && affectedBy(query.queryKey, own);
      for (const query of client.getQueryCache().findAll({ type: "active", predicate }))
        noteRefetch(query.queryHash, "own-save", own);
      // Joins a load already under way instead of starting it again.
      void client.refetchQueries({ type: "active", predicate }, { cancelRefetch: false });
      for (const listener of changeListeners) listener(own);
    }
    if (missed === undefined) return;
    const areas = missed === null ? null : [...missed];
    const predicate = (query: { queryKey: readonly unknown[] }) => affectedBy(query.queryKey, areas);
    if (hidden()) {
      // Nothing on view to update: mark it stale and catch up on return.
      markStale(client, areas);
      return;
    }
    missed = undefined;
    refetchInBackground(client, predicate, cause, areas);
    for (const listener of changeListeners) listener(areas);
  };
  // Anything may have changed (a poll, lost pings): refetch everything on view.
  const refreshAll = (cause: RefetchCause) => {
    note(null);
    refresh(cause);
  };
  // Polls only while Realtime is down and the page is visible.
  const schedulePolling = () => {
    const wanted = !stopped && !connected && !hidden();
    if (wanted && !poll) poll = setInterval(() => refreshAll("fallback"), pollMs);
    if (!wanted && poll) {
      clearInterval(poll);
      poll = undefined;
    }
  };
  const onPing = (areas?: readonly ChangeArea[] | null, origin?: string) => {
    if (stopped) return;
    if (origin && origin === clientId) {
      // This tab's own write: its save marked the areas stale already, so a
      // hidden page catches up on return without anything more.
      if (hidden()) return;
      if (!areas) mine = null;
      else if (mine !== null) mine = new Set([...(mine ?? []), ...areas]);
    } else note(areas ?? null);
    if (hidden()) return refresh("ping");
    clearTimeout(settle);
    settle = setTimeout(() => refresh("ping"), settleMs);
  };
  // Pings sent while disconnected were lost: refetch everything once on
  // reconnecting. A connection that keeps dropping and returning refreshes
  // once per RECONNECT_GAP_MS: reconnects meanwhile wait for the gap's end.
  const onReconnected = () => {
    const since = Date.now() - lastReconnect;
    if (since >= RECONNECT_GAP_MS) {
      lastReconnect = Date.now();
      note(null);
      return true;
    }
    reconnectLater ??= setTimeout(() => {
      reconnectLater = undefined;
      if (stopped) return;
      lastReconnect = Date.now();
      refreshAll("reconnect");
    }, RECONNECT_GAP_MS - since);
    return false;
  };
  const onConnected = (now: boolean) => {
    if (stopped) return;
    const reconnected = now && !connected && wasConnected && onReconnected();
    connected = now;
    if (now) wasConnected = true;
    schedulePolling();
    if (now && (missed !== undefined || mine !== undefined) && !hidden()) refresh(reconnected ? "reconnect" : "ping");
  };
  const onVisibility = () => {
    schedulePolling();
    // Back on view after missing changes (or with no Realtime to tell us):
    // refetch at once rather than waiting for the next ping or poll.
    if (hidden()) return;
    if (!connected) refreshAll("focus");
    else if (missed !== undefined || mine !== undefined) {
      clearTimeout(settle);
      refresh("focus");
    }
  };

  document.addEventListener("visibilitychange", onVisibility);
  // Polling covers the time until Realtime confirms the subscription.
  schedulePolling();
  const disconnect = transport({ onPing, onConnected });
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", onVisibility);
    clearTimeout(settle);
    clearTimeout(reconnectLater);
    clearInterval(poll);
    poll = undefined;
    disconnect();
  };
}

let users = 0;
let stopShared: (() => void) | undefined;
// The running service's ping handler, for the pings that come on the person's
// own topic (useMessagePings).
let sharedPing: Parameters<ChangeTransport>[0]["onPing"] | undefined;
// Starts the shared service on first use and stops it when its last user does.
export function startLiveUpdates(
  transport: ChangeTransport,
  options?: Options,
) {
  users += 1;
  if (users === 1)
    stopShared = createLiveUpdates((handlers) => {
      sharedPing = handlers.onPing;
      return transport(handlers);
    }, options);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users -= 1;
    if (users === 0) {
      stopShared?.();
      stopShared = undefined;
      sharedPing = undefined;
    }
  };
}

// Keeps the signed-in workspace's data fresh (AuthGate passes its Supabase
// client only while someone is signed in; null stops the service).
export function useLiveUpdates(client: SupabaseClient | null) {
  useEffect(
    () => (client ? startLiveUpdates(supabaseTransport(client)) : undefined),
    [client],
  );
}

// ---- Messages ----------------------------------------------------
// Each person listens on a private topic of their own (shared/messages.ts);
// the Worker pings it when a conversation they are in changes, and when a
// personal note of theirs does. The Messages
// page and the sidebar badge listen here; while the topic isn't connected they
// poll instead (MESSAGES_POLL_MS).
export const MESSAGES_POLL_MS = 5_000;
type MessageListener = (conversationId: string) => void;
const messageListeners = new Set<MessageListener>();
let messagesConnected = false;
const connectionListeners = new Set<() => void>();
export function onMessagePing(listener: MessageListener) {
  messageListeners.add(listener);
  return () => {
    messageListeners.delete(listener);
  };
}
// Whether message pings can currently arrive (otherwise poll).
export function useMessagesConnected() {
  return useSyncExternalStore(
    (listener) => {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },
    () => messagesConnected,
    () => false,
  );
}
// A change only this person may hear of (their personal note), saved in another
// tab or on another device of theirs.
export function receiveOwnPing(payload: { areas?: unknown; origin?: unknown } | undefined) {
  sharedPing?.(parseAreas(payload?.areas), isClientId(payload?.origin) ? payload.origin : undefined);
}
const setMessagesConnected = (now: boolean) => {
  if (messagesConnected === now) return;
  messagesConnected = now;
  for (const listener of connectionListeners) listener();
};
// Hands a ping to the listeners (tests, and the transport below).
export function receiveMessagePing(conversationId: string) {
  for (const listener of messageListeners) listener(conversationId);
}
export function useMessagePings(client: SupabaseClient | null, userId: string | undefined) {
  useEffect(() => {
    if (!client || !userId) return;
    let stopped = false;
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    void client.realtime
      .setAuth()
      .catch(() => undefined)
      .then(() => {
        if (stopped) return;
        channel = client
          .channel(messagesTopic(userId), { config: { private: true } })
          .on("broadcast", { event: MESSAGE_EVENT }, (message) => {
            const id = (message as { payload?: { conversationId?: unknown } }).payload?.conversationId;
            if (typeof id === "string") receiveMessagePing(id);
          })
          .on("broadcast", { event: CHANGED_EVENT }, (message) =>
            receiveOwnPing((message as { payload?: { areas?: unknown; origin?: unknown } }).payload))
          .subscribe((status) => setMessagesConnected(status === "SUBSCRIBED"));
      });
    return () => {
      stopped = true;
      setMessagesConnected(false);
      if (channel) void client.removeChannel(channel);
    };
  }, [client, userId]);
}
