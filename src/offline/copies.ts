import type { BeoView } from "../../shared/beo";
import type { FlowEvent } from "../../shared/core-records";
import type { OfflineBeo, OfflineBeos } from "../../shared/offline-beos";
import type { PullListKey } from "../../shared/pull-list";
import type { StructuredBeo } from "../../shared/structured-beo";
import { sameRestrictions } from "../../shared/guest-restrictions";
import { businessToday, utcToBusinessTime } from "../../shared/time";

// The BEOs a person keeps on this device for reading with no signal (ADR-18): the
// rules for saving one, bringing it up to date and taking it away. Where they are
// kept (src/offline/db.ts) and where they come from (src/offline/sync.ts) are
// passed in.

export type SavedBeo = {
  eventId: string;
  event: FlowEvent;
  beo: BeoView;
  // What its pages are drawn from. A copy saved before people chose which BEOs to
  // keep has none until the next time Flowbase opens online; it is drawn from
  // `beo` and the lists of its areas' photos.
  document?: StructuredBeo;
  // The keys of its files: the PDF and each picture.
  files?: string[];
  // How the PDF was drawn (PDF_DRAWING).
  drawing?: number;
  // The day it was saved, New York.
  savedOn?: string;
  syncedAt: string;
  // The event's guest restrictions changed since the person last opened this copy.
  restrictionsUpdated?: boolean;
  // The pull lists the person may check lines off (src/offline/pull-checks.ts).
  checks?: PullListKey[];
};
export type SavedFile = { key: string; blob: Blob };

// Goes up when the app draws the same BEO differently, so the PDFs kept on
// devices are made again and match their pages.
export const PDF_DRAWING = 3;

export const savedPdfKey = (eventId: string) => `beo-pdf:${eventId}`;
export const pictureKey = (attachmentId: string) => `beo-picture:${attachmentId}`;

// Why a BEO isn't saved, or its copy not brought up to date.
export const copyProblems = {
  offline: "You're offline. Connect, then try again.",
  gone: "This BEO was deleted, or you can no longer open it.",
  incomplete: "Part of this BEO couldn't be downloaded, so it isn't saved. Try again.",
  full: "This device is out of space, so the BEO isn't saved. Free some space, then try again.",
  storage: "This browser doesn't let the app save files on this device.",
} as const;
export type CopyProblem = keyof typeof copyProblems;
export class CopyError extends Error {
  readonly problem: CopyProblem;
  constructor(problem: CopyProblem) {
    super(copyProblems[problem]);
    this.name = "CopyError";
    this.problem = problem;
  }
}

export type CopyStore = {
  // Everything here belongs to one person: another person's copies go first.
  claim(userId: string): Promise<void>;
  list(): Promise<SavedBeo[]>;
  // Which of these files are already here.
  files(keys: string[]): Promise<Map<string, Blob>>;
  // The copy with its files, or nothing at all; what no copy uses any more goes.
  // Refused once the device is someone else's. `update` leaves a copy that was
  // taken away meanwhile alone.
  put(userId: string, copy: SavedBeo, files: SavedFile[], update?: boolean): Promise<void>;
  remove(eventIds: string[]): Promise<void>;
};
export type CopySource = {
  ask(beoIds: string[]): Promise<OfflineBeos>;
  picture(url: string): Promise<Blob>;
  // The BEO's PDF, from its document and its pictures by attachment id.
  pdf(document: StructuredBeo, pictures: ReadonlyMap<string, Blob>): Promise<Blob>;
};
export type Copies = { store: CopyStore; source: CopySource };

// A copy goes the day after its event ends (New York); an event that ends past
// midnight ends the next day. One saved once its event was over lasts that day.
export function copyIsOver({ event, savedOn = "" }: { event: Pick<FlowEvent, "startsAt" | "endsAt">; savedOn?: string }, now = new Date()) {
  const ends = utcToBusinessTime(new Date(event.endsAt ?? event.startsAt)).date;
  return (ends > savedOn ? ends : savedOn) < businessToday(now);
}

export async function removeEndedCopies(store: CopyStore, now = new Date()): Promise<SavedBeo[]> {
  const rows = await store.list();
  const over = rows.filter((row) => copyIsOver(row, now));
  if (over.length) await store.remove(over.map((row) => row.eventId));
  return rows.filter((row) => !over.includes(row));
}

// Make available offline: the BEO, its PDF and its pictures, all of them or none.
export async function saveCopy({ store, source }: Copies, userId: string, beoId: string): Promise<SavedBeo> {
  await store.claim(userId);
  const answer = await source.ask([beoId]);
  if (!answer.beos.length) throw new CopyError("gone");
  const kept = (await store.list()).find((row) => row.eventId === answer.beos[0].event.id);
  return keep({ store, source }, userId, answer.beos[0], answer.syncedAt, { kept });
}

const ASKED_AT_ONCE = 3;
// Each time Flowbase opens online: copies of events that are over go, and so do
// those of BEOs that were deleted or may no longer be opened. The rest are brought
// up to date; one that can't be in full stays as it was, with its time.
export async function syncCopies({ store, source }: Copies, userId: string, now = new Date()) {
  await store.claim(userId);
  const rows = await removeEndedCopies(store, now);
  for (let at = 0; at < rows.length; at += ASKED_AT_ONCE) {
    const some = rows.slice(at, at + ASKED_AT_ONCE);
    const ids = some.flatMap((row) => (row.beo.id ? [row.beo.id] : []));
    const answer = ids.length ? await source.ask(ids) : null;
    for (const row of some) {
      const found = answer?.beos.find((one) => one.event.id === row.eventId);
      if (!found || copyIsOver({ event: found.event, savedOn: row.savedOn }, now)) await store.remove([row.eventId]);
      else await keep({ store, source }, userId, found, answer!.syncedAt, { before: row, kept: row }).catch(() => undefined);
    }
  }
}

// `kept` is the copy it takes the place of; with `before` it is that copy brought
// up to date, not one the person asked for now.
async function keep({ store, source }: Copies, userId: string, { event, beo, document, checks }: OfflineBeo, syncedAt: string, { before, kept }: { before?: SavedBeo; kept?: SavedBeo }): Promise<SavedBeo> {
  const pdfKey = savedPdfKey(event.id);
  const links = Object.entries(document.context.pictures);
  const copy: SavedBeo = {
    eventId: event.id, event, beo, document, checks, files: [pdfKey, ...links.map(([id]) => pictureKey(id))],
    savedOn: before ? before.savedOn : businessToday(new Date(syncedAt)), syncedAt, drawing: PDF_DRAWING,
    ...(kept && restrictionsChanged(kept, document) && { restrictionsUpdated: true }),
  };
  const here = await store.files(copy.files!);
  const fresh: SavedFile[] = [];
  const pictures = new Map<string, Blob>();
  await Promise.all(links.map(async ([id, url]) => {
    const stored = here.get(pictureKey(id));
    const blob = stored ?? await source.picture(url).catch(() => { throw new CopyError("incomplete"); });
    pictures.set(id, blob);
    if (!stored) fresh.push({ key: pictureKey(id), blob });
  }));
  // The PDF is made again only when what it shows, or how, has changed.
  if (!here.has(pdfKey) || !before?.document || before.drawing !== PDF_DRAWING || drawnFrom(before.document) !== drawnFrom(document))
    fresh.push({ key: pdfKey, blob: await source.pdf(document, pictures).catch(() => { throw new CopyError("incomplete"); }) });
  await store.put(userId, copy, fresh, Boolean(before));
  return copy;
}

// Whether the copy has other guest restrictions than the one the person last
// opened. One from before BEOs had them has none to compare with.
const restrictionsChanged = (kept: SavedBeo, document: StructuredBeo) => {
  const was = kept.document?.context.document.beo?.restrictions;
  return Boolean(kept.restrictionsUpdated || (was && !sameRestrictions(was, document.context.document.beo?.restrictions)));
};

// A document without what differs each time it is asked for: the links.
const drawnFrom = ({ context }: StructuredBeo) =>
  JSON.stringify({ ...context, pictures: Object.keys(context.pictures).sort() });
