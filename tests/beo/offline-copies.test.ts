// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { noGuestRestrictions, type GuestRestrictions } from "../../shared/guest-restrictions";
import type { OfflineBeo, OfflineBeos } from "../../shared/offline-beos";
import { CopyError, copyIsOver, pictureKey, removeEndedCopies, saveCopy, savedPdfKey, syncCopies, type CopySource, type CopyStore, type SavedBeo } from "../../src/offline/copies";

// The BEOs kept on a device: what is saved, brought up to date and taken away.
// The store and the server are stand-ins; the store keeps all of a copy or none,
// as the browser's does.

const ME = "a1000000-0000-4000-8000-000000000001";
const beoId = (n: number) => `b1000000-0000-4000-8000-00000000000${n}`;
const eventId = (n: number) => `e1000000-0000-4000-8000-00000000000${n}`;

// Only the parts the copies read.
const offlineBeo = (n: number, change: { restrictions?: GuestRestrictions | null; notes?: string; pictures?: string[]; startsAt?: string; endsAt?: string | null } = {}) => ({
  event: { id: eventId(n), title: `Synthetic event ${n}`, startsAt: change.startsAt ?? "2026-12-05T23:00:00.000Z", endsAt: change.endsAt === undefined ? "2026-12-06T03:00:00.000Z" : change.endsAt },
  beo: { id: beoId(n), eventId: eventId(n) },
  document: { beoId: beoId(n), context: { document: { notes: change.notes ?? "First", ...(change.restrictions !== undefined && { beo: { restrictions: change.restrictions } }) }, pictures: Object.fromEntries((change.pictures ?? ["p1", "p2"]).map((id) => [id, `https://files.example/${id}?signed=${Math.random()}`])) } },
}) as unknown as OfflineBeo;

let rows: Map<string, SavedBeo>;
let files: Map<string, Blob>;
let owner: string | null;
let refusal: Error | null;
const store: CopyStore = {
  claim: async (userId) => {
    if (owner && owner !== userId) { rows.clear(); files.clear(); }
    owner = userId;
  },
  list: async () => [...rows.values()],
  files: async (keys) => new Map(keys.flatMap((key) => (files.has(key) ? [[key, files.get(key)!] as const] : []))),
  put: async (userId, copy, added, update) => {
    if (refusal) throw refusal;
    if (owner !== userId) throw new CopyError("gone");
    if (update && !rows.has(copy.eventId)) return;
    for (const { key, blob } of added) files.set(key, blob);
    rows.set(copy.eventId, copy);
    const used = new Set([...rows.values()].flatMap((row) => row.files ?? []));
    for (const key of files.keys()) if (!used.has(key)) files.delete(key);
  },
  remove: async (ids) => { for (const id of ids) rows.delete(id); },
};

let live: OfflineBeo[];
let at: string;
let asked: string[][];
let broken: Set<string>;
let made: number;
const source: CopySource = {
  ask: async (ids): Promise<OfflineBeos> => {
    asked.push(ids);
    return { syncedAt: at, beos: live.filter((one) => ids.includes(one.beo.id!)) };
  },
  picture: async (url) => {
    const id = new URL(url).pathname.slice(1);
    if (broken.has(id)) throw new Error("Not found");
    return new Blob([id]);
  },
  pdf: async (document, pictures) => {
    if (broken.has("pdf")) throw new Error("Not drawn");
    made += 1;
    return new Blob([JSON.stringify([document.context.document, [...pictures.keys()]])]);
  },
};
const copies = { store, source };
const before = new Date("2026-12-04T15:00:00.000Z");

beforeEach(() => {
  rows = new Map();
  files = new Map();
  owner = null;
  refusal = null;
  live = [offlineBeo(1), offlineBeo(2)];
  at = "2026-12-04T15:00:00.000Z";
  asked = [];
  broken = new Set();
  made = 0;
});

describe("saving a BEO", () => {
  it("keeps the BEO, its PDF and its pictures, and nothing that wasn't asked for", async () => {
    await saveCopy(copies, ME, beoId(1));
    expect([...rows.keys()]).toEqual([eventId(1)]);
    expect(rows.get(eventId(1))).toMatchObject({ syncedAt: at, savedOn: "2026-12-04" });
    expect([...files.keys()].sort()).toEqual([savedPdfKey(eventId(1)), pictureKey("p1"), pictureKey("p2")].sort());
  });

  it("saves nothing when a photo or the PDF can't be had", async () => {
    for (const part of ["p2", "pdf"]) {
      broken = new Set([part]);
      await expect(saveCopy(copies, ME, beoId(1))).rejects.toMatchObject({ problem: "incomplete" });
      expect(rows.size).toBe(0);
      expect(files.size).toBe(0);
    }
  });

  it("says when the device is out of space, and saves nothing", async () => {
    refusal = new CopyError("full");
    await expect(saveCopy(copies, ME, beoId(1))).rejects.toThrow("out of space");
    expect(rows.size).toBe(0);
  });

  it("says when the BEO is gone or may not be opened", async () => {
    live = [];
    await expect(saveCopy(copies, ME, beoId(1))).rejects.toMatchObject({ problem: "gone" });
  });

  it("saves nothing for someone who signed out while it was being made", async () => {
    const pdf = source.pdf;
    const leaving = { store, source: { ...source, pdf: (...input: Parameters<typeof pdf>) => { owner = null; return pdf(...input); } } };
    await expect(saveCopy(leaving, ME, beoId(1))).rejects.toThrow();
    expect(rows.size).toBe(0);
  });
});

describe("opening Flowbase online", () => {
  it("brings a changed BEO's copy and its time up to date, with a new PDF and only its new pictures", async () => {
    await saveCopy(copies, ME, beoId(1));
    live = [offlineBeo(1, { notes: "Second", pictures: ["p2", "p3"] })];
    at = "2026-12-05T14:00:00.000Z";
    await syncCopies(copies, ME, before);
    const row = rows.get(eventId(1))!;
    expect(row.syncedAt).toBe(at);
    expect(row.document?.context.document).toEqual({ notes: "Second" });
    expect(made).toBe(2);
    expect(await files.get(savedPdfKey(eventId(1)))!.text()).toContain("Second");
    expect([...files.keys()].sort()).toEqual([savedPdfKey(eventId(1)), pictureKey("p2"), pictureKey("p3")].sort());
  });

  it("draws the PDF again only when the BEO changed", async () => {
    await saveCopy(copies, ME, beoId(1));
    live = [offlineBeo(1)];
    at = "2026-12-05T14:00:00.000Z";
    await syncCopies(copies, ME, before);
    expect(rows.get(eventId(1))!.syncedAt).toBe(at);
    expect(made).toBe(1);
  });

  it("draws the PDF of an unchanged BEO again when the app draws BEOs differently", async () => {
    await saveCopy(copies, ME, beoId(1));
    rows.set(eventId(1), { ...rows.get(eventId(1))!, drawing: undefined });
    await syncCopies(copies, ME, before);
    await syncCopies(copies, ME, before);
    expect(made).toBe(2);
  });

  it("asks only for the BEOs that are kept here, and for none when there are none", async () => {
    await syncCopies(copies, ME, before);
    expect(asked).toEqual([]);
    await saveCopy(copies, ME, beoId(2));
    asked = [];
    await syncCopies(copies, ME, before);
    expect(asked).toEqual([[beoId(2)]]);
    expect([...rows.keys()]).toEqual([eventId(2)]);
  });

  it("keeps the whole earlier copy, with its time, when the new one can't be had in full", async () => {
    await saveCopy(copies, ME, beoId(1));
    const earlier = rows.get(eventId(1));
    live = [offlineBeo(1, { notes: "Second", pictures: ["p1", "p2", "p3"] })];
    broken = new Set(["p3"]);
    at = "2026-12-05T14:00:00.000Z";
    await syncCopies(copies, ME, before);
    expect(rows.get(eventId(1))).toBe(earlier);
    expect(files.has(pictureKey("p3"))).toBe(false);
  });

  it("removes the copy of a BEO that was deleted or may no longer be opened", async () => {
    await saveCopy(copies, ME, beoId(1));
    await saveCopy(copies, ME, beoId(2));
    live = [offlineBeo(2)];
    await syncCopies(copies, ME, before);
    expect([...rows.keys()]).toEqual([eventId(2)]);
  });

  it("leaves every copy alone when the server can't be reached", async () => {
    await saveCopy(copies, ME, beoId(1));
    const cut = { store, source: { ...source, ask: async () => { throw new TypeError("Failed to fetch"); } } };
    await expect(syncCopies(cut, ME, before)).rejects.toThrow();
    expect(rows.size).toBe(1);
  });

  it("removes another person's copies first", async () => {
    await saveCopy(copies, ME, beoId(1));
    await syncCopies(copies, "a1000000-0000-4000-8000-000000000002", before);
    expect(rows.size).toBe(0);
    expect(files.size).toBe(0);
  });

  it("completes a copy from before people chose which BEOs to keep", async () => {
    const { event, beo } = offlineBeo(1);
    rows.set(eventId(1), { eventId: eventId(1), event, beo, syncedAt: "2026-12-01T10:00:00.000Z" });
    owner = ME;
    await syncCopies(copies, ME, before);
    expect(rows.get(eventId(1))).toMatchObject({ document: { beoId: beoId(1) }, syncedAt: at });
    expect(files.has(savedPdfKey(eventId(1)))).toBe(true);
  });
});

describe("a copy's guest restrictions", () => {
  const peanuts: GuestRestrictions = { ...noGuestRestrictions, allergies: ["Peanuts"], updatedAt: "2026-12-04T10:00:00.000Z" };
  const both: GuestRestrictions = { ...peanuts, allergies: ["Peanuts", "Milk"], updatedAt: "2026-12-05T10:00:00.000Z" };
  const row = () => rows.get(eventId(1))!;
  const sync = async (restrictions: GuestRestrictions) => {
    live = [offlineBeo(1, { restrictions })];
    await syncCopies(copies, ME, before);
  };

  it("are marked as updated when they changed, with the new ones and a new PDF, until the copy is opened", async () => {
    live = [offlineBeo(1, { restrictions: peanuts })];
    await saveCopy(copies, ME, beoId(1));
    await sync(peanuts);
    expect(row().restrictionsUpdated).toBeUndefined();
    await sync(both);
    expect(row()).toMatchObject({ restrictionsUpdated: true, document: { context: { document: { beo: { restrictions: both } } } } });
    expect(await files.get(savedPdfKey(eventId(1)))!.text()).toContain("Milk");
    // Still news at the next sync, though nothing changed since.
    await sync(both);
    expect(row().restrictionsUpdated).toBe(true);
    // Opened.
    rows.set(eventId(1), { ...row(), restrictionsUpdated: false });
    await sync(both);
    expect(row().restrictionsUpdated).toBeUndefined();
  });

  it("are marked by Update now too", async () => {
    live = [offlineBeo(1, { restrictions: peanuts })];
    await saveCopy(copies, ME, beoId(1));
    live = [offlineBeo(1, { restrictions: both })];
    await saveCopy(copies, ME, beoId(1));
    expect(row().restrictionsUpdated).toBe(true);
  });

  it("aren't marked by a save that changed none of them, another change, or a copy from before BEOs had them", async () => {
    live = [offlineBeo(1)];
    await saveCopy(copies, ME, beoId(1));
    await sync(peanuts);
    expect(row().restrictionsUpdated).toBeUndefined();
    await sync({ ...peanuts, updatedAt: "2026-12-05T10:00:00.000Z" });
    expect(row().restrictionsUpdated).toBeUndefined();
    live = [offlineBeo(1, { restrictions: peanuts, notes: "Second" })];
    await syncCopies(copies, ME, before);
    expect(row().restrictionsUpdated).toBeUndefined();
  });
});

describe("after the event", () => {
  const event = (startsAt: string, endsAt: string | null) => ({ event: { startsAt, endsAt } });
  it("a copy goes the day after its event ends, New York time", () => {
    // Dec 5, 6 PM to 10 PM in New York.
    const evening = event("2026-12-05T23:00:00.000Z", "2026-12-06T03:00:00.000Z");
    expect(copyIsOver(evening, new Date("2026-12-06T04:59:00.000Z"))).toBe(false);
    expect(copyIsOver(evening, new Date("2026-12-06T05:01:00.000Z"))).toBe(true);
    // Ends at 1 AM on Dec 6: kept that day.
    const late = event("2026-12-05T23:00:00.000Z", "2026-12-06T06:00:00.000Z");
    expect(copyIsOver(late, new Date("2026-12-06T20:00:00.000Z"))).toBe(false);
    expect(copyIsOver(late, new Date("2026-12-07T05:01:00.000Z"))).toBe(true);
    // No end time: the day it starts.
    expect(copyIsOver(event("2026-12-05T23:00:00.000Z", null), new Date("2026-12-06T15:00:00.000Z"))).toBe(true);
  });

  it("one saved once its event was over lasts the day it was saved", async () => {
    at = "2026-12-20T15:00:00.000Z";
    await saveCopy(copies, ME, beoId(1));
    expect(await removeEndedCopies(store, new Date("2026-12-20T22:00:00.000Z"))).toHaveLength(1);
    expect(await removeEndedCopies(store, new Date("2026-12-21T15:00:00.000Z"))).toEqual([]);
    expect(rows.size).toBe(0);
  });

  it("goes when Flowbase opens, with or without a signal", async () => {
    await saveCopy(copies, ME, beoId(1));
    live = [offlineBeo(1), offlineBeo(2, { startsAt: "2026-12-24T23:00:00.000Z", endsAt: null })];
    await saveCopy(copies, ME, beoId(2));
    expect((await removeEndedCopies(store, new Date("2026-12-08T15:00:00.000Z"))).map((row) => row.eventId)).toEqual([eventId(2)]);
    await syncCopies(copies, ME, new Date("2026-12-26T15:00:00.000Z"));
    expect(rows.size).toBe(0);
  });
});
