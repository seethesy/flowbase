import { z } from "zod";
import { id } from "./schema-primitives";

// People's profile pictures: what the two addresses that name them answer. What
// a picture file may be is in shared/picture-file.ts.

// GET and PUT /api/auth/profile-pictures: whether the signed-in person sees
// pictures (their General setting) or everyone's initials, and who has a
// picture: person id to picture id.
export const DEFAULT_SHOW_PICTURES = true;
export const showPicturesSchema = z.object({ show: z.boolean() });
export const profilePicturesSchema = z.object({ show: z.boolean(), pictures: z.record(id, id) });
export type ProfilePictures = z.infer<typeof profilePicturesSchema>;
// PUT and DELETE /api/staff/:id/picture.
export const pictureSavedSchema = z.object({ pictureId: id.nullable() });
export type PictureSaved = z.infer<typeof pictureSavedSchema>;
