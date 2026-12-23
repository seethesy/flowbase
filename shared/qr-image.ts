import { encode } from "uqr";
import type { DocImage } from "./doc-model";

// A QR code as a PNG that a printed document can hold: black on white, with the
// quiet edge scanners need. Its pixels are stored as they are, so drawing one
// takes no compression library.

const be32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
function crc32(bytes: number[]) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function adler32(bytes: number[]) {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
const chunk = (type: string, data: number[]) => {
  const body = [...Array.from(type, (char) => char.charCodeAt(0)), ...data];
  return [...be32(data.length), ...body, ...be32(crc32(body))];
};

// One pixel per module; `size` is how large it prints, in CSS pixels.
export function qrImage(text: string, size: number): DocImage {
  const { data, size: modules } = encode(text, { ecc: "M", border: 4 });
  // Each row: no filter, then one bit per pixel (1 is white).
  const pixels = data.flatMap((row) => {
    const bytes = new Array<number>(Math.ceil(modules / 8)).fill(0);
    row.forEach((dark, x) => { if (!dark) bytes[x >> 3] |= 0x80 >> (x & 7); });
    return [0, ...bytes];
  });
  const length = pixels.length;
  const stored = [0x78, 0x01, 1, length & 0xff, length >> 8, ~length & 0xff, (~length >> 8) & 0xff, ...pixels, ...be32(adler32(pixels))];
  return {
    kind: "image", type: "png", width: size, height: size, alt: "QR code",
    data: Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...chunk("IHDR", [...be32(modules), ...be32(modules), 1, 0, 0, 0, 0]), ...chunk("IDAT", stored), ...chunk("IEND", []),
    ]),
  };
}
