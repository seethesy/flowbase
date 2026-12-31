import type { StructuredContext, StructuredDocument } from "../../../../shared/structured-document";
import { DOCX_MIME, writeDocx } from "../export/docx-writer";
import type { DocImage, DocModel } from "../../../../shared/doc-model";
import { imageFromUrl } from "../export/images";
import { browserFonts } from "./fonts";
import { forWord, renderPdf } from "../../../../shared/doc-pdf";
import { buildProposalModel, type RenderInput } from "../../../../shared/proposal-model";
import { currentCrmName } from "../../../app/crm-name";

// A structured proposal in the browser: its pictures, the render
// input, and the Word and PDF files made from one model.

// Pictures by attachment id, as PNG or JPEG (what PDF and Word both take).
export async function loadPictures(urls: Record<string, string>): Promise<Map<string, DocImage>> {
  const found = new Map<string, DocImage>();
  await Promise.all(Object.entries(urls).map(async ([id, url]) => {
    const image = await imageFromUrl(url);
    if (!image) return;
    found.set(id, image.type === "png" || image.type === "jpg" ? image : (await redraw(image, 1)) ?? image);
  }));
  return found;
}

export function renderInputOf(context: StructuredContext, document: StructuredDocument, pictures: ReadonlyMap<string, DocImage>, values = context.values): RenderInput {
  const style = context.template.content.style;
  const picture = (attachmentId?: string | null) => (attachmentId ? pictures.get(attachmentId) ?? null : null);
  return {
    template: context.template,
    document,
    values,
    title: values.eventTitle || context.eventTitle,
    guestCount: values.guestCount && /^\d+$/.test(values.guestCount) ? Number(values.guestCount) : context.guestCount,
    salesperson: context.salesperson,
    you: context.you,
    company: context.company,
    images: {
      logo: picture(style.logo?.attachmentId),
      watermark: picture(style.watermark?.attachmentId),
      // A BEO's area pictures too.
      photos: new Map([...document.photos, ...(document.beo?.areaPhotos ?? [])].flatMap((photo) => {
        const image = pictures.get(photo.attachmentId);
        return image ? [[photo.id, image] as const] : [];
      })),
      inserts: pictures,
    },
  };
}

// A picture drawn on white at an opacity, as PNG (Word's faded watermark).
async function redraw(image: DocImage, opacity: number): Promise<DocImage | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([image.data as BlobPart], { type: image.type === "jpg" ? "image/jpeg" : `image/${image.type}` }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalAlpha = opacity;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) return null;
    return { ...image, type: "png", data: new Uint8Array(await png.arrayBuffer()) };
  } catch {
    return null;
  }
}

export async function wordFile(model: DocModel) {
  const mark = model.page?.watermark;
  const faded = mark ? await redraw(mark.image, mark.opacity) : null;
  const placed = await forWord(model, browserFonts);
  const blob = await writeDocx(mark && placed.page ? { ...placed, page: { ...placed.page, watermark: faded ? { image: faded, opacity: 1 } : null } } : placed);
  return blob.type === DOCX_MIME ? blob : new Blob([blob], { type: DOCX_MIME });
}

export async function pdfFile(model: DocModel, title: string) {
  const { bytes } = await renderPdf(model, browserFonts, currentCrmName(), title);
  return new Blob([bytes as BlobPart], { type: "application/pdf" });
}

export async function structuredFiles(input: RenderInput) {
  const model = buildProposalModel(input);
  const [docx, pdf] = await Promise.all([wordFile(model), pdfFile(model, input.title)]);
  return { model, docx, pdf };
}
