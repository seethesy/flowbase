import { z } from "zod";
import type { JSONContent } from "@tiptap/core";
import { roleKeyOf, roleKeySchema, type Actor } from "./access";
import { id, text, timestamp } from "./schema-primitives";
import { layoutItemGone, type LayoutDoc } from "./layout";

// Notes docs: one notes system. Every Note placed in live edit
// (a page block or a card box) is a notes doc people read and edit from the
// page in normal mode, and the Notes tab on Staffing, Marketing and Documents
// lists them all. Everyone who can see the page reads a doc; its edit roles
// say who may change it (Admin always may). At most one doc is pinned: it is
// the one the Notes cards show.

export const noteContentSchema = z.custom<JSONContent>((value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value) ||
    (value as { type?: unknown }).type !== "doc" ||
    !Array.isArray((value as { content?: unknown }).content)) return false;
  const serialized = JSON.stringify(value);
  return serialized !== undefined && serialized.length <= 200_000;
}, "Enter a valid note under 200 KB.");

// Who may edit: role keys, or null for every role.
export const noteEditRolesSchema = z.array(roleKeySchema).max(60).nullable();
export type NoteEditRoles = z.infer<typeof noteEditRolesSchema>;

// Who may change a doc: Admin always, else a role in its edit roles (null:
// every role). The Worker checks it on every write.
export const mayEditNote = (actor: Actor, editRoles: string[] | null) =>
  actor.role === "admin" || editRoles === null || editRoles.includes(roleKeyOf(actor));

// Who may edit a new notes doc: Admin, Technical and Sales
// Manager. Only an Admin changes a doc's edit roles, in live edit.
export const defaultNoteEditRoles = ["admin", "technical", "sales_manager"];
export const mayChangeNoteAccess = (actor: Actor) => actor.role === "admin";

export const noteTitleSchema = text(200).min(1, "Enter a title.");

export const noteDocSummarySchema = z.object({
  id,
  title: z.string(),
  pinned: z.boolean(),
  editRoles: noteEditRolesSchema,
  // Where the doc is placed, for a Note from live edit: "<page key>:<item id>".
  source: z.string().nullable(),
  updatedAt: timestamp,
  updatedBy: z.string().nullable(),
  canEdit: z.boolean(),
});
export type NoteDocSummary = z.infer<typeof noteDocSummarySchema>;
export const noteDocSchema = noteDocSummarySchema.extend({ content: noteContentSchema });
export type NoteDoc = z.infer<typeof noteDocSchema>;

export const noteCreateSchema = z.object({ title: noteTitleSchema }).strict();
// A body save, version-checked (the stale-save warning). `force` saves
// over a newer version after the person chose Overwrite.
export const noteSaveSchema = z
  .object({ content: noteContentSchema, updatedAt: timestamp, force: z.boolean().optional() })
  .strict();
export type NoteSave = z.infer<typeof noteSaveSchema>;
export const noteRenameSchema = z.object({ title: noteTitleSchema }).strict();
// A Note on a page: its page and item id (POST /api/notes/source).
export const noteSourceSchema = z
  .object({ pageKey: z.string().max(80), itemId: z.string().max(60) })
  .strict();
export type NoteSource = z.infer<typeof noteSourceSchema>;
export const noteSourceKey = (pageKey: string, itemId: string) => `${pageKey}:${itemId}`;

export const emptyNote = (): JSONContent => ({ type: "doc", content: [{ type: "paragraph" }] });
// A static note's text as a doc: one paragraph per line.
export const noteFromText = (value: string): JSONContent => ({
  type: "doc",
  content: value.split("\n").map((line) => (line ? { type: "paragraph", content: [{ type: "text", text: line }] } : { type: "paragraph" })),
});

// The Notes a layout holds: page blocks of the note variant and note boxes in
// custom cards and field cards. A box id is unique in its card; the first
// match wins when two cards reuse one (new note boxes get page-unique ids).
export type LayoutNote = { itemId: string; text: string; title?: string; editRoles?: string[] | null; gone: boolean };
export function layoutNotes(doc: LayoutDoc): LayoutNote[] {
  const found = new Map<string, LayoutNote>();
  const add = (note: LayoutNote) => {
    if (!found.has(note.itemId)) found.set(note.itemId, note);
  };
  for (const block of doc.blocks) {
    if (block.kind === "text" && block.variant === "note")
      add({ itemId: block.id, text: block.text, title: block.noteTitle, editRoles: block.editRoles, gone: layoutItemGone(block) });
    if (block.kind === "card" && block.card.display.type === "boxes")
      for (const box of block.card.display.boxes)
        if (box.kind === "note")
          add({ itemId: box.id, text: box.text ?? "", title: box.noteTitle, editRoles: box.editRoles, gone: layoutItemGone(block) || layoutItemGone(box) });
  }
  for (const config of Object.values(doc.fieldBoxes))
    for (const box of config.boxes)
      if (box.kind === "note")
        add({ itemId: box.id, text: box.text ?? "", title: box.noteTitle, editRoles: box.editRoles, gone: layoutItemGone(box) });
  return [...found.values()];
}
