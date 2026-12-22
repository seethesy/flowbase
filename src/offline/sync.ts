import { offlineBeosSchema } from "../../shared/offline-beos";
import { queryClient } from "../app/queryClient";
import { beoRenderInputWith, beoPdf } from "../features/beo/beo-document";
import { fetchFile } from "../features/documents/export/download";
import { ApiRequestError, request } from "../services/core";
import { CopyError, saveCopy, syncCopies, type Copies } from "./copies";
import { copyStore, isNetworkError } from "./db";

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

let running: Promise<void> | null = null;
export function syncOfflineBeos(userId: string) {
  running ??= syncCopies(copies, userId).finally(() => { running = null; return shown(); });
  return running;
}
