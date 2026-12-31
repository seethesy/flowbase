import {
  placedBefore, pullListFlags, pullListLabels, samePullGroupName, withoutPullGroup, withPullGroups, withPullLineMoved,
  type PullLine, type PullLineMove, type PullList, type PullListKey,
} from "../../shared/pull-list";

// An event's pull lists that answer the API's section routes from memory, for the
// screens that show them. Invented data only.
export const pullEventId = "c7360000-0000-4000-8000-0000000000e2";
export const uuid = (n: number) => `c7360000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Fields = Partial<PullLine> & { name: string };
export const pullLine = (n: number, fields: Fields): PullLine => ({
  id: uuid(n), truckId: null, list: "rental", itemId: uuid(900), sectionId: null, sectionName: null, groupId: null, position: 0, quantity: 1, tbd: false,
  notes: "", unload: "", status: "to_pull", setupDay: false, generated: true, edited: false, addedBy: null, statusBy: null, statusAt: null,
  canRemove: true, subitemChoices: null, shortfall: null, suggestions: [], ...fields,
});

export type Who = "admin" | "sales" | "puller";
export function pullLists(lines: PullLine[], groups: Partial<Record<PullListKey, { id: string; name: string }[]>> = {}, who: Who = "admin"): PullList {
  const lists = (["rental", "bar", "misc"] as const).map((list) => ({
    list, label: pullListLabels[list], hidden: false, pullers: [], groups: groups[list] ?? [],
    lines: lines.filter((line) => line.list === list).map((line) => ({ ...line, canRemove: who !== "puller" })),
  }));
  return {
    eventId: pullEventId, exists: true, scheduledAt: null, scheduledDate: null, scheduledTime: null, generatedAt: null, ...pullListFlags(null, lists), lists,
    can: { manage: who === "admin", edit: who !== "puller", add: who !== "puller", check: true },
  };
}

// Every write, as "METHOD path-after-the-list" with what was sent.
export type Written = { at: string; body: unknown };
export function pullListServer(start: PullList) {
  const server = {
    list: start,
    writes: [] as Written[],
    // The next write is refused with this.
    refuse: null as string | null,
    answer(path: string, init?: RequestInit): Response | null {
      const at = path.split(`/events/${pullEventId}/pull-list`)[1]?.split("?")[0];
      if (at === undefined) return null;
      const method = init?.method ?? "GET";
      if (method === "GET") return Response.json(server.list);
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null;
      server.writes.push({ at: `${method} ${at}`, body });
      if (server.refuse) {
        const message = server.refuse;
        server.refuse = null;
        return Response.json({ error: { code: "ALREADY_EXISTS", message, requestId: uuid(999) } }, { status: 409 });
      }
      const [, kind, id, action] = at.split("/");
      if (kind === "lines" && action === "move") server.list = withPullLineMoved(server.list, id, body as PullLineMove);
      if (kind === "groups" && !id) {
        const { list, name } = body as { list: PullListKey; name: string };
        server.list = { ...server.list, lists: server.list.lists.map((each) => (each.list === list && !each.groups.some((group) => samePullGroupName(group.name, name))
          ? { ...each, groups: [...each.groups, { id: uuid(700 + each.groups.length), name }] } : each)) };
      }
      if (kind === "groups" && id && method === "PATCH")
        server.list = withPullGroups(server.list, id, (groups) => groups.map((group) => (group.id === id ? { ...group, name: String(body!.name) } : group)));
      if (kind === "groups" && action === "move")
        server.list = withPullGroups(server.list, id, (groups) =>
          placedBefore(groups.filter((group) => group.id !== id), groups.find((group) => group.id === id)!, body!.before as string | null));
      if (kind === "groups" && method === "DELETE") server.list = withoutPullGroup(server.list, id);
      return Response.json(server.list);
    },
  };
  return server;
}

// What the list reads from top to bottom: its sections in brackets, and its lines.
export const readList = (list: Element | null | undefined) => [...list?.querySelectorAll(":scope > li") ?? []].map((row) => {
  const name = row.querySelector<HTMLElement>(".pull-band-name");
  return name ? `[${name instanceof HTMLInputElement ? name.value : name.textContent}]` : row.querySelector(".pull-item")!.textContent;
});
