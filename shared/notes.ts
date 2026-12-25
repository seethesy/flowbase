import { z } from "zod";
import type { JSONContent } from "@tiptap/core";
import { isAdminRole, roleKeyOf, roleKeySchema, type Actor } from "./access";
import { isRichTextEmpty } from "./rich-text-plain";
import { id, text, timestamp } from "./schema-primitives";
import { layoutItemGone, type LayoutDoc } from "./layout";
import { areaNoteKeySchema } from "./area-notes";

// Notes docs: one notes system. A note belongs to one place: a page, a record
// (an event, a lead, a proposal, a task, an influencer, a client, a vendor or
// an inventory item), a person's profile or a Marketing tab. It is in one of
// two spaces, chosen when it is made and never changed after.
//
// - Company: everyone who can see the place reads it. On a page (a Note placed
//   in live edit, or one made on a Notes tab) its edit roles say who may change
//   it, Admin always; on a record, whoever may edit the record; on a
//   Marketing tab, everyone who sees Marketing. On a person's profile only
//   some who see the profile read them (Contact details).
// - Personal: only its author ever knows it exists. To everyone else, Admin
//   included, it answers as a note that isn't there.
//
// The Notes tab on Staffing, Marketing and Documents lists the pages' Company
// notes, and the person's own notes made on that tab. At most one page note is
// pinned: it is the one the Notes cards show.

export const noteSpaces = ["company", "personal"] as const;
export type NoteSpace = (typeof noteSpaces)[number];

// The headings with a Notes tab. A personal note made on one stays on it; the
// Company notes are the same on all three.
export const noteHeadings = ["staffing", "marketing", "documents"] as const;
export type NoteHeading = (typeof noteHeadings)[number];

// Where a list of notes is shown, and where a new note goes.
export const notePlaceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), key: z.enum(noteHeadings) }).strict(),
  z.object({ kind: z.literal("event"), key: id }).strict(),
  z.object({ kind: z.literal("lead"), key: id }).strict(),
  z.object({ kind: z.literal("proposal"), key: id }).strict(),
  z.object({ kind: z.literal("staff"), key: id }).strict(),
  z.object({ kind: z.literal("task"), key: id }).strict(),
  z.object({ kind: z.literal("influencer"), key: id }).strict(),
  z.object({ kind: z.literal("client"), key: id }).strict(),
  z.object({ kind: z.literal("vendor"), key: id }).strict(),
  z.object({ kind: z.literal("item"), key: id }).strict(),
  // A Marketing tab: its notes show on Marketing › Notes under Tab notes.
  z.object({ kind: z.literal("tab"), key: areaNoteKeySchema }).strict(),
]);
export type NotePlace = z.infer<typeof notePlaceSchema>;
export const notePlaceKinds = ["page", "event", "lead", "proposal", "staff", "task", "influencer", "client", "vendor", "item", "tab"] as const satisfies readonly NotePlace["kind"][];
// A place that is not a page: a record, a person's profile, or a Marketing tab.
export type NoteRecordKind = Exclude<NotePlace["kind"], "page">;

// A new note's title until the person types one.
export const newNoteTitle = "Untitled note";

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
  isAdminRole(actor.role) || editRoles === null || editRoles.includes(roleKeyOf(actor));

// Who may edit a new notes doc: Admin, Technical and Sales
// Manager. Only an Admin changes a doc's edit roles, in live edit.
export const defaultNoteEditRoles = ["admin", "technical", "sales_manager"];
export const mayChangeNoteAccess = (actor: Actor) => isAdminRole(actor.role);

export const noteTitleSchema = text(200).min(1, "Enter a title.");

export const noteDocSummarySchema = z.object({
  id,
  title: z.string(),
  space: z.enum(noteSpaces),
  // The place it belongs to. Key: the record's id, the Marketing tab's key, or
  // a personal note's heading; null for the pages' Company notes, which every
  // Notes tab lists.
  place: z.object({ kind: z.enum(notePlaceKinds), key: z.string().nullable() }),
  pinned: z.boolean(),
  // Who may edit a Company note on a page; null on any other note.
  editRoles: noteEditRolesSchema,
  // Where the doc is placed, for a Note from live edit: "<page key>:<item id>".
  source: z.string().nullable(),
  // Who wrote it, and who changed it last and when.
  createdBy: z.string().nullable(),
  updatedAt: timestamp,
  updatedBy: z.string().nullable(),
  canEdit: z.boolean(),
});
export type NoteDocSummary = z.infer<typeof noteDocSummarySchema>;
export const noteDocSchema = noteDocSummarySchema.extend({ content: noteContentSchema });
export type NoteDoc = z.infer<typeof noteDocSchema>;

// A place's notes: each space's own list and count, and whether the list left
// notes out. The personal ones are the reader's own.
const noteSpaceListSchema = z.object({ count: z.number().int().min(0), more: z.boolean(), notes: z.array(noteDocSummarySchema) });
export const placeNotesSchema = z.object({
  // Whether the reader may add a Company note here. Everyone who sees the place
  // may add a personal one.
  canAdd: z.boolean(),
  // False for someone who sees the place but may not read its Company notes:
  // company is then empty, whatever is stored.
  readsCompany: z.boolean(),
  company: noteSpaceListSchema,
  personal: noteSpaceListSchema,
});
export type PlaceNotes = z.infer<typeof placeNotesSchema>;

// GET /api/notes/tabs: the Marketing tabs that hold notes for the reader, with
// how many Company notes and how many of their own.
export const tabNoteCountSchema = z.object({ key: areaNoteKeySchema, company: z.number().int().min(0), personal: z.number().int().min(0) });
export type TabNoteCount = z.infer<typeof tabNoteCountSchema>;
export const tabNoteCountsSchema = z.array(tabNoteCountSchema);

export const noteCreateSchema = z
  .object({ title: noteTitleSchema, space: z.enum(noteSpaces), place: notePlaceSchema })
  .strict();
export type NoteCreate = z.infer<typeof noteCreateSchema>;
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

// A record's notes as one text, for the screens that show them read-only (the
// kitchen event menu, the lists' excerpts, print and the offline copy). One
// note reads as its own text; several follow each other under their titles.
// Notes with no text are left out; null when none has any.
export function notesAsOne(notes: readonly { title: string; content: JSONContent }[]): JSONContent | null {
  const written = notes.filter((note) => !isRichTextEmpty(note.content));
  if (written.length <= 1) return written[0]?.content ?? null;
  return {
    type: "doc",
    content: written.flatMap((note) => [
      { type: "paragraph", content: [{ type: "text", text: note.title, marks: [{ type: "bold" }] }] },
      ...(note.content.content ?? []),
    ]),
  };
}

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
