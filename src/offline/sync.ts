import { offlineBeosSchema } from "../../shared/offline-beos";
import type { PullList } from "../../shared/pull-list";
import { queryClient } from "../app/queryClient";
import { beoRenderInputWith, beoPdf } from "../features/beo/beo-document";
import { fetchFile } from "../features/documents/export/download";
import { ApiRequestError, request } from "../services/core";
import { preparationApi } from "../services/preparation";
import { CopyError, saveCopy, syncCopies, type Copies } from "./copies";
import { checkStore, copyStore, isNetworkError } from "./db";
import { sendChecks, type CheckSource } from "./pull-checks";

// Keeping BEOs on this device: what src/offline/copies.ts does, with the API, the
// file store, the browser's own PDF renderer and IndexedDB behind it.
const copies: Copies = {
  store: copyStore,
  source: {
    ask: (beoIds) => request(offlineBeosSchema, "/api/offline-beos", "POST", { beoIds }).catch((error: unknown) => {
      // Someone who may not open BEOs any more keeps none.
      if (error instanceof ApiRequestError && error.status === 403) return { syncedAt: new Date().toISOString(), beos: [] };
      throw error;
    }),
    picture: fetchFile,
    pdf: async (document, pictures) => beoPdf(await beoRenderInputWith(document, pictures)),
  },
};

// Screens that show a copy, or its time, read it again.
const shown = () => Promise.all([["offline-beo"], ["offline-beos"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));

export async function saveOfflineBeo(userId: string, beoId: string) {
  try {
    await saveCopy(copies, userId, beoId);
  } catch (error) {
    throw !(error instanceof CopyError) && isNetworkError(error) ? new CopyError("offline") : error;
  } finally {
    await shown();
  }
}

export async function removeOfflineBeo(eventId: string) {
  await copyStore.remove([eventId]);
  await shown();
}

// Refused for good: the line or the event is gone, or isn't theirs to check any more.
const isRefused = (error: unknown) => error instanceof ApiRequestError && error.status >= 400 && error.status < 500 && ![401, 408, 429].includes(error.status);
const checks: CheckSource = {
  lines: (eventId) => preparationApi.pullList(eventId).catch((error: unknown): PullList | null => {
    if (isRefused(error)) return null;
    throw error;
  }),
  save: ({ eventId, lineId, checked }) => preparationApi.setPullStatus(eventId, lineId, checked ? "pulled" : "to_pull").then(async () => {
    await queryClient.invalidateQueries({ queryKey: ["event-pull-list", eventId] });
    return true;
  }, (error: unknown) => {
    if (isRefused(error)) return false;
    throw error;
  }),
};
// The checks made with no signal go first, so the copies come back with them. One
// that can't be sent now waits on, and stays on its copy.
async function sendThenCopy(userId: string) {
  await copyStore.claim(userId);
  await sendChecks({ store: checkStore, source: checks }).catch(() => undefined);
  await syncCopies(copies, userId);
}

let running: Promise<void> | null = null;
export function syncOfflineBeos(userId: string) {
  running ??= sendThenCopy(userId).finally(() => { running = null; return shown(); });
  return running;
}
