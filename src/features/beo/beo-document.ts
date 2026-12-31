import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DocImage } from "../../../shared/doc-model";
import { buildProposalModel, type RenderInput } from "../../../shared/proposal-model";
import type { StructuredBeo } from "../../../shared/structured-beo";
import { formatBusinessDateTime } from "../../../shared/time";
import { useResource } from "../../app/useResource";
import type { PdfFile } from "../../components/print/pdf-actions";
import { pictureKey } from "../../offline/copies";
import { cachedFile } from "../../offline/db";
import { beoApi } from "../../services/beo";
import { saveBlob } from "../documents/export/download";
import { beoFileName, type ExportFormat } from "../documents/export/file-names";
import { imageFromBlob } from "../documents/export/images";
import type { BeoInk } from "./beo-print-menu";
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
export const beoPdf = (input: RenderInput, ink: BeoInk = "color") => pdfFile(madeNow(input), input.title, ink === "black-and-white");

export async function downloadBeo(input: RenderInput, format: ExportFormat) {
  saveBlob(format === "pdf" ? await beoPdf(input) : await wordFile(madeNow(input)), beoFileName(input.title, format));
}

// The event's BEO, ready to draw. `model` is its pages once its pictures are
// in; `ready()` is the same for a file, asked for before or after that.
export function useBeoDocument(eventId: string, enabled = true) {
  const beo = useResource(["event-beo-document", eventId], () => beoApi.structured(eventId), { enabled });
  const [input, setInput] = useState<RenderInput | null>(null);
  const data = beo.data;
  // One input per loaded BEO, whoever asks for it first.
  const drawing = useRef<{ of: StructuredBeo; input: Promise<RenderInput> } | null>(null);
  const inputOf = useCallback((of: StructuredBeo) => {
    if (drawing.current?.of !== of) drawing.current = { of, input: beoRenderInput(of) };
    return drawing.current.input;
  }, []);
  useEffect(() => {
    if (!data) return;
    let live = true;
    void inputOf(data).then((made) => { if (live) setInput(made); });
    return () => { live = false; };
  }, [data, inputOf]);
  const model = useMemo(() => input && buildProposalModel(input), [input]);
  const ready = useCallback(async () => inputOf(data ?? await beoApi.structured(eventId)), [data, inputOf, eventId]);
  return { input, model, error: beo.error, ready, reload: beo.reload };
}

// The BEO's PDF, made at the first Open PDF or Print and kept while the BEO stays
// as it is. `url` is its link, once it is made. Leaving the page releases it, and
// one still being made then gets no link.
export function useBeoPdf(doc: ReturnType<typeof useBeoDocument>) {
  const [made, setMade] = useState<{ of: RenderInput; file: PdfFile } | null>(null);
  const making = useRef<{ of: RenderInput; file: Promise<PdfFile> } | null>(null);
  const links = useRef(new Set<string>());
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      for (const url of links.current) URL.revokeObjectURL(url);
      links.current.clear();
      making.current = null;
    };
  }, []);
  const { ready: input } = doc;
  const ready = useCallback(async () => {
    const of = await input();
    if (making.current?.of === of) return making.current.file;
    if (!here.current) throw new Error("The page was left.");
    const file = beoPdf(of).then((blob) => {
      if (!here.current) throw new Error("The page was left.");
      const url = URL.createObjectURL(blob);
      links.current.add(url);
      return { blob, url };
    });
    making.current = { of, file };
    try {
      setMade({ of, file: await file });
    } catch (cause) {
      making.current = null;
      throw cause;
    }
    return file;
  }, [input]);
  // Made for each print of it, and kept nowhere.
  const blackAndWhite = useCallback(async () => ({ blob: await beoPdf(await input(), "black-and-white") }), [input]);
  return { url: made && made.of === doc.input ? made.file.url : null, ready, blackAndWhite };
}
