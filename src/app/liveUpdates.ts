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
import { CLIENT_ID } from "../services/auth";

// Shared freshness (ADR-11): an open screen shows another user's
// committed change without navigating. A "changed" ping from Supabase Realtime
// (no record data) names the areas the write changed, and every
// screen on view that shows one of them refetches what it shows through the
// API, so the reader's access rules apply to what comes back. A ping without
// areas refetches every screen on view. While Realtime isn't connected, visible
// screens refetch every 30 seconds instead.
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
  const hidden = () => document.visibilityState === "hidden";
  const note = (areas: readonly ChangeArea[] | null) => {
    if (!areas) missed = null;
    else if (missed !== null) missed = new Set([...(missed ?? []), ...areas]);
  };

  const refresh = () => {
    if (mine !== undefined && !hidden()) {
      const own = mine === null ? null : [...mine];
      mine = undefined;
      // Joins a load already under way instead of starting it again.
      void client.refetchQueries(
        {
          type: "active",
          predicate: (query) =>
            query.state.isInvalidated && query.state.fetchStatus !== "fetching" && affectedBy(query.queryKey, own),
        },
        { cancelRefetch: false },
      );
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
    void client.invalidateQueries({ predicate, refetchType: "active" });
    for (const listener of changeListeners) listener(areas);
  };
  // Anything may have changed (a poll, lost pings): refetch everything on view.
  const refreshAll = () => {
    note(null);
    refresh();
  };
  // Polls only while Realtime is down and the page is visible.
  const schedulePolling = () => {
    const wanted = !stopped && !connected && !hidden();
    if (wanted && !poll) poll = setInterval(refreshAll, pollMs);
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
    if (hidden()) return refresh();
    clearTimeout(settle);
    settle = setTimeout(refresh, settleMs);
  };
  const onConnected = (now: boolean) => {
    if (stopped) return;
    // Pings sent while disconnected were lost: refetch once on reconnecting.
    if (now && !connected && wasConnected) note(null);
    connected = now;
    if (now) wasConnected = true;
    schedulePolling();
    if (now && (missed !== undefined || mine !== undefined) && !hidden()) refresh();
  };
  const onVisibility = () => {
    schedulePolling();
    // Back on view after missing changes (or with no Realtime to tell us):
    // refetch at once rather than waiting for the next ping or poll.
    if (hidden()) return;
    if (!connected) refreshAll();
    else if (missed !== undefined || mine !== undefined) {
      clearTimeout(settle);
      refresh();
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
    clearInterval(poll);
    poll = undefined;
    disconnect();
  };
}

let users = 0;
let stopShared: (() => void) | undefined;
// Starts the shared service on first use and stops it when its last user does.
export function startLiveUpdates(
  transport: ChangeTransport,
  options?: Options,
) {
  users += 1;
  if (users === 1) stopShared = createLiveUpdates(transport, options);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    users -= 1;
    if (users === 0) {
      stopShared?.();
      stopShared = undefined;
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
// the Worker pings it when a conversation they are in changes. The Messages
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
          .subscribe((status) => setMessagesConnected(status === "SUBSCRIBED"));
      });
    return () => {
      stopped = true;
      setMessagesConnected(false);
      if (channel) void client.removeChannel(channel);
    };
  }, [client, userId]);
}
