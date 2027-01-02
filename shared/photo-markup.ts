import { z } from "zod";
import { galleryAreaSchema, type Photo } from "./photos";
import { timestamp } from "./schema-primitives";

// The drawing over a photo (pen strokes, arrows and text labels), kept as a layer
// of its own: the photo's file is never changed. One layer a photo, in the
// galleries of Inventory and of Bar Inventory.
const markupAreas = galleryAreaSchema.exclude(["kitchen"]);
export const takesMarkup = (area: Photo["area"]) => markupAreas.safeParse(area).success;

// What each tool draws, as Excalidraw keeps it. Only `id` and `type` are checked:
// the rest is the drawing library's own, which reads it back.
export const markTypes = ["freedraw", "arrow", "text"] as const;
export const markSchema = z.looseObject({ id: z.string().min(1).max(100), type: z.enum(markTypes) });
export type Mark = z.infer<typeof markSchema>;
export const MAX_MARKUP_BYTES = 400_000;

// GET /api/photos/<id>/markup. `updatedAt` is null for a photo with no markup.
export const photoMarkupSchema = z.object({
  marks: markSchema.array(),
  updatedAt: timestamp.nullable(),
});
export type PhotoMarkup = z.infer<typeof photoMarkupSchema>;

// PUT /api/photos/<id>/markup saves the whole layer; no marks clears it.
// `updatedAt` is that of the layer the drawing started from.
export const photoMarkupInputSchema = z.object({
  marks: markSchema.array()
    .refine((marks) => JSON.stringify(marks).length <= MAX_MARKUP_BYTES, "This markup is too large. Undo a few strokes and save again."),
  updatedAt: timestamp.nullable(),
}).strict();
export type PhotoMarkupInput = z.infer<typeof photoMarkupInputSchema>;
