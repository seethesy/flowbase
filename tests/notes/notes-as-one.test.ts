import { expect, it } from "vitest";
import { emptyNote, noteFromText, notesAsOne } from "../../shared/notes";
import { richTextPlain } from "../../shared/rich-text-plain";

// A record's notes as the one text its read-only screens show.

it("shows a lone note as exactly its own text, and nothing when no note has any", () => {
  const only = noteFromText("Van leaves at 3");
  expect(notesAsOne([{ title: "Event notes", content: only }])).toEqual(only);
  expect(notesAsOne([{ title: "Event notes", content: only }, { title: "Untitled note", content: emptyNote() }])).toEqual(only);
  expect(notesAsOne([{ title: "Untitled note", content: emptyNote() }])).toBeNull();
  expect(notesAsOne([])).toBeNull();
});

it("puts several notes one after the other, each under its title in bold", () => {
  const doc = notesAsOne([
    { title: "Event notes", content: noteFromText("Van leaves at 3") },
    { title: "Load-in", content: noteFromText("Use the side door") },
  ]);
  expect(richTextPlain(doc)).toBe("Event notes\nVan leaves at 3\nLoad-in\nUse the side door");
  const bold = doc!.content!.filter((line) => line.content?.[0]?.marks?.[0]?.type === "bold").map((line) => line.content![0].text);
  expect(bold).toEqual(["Event notes", "Load-in"]);
});
