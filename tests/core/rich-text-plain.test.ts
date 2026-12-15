// @vitest-environment node
import { expect, it } from "vitest";
import { isRichTextEmpty, paragraphsDoc, richTextExcerpt, richTextPlain, sameRichText } from "../../shared/rich-text-plain";
import { eventFields } from "../../shared/fields/events";

// The event's notes are rich text. Imports write them as paragraphs,
// tables show a plain-text excerpt, and History compares them by content.
it("writes imported text as one paragraph per line, and nothing for blank text", () => {
  expect(paragraphsDoc("")).toBeNull();
  expect(paragraphsDoc("  \n ")).toBeNull();
  expect(paragraphsDoc("Gate code 4411\n\nLoad in at 3")).toEqual({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Gate code 4411" }] },
      { type: "paragraph" },
      { type: "paragraph", content: [{ type: "text", text: "Load in at 3" }] },
    ],
  });
});

it("reads plain text and a short excerpt, and knows an empty doc", () => {
  const doc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Transportation", marks: [{ type: "bold" }] }] },
      { type: "paragraph", content: [{ type: "text", text: "Two vans" }] },
    ],
  };
  expect(richTextPlain(doc)).toBe("Transportation\nTwo vans");
  expect(richTextExcerpt(doc)).toBe("Transportation Two vans");
  expect(richTextExcerpt(paragraphsDoc("x".repeat(200)), 20)).toHaveLength(20);
  expect(isRichTextEmpty(null)).toBe(true);
  expect(isRichTextEmpty({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true);
  expect(isRichTextEmpty(doc)).toBe(false);
});

it("compares docs by content, whatever the key order", () => {
  expect(sameRichText({ type: "doc", content: [{ type: "paragraph" }] }, { content: [{ type: "paragraph" }], type: "doc" })).toBe(true);
  expect(sameRichText(paragraphsDoc("a"), paragraphsDoc("b"))).toBe(false);
  expect(sameRichText(null, null)).toBe(true);
});

it("the events fields drop Transportation, Internal and Guest restrictions for one Notes field", () => {
  const keys = eventFields.fields.map((field) => field.key);
  expect(keys).toContain("eventNotes");
  for (const gone of ["transportationNotes", "internalNotes", "guestRestrictions"]) expect(keys).not.toContain(gone);
});
