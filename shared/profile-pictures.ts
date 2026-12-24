import { z } from "zod";
import { imageSize } from "./image-size";
import { id } from "./schema-primitives";

// People's profile pictures: what a person may choose, what is stored, and the
// two addresses that read them.

// What a person may choose, before the crop.
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
export const PICTURE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
// What is stored: a square JPEG at most this many pixels wide.
export const PICTURE_PX = 320;
export const STORED_PICTURE_TYPE = "image/jpeg";

export const pictureMessages = {
  tooLarge: "Pictures can be up to 5 MB. Choose a smaller one.",
  notAPicture: "Choose a JPEG, PNG or WebP picture.",
  notCropped: "Crop the picture to a square first.",
} as const;

// GET and PUT /api/auth/profile-pictures: whether the signed-in person sees
// pictures (their General setting), and who has one: person id to picture id.
// With the setting off the list is empty, so everyone shows as initials.
export const DEFAULT_SHOW_PICTURES = true;
export const showPicturesSchema = z.object({ show: z.boolean() });
export const profilePicturesSchema = z.object({ show: z.boolean(), pictures: z.record(id, id) });
export type ProfilePictures = z.infer<typeof profilePicturesSchema>;
// PUT and DELETE /api/staff/:id/picture.
export const pictureSavedSchema = z.object({ pictureId: id.nullable() });
export type PictureSaved = z.infer<typeof pictureSavedSchema>;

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
