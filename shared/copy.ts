import { z } from "zod";
import { CRM_NAME_PLACEHOLDER } from "./crm-name";

// Admin live text editing. The app's built-in wording lives in code as
// each <T>'s default; an admin's override is a row in ui_copy, keyed by the same
// id. See docs/live-text-editing.md for the key convention.

export const COPY_MAX_LENGTH = 500;

// Dotted, lowercase segments: area.screen.element, e.g. leads.inbox.title.
// Segments may hold digits and hyphens (event-staff.shift-form.add-shift).
export const copyKeySchema = z
  .string()
  .max(200)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)+$/,
    "Use a dotted key such as leads.inbox.title.",
  );

// Leading and trailing line breaks go: pressing Enter in the editor
// must not save "Save Changes\n\n". Spaces are kept as typed, since a default
// can start or end with one (" · automatic").
export function trimLineBreaks(text: string): string {
  return text.replace(/^(?:[ \t]*[\r\n])+/, "").replace(/(?:[\r\n][ \t]*)+$/, "");
}
export const copyTextSchema = z
  .string()
  .max(COPY_MAX_LENGTH)
  .transform(trimLineBreaks)
  .refine((text) => text.trim().length > 0, "The text can't be empty.");

// GET /api/copy: every override, { key: text }.
export const copyOverridesSchema = z.record(copyKeySchema, z.string());
export type CopyOverrides = z.infer<typeof copyOverridesSchema>;

// PUT /api/copy: one batch. Each entry carries its default's placeholder names so
// the Worker can refuse an edit that uses a value the text can't show
// (dropping one is allowed).
export const copyEditSchema = z.object({
  key: copyKeySchema,
  text: copyTextSchema,
  placeholders: z.array(z.string().max(60)).max(20).default([]),
});
export const copyBatchSchema = z.array(copyEditSchema).min(1).max(200);
export type CopyEdit = z.infer<typeof copyEditSchema>;

const placeholderPattern = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// The distinct {name} placeholders in a text, sorted.
export function placeholderNames(text: string): string[] {
  return [...new Set([...text.matchAll(placeholderPattern)].map((match) => match[1]))].sort();
}

// Whether a saved text still fits its default's placeholders. A later
// release can rename or drop a {placeholder}; an override written for the old
// default would then show "{oldname}". The Admin may leave a
// value out, so a text fits when every placeholder it uses is one the default
// has (a subset); it is stale only when it uses one the default no longer has.
// Every text can name the CRM, whether or not its default does.
export function placeholdersMatch(defaultText: string, text: string): boolean {
  const allowed = new Set([...placeholderNames(defaultText), CRM_NAME_PLACEHOLDER]);
  return placeholderNames(text).every((name) => allowed.has(name));
}

// Names the edit left out (allowed) and names it uses that the
// default doesn't have (refused, except the CRM's name).
export function comparePlaceholders(expected: readonly string[], text: string) {
  const found = placeholderNames(text);
  const want = new Set(expected);
  return {
    missing: [...want].filter((name) => !found.includes(name)).sort(),
    unknown: found.filter((name) => !want.has(name) && name !== CRM_NAME_PLACEHOLDER),
  };
}

// The inline message for a text that uses a value its default can't show, or
// null. Leaving a value out is fine.
export function placeholderError(expected: readonly string[], text: string): string | null {
  const { unknown } = comparePlaceholders(expected, text);
  if (!unknown.length) return null;
  const names = unknown.map((name) => `{${name}}`).join(", ");
  return unknown.length === 1 ? `${names} isn't a value this text can show` : `${names} aren't values this text can show`;
}

// A placeholder's readable name for its chip: clientName -> "client
// name", first_name -> "first name".
export function placeholderLabel(name: string): string {
  if (name === CRM_NAME_PLACEHOLDER) return "CRM name";
  return name
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .trim();
}

// Splits a text into literal parts and placeholder names, in order.
export function splitPlaceholders(text: string): ({ text: string } | { name: string })[] {
  const parts: ({ text: string } | { name: string })[] = [];
  let last = 0;
  for (const match of text.matchAll(placeholderPattern)) {
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ name: match[1] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

// A key segment from display text: "Staff & roles" -> "staff-roles".
export function copySlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/g, "") || "text"
  );
}
