import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import { CHANGED_EVENT, CHANGES_CHANNEL, type ChangeArea } from "../../shared/realtime";

// Stands in for Supabase Realtime, which the test stack doesn't run: the page's
// socket joins every channel it asks for and its heartbeats are answered, so
// live updates count as connected and the fallback timer stops. `ping` sends
// the "changed" ping the Worker would broadcast after a committed write.
// Set it up before the page loads.
export async function fakeRealtime(page: Page) {
  const sockets: WebSocketRoute[] = [];
  const joined = new Set<string>();
  const topic = `realtime:${CHANGES_CHANNEL}`;
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, (socket) => {
    sockets.push(socket);
    socket.onMessage((raw) => {
      if (typeof raw !== "string") return;
      const [joinRef, ref, to, event] = JSON.parse(raw) as [string | null, string | null, string, string];
      if (event === "phx_join") joined.add(to);
      if (event === "phx_leave") joined.delete(to);
      // Joins, leaves, heartbeats and token updates all succeed.
      if (ref !== null) socket.send(JSON.stringify([joinRef, ref, to, "phx_reply", { status: "ok", response: {} }]));
    });
  });
  return {
    // Waits until the page listens for change pings.
    connected: () => expect.poll(() => joined.has(topic), { message: "joined the changes channel" }).toBe(true),
    ping: (areas: ChangeArea[] | null) => {
      const payload = { at: new Date().toISOString(), ...(areas && { areas }) };
      for (const socket of sockets)
        socket.send(JSON.stringify([null, null, topic, "broadcast", { type: "broadcast", event: CHANGED_EVENT, payload }]));
    },
  };
}
