import { beforeEach, describe, expect, it } from "vitest";
import { beoDetails } from "../../shared/beo-details";
import type { OfflineBeo } from "../../shared/offline-beos";
import type { PullList, PullStatus } from "../../shared/pull-list";
import { saveCopy, type SavedBeo } from "../../src/offline/copies";
import { sendChecks, withCheck, type CheckSource, type CheckStore, type PullCheck } from "../../src/offline/pull-checks";
import { BEO_IDS, beoView } from "../fixtures/beo/beo-view";
import { olderBeo } from "../fixtures/beo/older-beo";

// Pull list lines checked with no signal: what is sent once there is one, and what
// the copy on the device shows meanwhile. The store and the server are stand-ins.

const EVENT = BEO_IDS.event;
const OTHER_EVENT = "e1000000-0000-4000-8000-000000000002";
const check = (lineId: string, change: Partial<PullCheck> = {}): PullCheck => ({ lineId, eventId: EVENT, checked: true, at: "2026-12-05T18:00:00.000Z", ...change });

let kept: Map<string, PullCheck>;
let lines: Map<string, { event: string; status: PullStatus; statusAt: string | null }>;
let sent: string[];
let problem: ((lineId: string) => boolean) | null;
const store: CheckStore = {
  waiting: async () => [...kept.values()],
  drop: async (one) => { if (kept.get(one.lineId)?.at === one.at) kept.delete(one.lineId); },
};
const source: CheckSource = {
  // Only the parts that sending reads.
  lines: async (event) => ({ lists: [{ lines: [...lines].flatMap(([id, line]) => (line.event === event ? [{ id, ...line }] : [])) }] }) as unknown as PullList,
  save: async ({ lineId, checked }) => {
    if (problem?.(lineId)) throw new TypeError("Failed to fetch");
    sent.push(`${lineId} ${checked}`);
    return true;
  },
};
const send = (from: Partial<CheckSource> = {}) => sendChecks({ store, source: { ...source, ...from } });
const wait = (...checks: PullCheck[]) => { for (const one of checks) kept.set(one.lineId, one); };

beforeEach(() => {
  kept = new Map();
  lines = new Map(["chairs", "linens", "chargers"].map((id) => [id, { event: EVENT, status: "to_pull", statusAt: null }]));
  sent = [];
  problem = null;
});

describe("sending the checks made with no signal", () => {
  it("sends each once, in the order they were made", async () => {
    lines.set("heaters", { event: OTHER_EVENT, status: "pulled", statusAt: "2026-12-05T17:00:00.000Z" });
    wait(check("linens", { at: "2026-12-05T18:05:00.000Z" }), check("chairs"), check("heaters", { eventId: OTHER_EVENT, checked: false }));
    await send();
    expect(sent).toEqual(["chairs true", "linens true", "heaters false"]);
    await send();
    expect(sent).toHaveLength(3);
  });

  it("leaves a line that is gone, is so already or was changed by someone else later", async () => {
    lines.set("linens", { event: EVENT, status: "loaded", statusAt: "2026-12-05T17:00:00.000Z" });
    lines.set("chargers", { event: EVENT, status: "to_pull", statusAt: "2026-12-05T18:30:00.000Z" });
    wait(check("removed"), check("linens"), check("chargers"), check("chairs"));
    await send();
    expect(sent).toEqual(["chairs true"]);
    expect(kept.size).toBe(0);
  });

  it("lets go of the ones the server refuses, and of an event the person may no longer open", async () => {
    wait(check("chairs"), check("linens"));
    await send({ save: async () => false });
    expect(kept.size).toBe(0);
    wait(check("chairs"));
    await send({ lines: async () => null });
    expect(kept.size).toBe(0);
    expect(sent).toEqual([]);
  });

  it("keeps the ones that didn't reach the server for the next time", async () => {
    wait(check("chairs"), check("linens", { at: "2026-12-05T18:05:00.000Z" }));
    problem = (lineId) => lineId === "linens";
    await expect(send()).rejects.toThrow("Failed to fetch");
    expect([...kept.keys()]).toEqual(["linens"]);
    problem = null;
    await send();
    expect(sent).toEqual(["chairs true", "linens true"]);
    expect(kept.size).toBe(0);
  });

  it("keeps a check made again while it was being sent", async () => {
    wait(check("chairs"));
    await send({ save: async () => { wait(check("chairs", { checked: false, at: "2026-12-05T18:10:00.000Z" })); return true; } });
    expect(kept.get("chairs")).toMatchObject({ checked: false });
  });
});

describe("a check on the copy", () => {
  const view = beoView();
  const copyOf = (): SavedBeo => ({
    eventId: EVENT, event: {} as SavedBeo["event"], beo: view, document: olderBeo(view), checks: ["rental"], files: [], savedOn: "2026-12-04", syncedAt: "2026-12-04T15:00:00.000Z", drawing: 3,
  });
  const shown = (copy: SavedBeo) => {
    const { template, document, values, guestCount, company } = copy.document!.context;
    const { pullLists } = beoDetails({ template, document, values, title: "", guestCount, company });
    return pullLists.flatMap((list) => list.sections.flatMap((section) => section.lines.map((line) => [line.name, line.pulled, line.loaded])));
  };

  it("shows in its details, and its PDF is made again", () => {
    const before = copyOf();
    expect(shown(before)).toEqual([["Chafing dish", true, true]]);
    const off = withCheck(before, { lineId: BEO_IDS.dish, checked: false });
    // No longer pulled is no longer loaded.
    expect(shown(off)).toEqual([["Chafing dish", false, false]]);
    expect(off.beo.content.pullTables[0].sections[0].lines[0]).toMatchObject({ pulled: false, loaded: false });
    expect(off.drawing).not.toBe(before.drawing);
    expect(shown(withCheck(off, { lineId: BEO_IDS.dish, checked: true }))).toEqual([["Chafing dish", true, false]]);
    expect(shown(before)).toEqual([["Chafing dish", true, true]]);
  });

  it("is kept with who may check which lists", async () => {
    const saved: SavedBeo[] = [];
    const answer = { event: { id: EVENT, title: "Synthetic event", startsAt: "2026-12-05T23:00:00.000Z", endsAt: null }, beo: view, document: olderBeo(view), checks: ["rental"] } as unknown as OfflineBeo;
    await saveCopy({
      store: { claim: async () => undefined, list: async () => saved, files: async () => new Map(), put: async (_, copy) => { saved.push(copy); }, remove: async () => undefined },
      source: { ask: async () => ({ syncedAt: "2026-12-04T15:00:00.000Z", beos: [answer] }), picture: async () => new Blob(), pdf: async () => new Blob(["pdf"]) },
    }, "me", view.id!);
    expect(saved.map((copy) => copy.checks)).toEqual([["rental"]]);
  });
});
