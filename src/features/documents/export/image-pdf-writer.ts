import type { ImagePage } from "./image-pdf";
import type { ImagePdfMessage, ImagePdfReply } from "./image-pdf.worker";
import { aborted } from "./steps";

// Writes a PDF of page pictures in a worker, so packing and compressing them
// never holds the page up. Bands are handed over, not copied.
export function startImagePdf(signal?: AbortSignal) {
  const worker = new Worker(new URL("./image-pdf.worker.ts", import.meta.url), { type: "module" });
  const send = (message: ImagePdfMessage, transfer: Transferable[] = []) => worker.postMessage(message, transfer);
  const failed = new Promise<never>((_, reject) => {
    worker.onerror = () => reject(new Error("The PDF could not be written."));
  });
  const stopped = aborted(signal);
  // Either may reject when nothing is asked of the worker any more.
  failed.catch(() => undefined);
  stopped.catch(() => undefined);
  const ask = (message: ImagePdfMessage) => {
    const reply = new Promise<ImagePdfReply>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<ImagePdfReply>) => (data.error ? reject(new Error(data.error)) : resolve(data));
    });
    send(message);
    return Promise.race([reply, failed, stopped]);
  };
  return {
    startPage: (page: ImagePage) => send({ type: "page", page }),
    addBand: (rgba: Uint8ClampedArray<ArrayBuffer>) => send({ type: "band", rgba }, [rgba.buffer]),
    // Waits until the page is compressed, so pages never pile up in memory.
    endPage: async () => { await ask({ type: "end-page" }); },
    file: async () => new Blob((await ask({ type: "file" })).file, { type: "application/pdf" }),
    // Always called at the end, finished or not.
    close: () => worker.terminate(),
  };
}
