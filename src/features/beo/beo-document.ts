import { useCallback, useEffect, useMemo, useState } from "react";
import type { DocImage } from "../../../shared/doc-model";
import { buildProposalModel, type RenderInput } from "../../../shared/proposal-model";
import type { StructuredBeo } from "../../../shared/structured-beo";
import { formatBusinessDateTime } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import { pictureKey } from "../../offline/copies";
import { cachedFile } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { saveBlob } from "../documents/export/download";
import { beoFileName, type ExportFormat } from "../documents/export/file-names";
import { imageFromBlob } from "../documents/export/images";
import { loadPictures, pdfFile, renderInputOf, wordFile } from "../documents/render/structured-files";

// A BEO in the browser. Its page, printout, PDF, Word file and offline copy are
// all drawn from one structured document, as the signed-in person may see it.

// Its pictures; with no signal, the ones kept on this device.
export async function beoPictures(urls: Record<string, string>): Promise<Map<string, DocImage>> {
  const pictures = await loadPictures(urls);
  await Promise.all(Object.keys(urls).filter((id) => !pictures.has(id)).map(async (id) => {
    const file = await cachedFile(pictureKey(id));
    const image = file && await imageFromBlob(file.blob);
    if (image) pictures.set(id, image);
  }));
  return pictures;
}

// The same from picture files at hand, by attachment id (the copy kept on this device).
export async function beoRenderInputWith(beo: StructuredBeo, files: ReadonlyMap<string, Blob>): Promise<RenderInput> {
  const pictures = new Map<string, DocImage>();
  for (const [id, file] of files) {
    const image = await imageFromBlob(file);
    if (image) pictures.set(id, image);
  }
  return renderInputOf(beo.context, beo.context.document, pictures);
}

export const beoRenderInput = async (beo: StructuredBeo): Promise<RenderInput> =>
  renderInputOf(beo.context, beo.context.document, await beoPictures(beo.context.pictures));

// Its files say when they were made.
const madeNow = (input: RenderInput) => buildProposalModel({ ...input, printedAt: formatBusinessDateTime(new Date()) });
export const beoPdf = (input: RenderInput) => pdfFile(madeNow(input), input.title);

export async function downloadBeo(input: RenderInput, format: ExportFormat) {
  saveBlob(format === "pdf" ? await beoPdf(input) : await wordFile(madeNow(input)), beoFileName(input.title, format));
}

// The event's BEO, ready to draw. `model` is its pages once its pictures are
// in; `ready()` is the same for a file, asked for before or after that.
export function useBeoDocument(eventId: string, enabled = true) {
  const beo = useResource(["event-beo-document", eventId], () => beoApi.structured(eventId), { enabled });
  const [drawn, setDrawn] = useState<{ beo: StructuredBeo; input: RenderInput } | null>(null);
  const data = beo.data;
  useEffect(() => {
    if (!data) return;
    let live = true;
    void beoRenderInput(data).then((input) => { if (live) setDrawn({ beo: data, input }); });
    return () => { live = false; };
  }, [data]);
  const input = drawn?.input ?? null;
  const model = useMemo(() => input && buildProposalModel(input), [input]);
  const ready = useCallback(async () => (data && drawn?.beo === data ? drawn.input : beoRenderInput(data ?? await beoApi.structured(eventId))), [data, drawn, eventId]);
  return { input, model, error: beo.error, ready, reload: beo.reload };
}

// The BEO's PDF as a link, made once it is asked for (`input` given).
export function useBeoPdfUrl(input: RenderInput | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!input) return;
    let live = true;
    let made = "";
    beoPdf(input).then((blob) => {
      if (!live) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }).catch(() => { if (live) setUrl(null); });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [input]);
  return url;
}
