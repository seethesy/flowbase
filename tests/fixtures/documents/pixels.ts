import { zlibSync } from "fflate";
import type { DocImage } from "../../../shared/doc-model";
import { grayPixels } from "../../../shared/doc-gray";

// A picture made of pixels, for tests with no canvas: `at` gives the red, green, blue
// and alpha of each one.

type Pixel = [red: number, green: number, blue: number, alpha?: number];
// By the file's bytes, which a document's copies of a picture share.
const known = new WeakMap<Uint8Array, Uint8Array>();

const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
const crc = (bytes: Uint8Array) => (bytes.reduce((sum, byte) => crcTable[(sum ^ byte) & 0xff] ^ (sum >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
function chunk(name: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(name), 4);
  bytes.set(data, 8);
  view.setUint32(data.length + 8, crc(bytes.subarray(4, data.length + 8)));
  return bytes;
}

function png(pixels: Uint8Array, width: number, height: number): DocImage {
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8);
  // Each row starts with its filter: none.
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let row = 0; row < height; row += 1) rows.set(pixels.subarray(row * width * 4, (row + 1) * width * 4), row * (width * 4 + 1) + 1);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", zlibSync(rows)), chunk("IEND", new Uint8Array())];
  const data = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  const image: DocImage = { kind: "image", data, type: "png", width, height };
  known.set(data, pixels);
  return image;
}

export function picture(width: number, height: number, at: (x: number, y: number) => Pixel) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const [red, green, blue, alpha = 255] = at(x, y);
      pixels.set([red, green, blue, alpha], (y * width + x) * 4);
    }
  return png(pixels, width, height);
}

export const pixelsOf = (image: DocImage) => known.get(image.data) ?? null;

// What the browser does on a canvas.
export async function grayPicture(image: DocImage, onBanner: boolean): Promise<DocImage | null> {
  const pixels = known.get(image.data)?.slice();
  if (!pixels) return null;
  grayPixels(pixels, onBanner);
  return png(pixels, image.width, image.height);
}
