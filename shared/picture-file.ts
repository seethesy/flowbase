import { imageSize } from "./image-size";

// What a profile picture may be: the file a person chooses, and the square one
// the browser makes of it, which is the only kind stored.

// What a person may choose, before the crop.
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
// What is stored: a square JPEG at most this many pixels wide, enough for the
// largest circle on a dense screen.
export const PICTURE_PX = 320;
export const STORED_PICTURE_TYPE = "image/jpeg";

export const pictureMessages = {
  tooLarge: "Pictures can be up to 5 MB. Choose a smaller one.",
  notAPicture: "Choose a JPEG, PNG or WebP picture.",
  unreadable: "This picture couldn't be read. Try another JPEG, PNG or WebP.",
  notCropped: "Crop the picture to a square first.",
} as const;

const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

// The picture type a file's own first bytes say it is, whatever its name or
// declared type; null for anything else.
export function pictureType(bytes: Uint8Array): (typeof PICTURE_TYPES)[number] | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && text(bytes, 1, 4) === "PNG" && bytes[4] === 0x0d && bytes[5] === 0x0a) return "image/png";
  if (text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 12) === "WEBP") return "image/webp";
  return null;
}

// Whether the bytes are a picture as it is stored: a square JPEG, scaled down.
export function isStoredPicture(bytes: Uint8Array): boolean {
  if (pictureType(bytes) !== STORED_PICTURE_TYPE) return false;
  const size = imageSize(bytes);
  return size !== null && size.width === size.height && size.width > 0 && size.width <= PICTURE_PX;
}
