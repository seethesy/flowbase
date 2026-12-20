import type { DocImage, DocImageType } from "../../../../shared/doc-model";
import { fetchFile } from "./download";

// A picture for a Word file. Word takes PNG, JPEG, GIF and BMP; anything
// else (WebP, for example) is redrawn as PNG. Wide pictures are kept to the text
// width by the writer.
const types: Record<string, DocImageType> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/bmp": "bmp" };

async function size(blob: Blob) {
  const bitmap = await createImageBitmap(blob);
  const found = { width: bitmap.width, height: bitmap.height, bitmap };
  return found;
}

export async function imageFromBlob(blob: Blob, alt?: string): Promise<DocImage | null> {
  try {
    const { width, height, bitmap } = await size(blob);
    let type = types[blob.type];
    let data = new Uint8Array(await blob.arrayBuffer());
    if (!type) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) return null;
      type = "png";
      data = new Uint8Array(await png.arrayBuffer());
    }
    bitmap.close();
    return { kind: "image", data, type, width, height, ...(alt && { alt }) };
  } catch {
    return null;
  }
}

// A picture that can't be fetched or read is left out rather than failing the file.
export async function imageFromUrl(url: string, alt?: string) {
  try {
    return await imageFromBlob(await fetchFile(url), alt);
  } catch {
    return null;
  }
}
