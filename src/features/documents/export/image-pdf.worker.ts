import { createImagePdf, type ImagePage } from "./image-pdf";

// The off-thread half of image-pdf-writer.ts: packs and deflates the pages.

export type ImagePdfMessage =
  | { type: "page"; page: ImagePage }
  | { type: "band"; rgba: Uint8ClampedArray<ArrayBuffer> }
  | { type: "end-page" }
  | { type: "file" };
// Said after "end-page" and "file" (the file's pieces); `error` when a page failed.
export type ImagePdfReply = { file?: Uint8Array<ArrayBuffer>[]; error?: string };

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<ImagePdfMessage>) => void) | null;
  postMessage: (reply: ImagePdfReply, transfer?: Transferable[]) => void;
};
const pdf = createImagePdf();

worker.onmessage = ({ data }) => {
  if (data.type === "page") pdf.startPage(data.page);
  else if (data.type === "band") pdf.addBand(data.rgba);
  else if (data.type === "file") {
    const file = pdf.file();
    worker.postMessage({ file }, file.map((part) => part.buffer));
  } else pdf.endPage().then(() => worker.postMessage({}), (cause: Error) => worker.postMessage({ error: cause.message }));
};
