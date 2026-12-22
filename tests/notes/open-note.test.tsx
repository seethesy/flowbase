import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, Link, RouterProvider } from "react-router-dom";
import { noteFromText, type NoteDoc } from "../../shared/notes";

// An open note's saving, in the browser: by itself a moment after typing stops,
// at once on Ctrl+S / Cmd+S, with the text kept when a save fails, nothing
// overwritten when someone else saved first, and saved before the page is left.

vi.mock("../../src/components/rich-text/RichTextEditor", () => ({
  RichTextEditor: ({ label, value, onChange }: { label: string; value: { content: { content?: { text: string }[] }[] }; onChange: (value: unknown) => void }) => (
    <textarea aria-label={label} defaultValue={value.content.map((line) => line.content?.[0]?.text ?? "").join("\n")}
      onChange={(event) => onChange(noteFromText(event.target.value))} />
  ),
}));
const api = { save: vi.fn(), get: vi.fn(), rename: vi.fn() };
vi.mock("../../src/services/notes", () => ({ notesApi: api }));

const { NoteText, NoteTitle } = await import("../../src/features/notes/note-doc");
const { AUTOSAVE_MS, useOpenNote } = await import("../../src/features/notes/use-open-note");
const { ConfirmHost } = await import("../../src/components/shared/dialog");
const { ApiRequestError } = await import("../../src/services/core");

const at = (minute: number) => `2026-12-01T15:${String(minute).padStart(2, "0")}:00.000Z`;
const doc: NoteDoc = {
  id: "d3550000-0000-4000-8000-000000000001", title: "Weekly", space: "company", place: { kind: "page", key: null }, pinned: false, editRoles: null, source: null,
  createdBy: "Synthetic Admin", updatedAt: at(0), updatedBy: "Synthetic Admin", canEdit: true, content: noteFromText("Hello"),
};
// The stored note, which a test may change as someone else's save would.
let store: (doc: NoteDoc) => void;
function Note({ start }: { start: NoteDoc }) {
  const [stored, setStored] = useState(start);
  store = setStored;
  const note = useOpenNote(stored, setStored);
  return <>{stored.canEdit && <NoteTitle note={note} />}<NoteText note={note} /><Link to="/elsewhere">Elsewhere</Link></>;
}
const show = (start: NoteDoc = doc) => {
  const router = createMemoryRouter([{ path: "/", element: <Note start={start} /> }, { path: "/elsewhere", element: <p>Another page</p> }]);
  return render(<><RouterProvider router={router} /><ConfirmHost /></>);
};
const editor = () => screen.getByLabelText<HTMLTextAreaElement>("Weekly");
const type = (value: string) => fireEvent.change(editor(), { target: { value } });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const stale = () => new ApiRequestError(409, "STALE", "Someone else saved this note.");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-01T16:00:00.000Z") });
  // Each save is a minute later than the version it was made from.
  api.save.mockImplementation(async (_id: string, { content, updatedAt }: { content: NoteDoc["content"]; updatedAt: string }) =>
    ({ ...doc, content, updatedAt: new Date(Date.parse(updatedAt) + 60_000).toISOString() }));
});
afterEach(() => {
  vi.useRealTimers();
  for (const each of Object.values(api)) each.mockReset();
});

describe("an open note", () => {
  it("saves a moment after typing stops, and says so", async () => {
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Saved at 10:00 AM");
    type("Chan");
    expect(screen.getByRole("status")).toHaveTextContent("Saving…");
    await pass(AUTOSAVE_MS - 100);
    type("Changed");
    await pass(AUTOSAVE_MS - 100);
    expect(api.save).not.toHaveBeenCalled();
    await pass(100);
    expect(api.save.mock.calls).toEqual([[doc.id, { content: noteFromText("Changed"), updatedAt: at(0) }]]);
    expect(screen.getByRole("status")).toHaveTextContent("Saved at 10:01 AM");
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    // The next save is made from the version the last one left.
    type("Changed again");
    await pass(AUTOSAVE_MS);
    expect(api.save.mock.lastCall![1]).toMatchObject({ updatedAt: at(1) });
  });

  it("saves at once on Ctrl+S or Cmd+S, without the browser's dialog", async () => {
    show();
    type("Changed");
    const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { editor().dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it("keeps the text when a save fails, and Retry saves it", async () => {
    api.save.mockRejectedValueOnce(new Error("offline"));
    show();
    type("Changed");
    await pass(AUTOSAVE_MS);
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save.");
    expect(editor()).toHaveValue("Changed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await pass(0);
    expect(screen.getByRole("status")).toHaveTextContent("Saved at 10:01 AM");
    expect(api.save.mock.lastCall![1]).toMatchObject({ content: noteFromText("Changed") });
  });

  it("overwrites someone else's save only when the person chooses to", async () => {
    api.save.mockRejectedValueOnce(stale());
    show();
    type("Mine");
    await pass(AUTOSAVE_MS);
    expect(screen.getByRole("alert")).toHaveTextContent("Someone else saved this note");
    // Typing on saves nothing until then.
    type("Mine too");
    await pass(AUTOSAVE_MS * 2);
    expect(api.save).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Overwrite with mine" }));
    await pass(0);
    expect(api.save).toHaveBeenLastCalledWith(doc.id, expect.objectContaining({ content: noteFromText("Mine too"), force: true }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the other person's text again on Reload theirs", async () => {
    api.save.mockRejectedValueOnce(stale());
    api.get.mockResolvedValue({ ...doc, content: noteFromText("Theirs"), updatedAt: at(5) });
    show();
    type("Mine");
    await pass(AUTOSAVE_MS);
    fireEvent.click(screen.getByRole("button", { name: "Reload theirs" }));
    await pass(0);
    expect(editor()).toHaveValue("Theirs");
    type("Theirs and mine");
    await pass(AUTOSAVE_MS);
    expect(api.save.mock.lastCall![1]).toMatchObject({ updatedAt: at(5) });
  });

  it("shows someone else's save as it arrives, but never under the person's own typing", async () => {
    show();
    act(() => store({ ...doc, content: noteFromText("Theirs"), updatedAt: at(3) }));
    expect(editor()).toHaveValue("Theirs");
    fireEvent.focus(editor());
    type("Mine");
    act(() => store({ ...doc, content: noteFromText("Theirs again"), updatedAt: at(4) }));
    expect(editor()).toHaveValue("Mine");
    // The save goes out from the version it was typed on, for the API to refuse.
    await pass(AUTOSAVE_MS);
    expect(api.save.mock.lastCall![1]).toMatchObject({ updatedAt: at(3) });
  });

  it("renames in place, and the text typed meanwhile saves from the renamed note", async () => {
    api.rename.mockResolvedValue({ ...doc, title: "Weekly plan", updatedAt: at(7) });
    api.save.mockResolvedValue({ ...doc, title: "Weekly plan", content: noteFromText("Changed"), updatedAt: at(8) });
    show();
    const title = screen.getByRole("textbox", { name: "Note title" });
    type("Changed");
    fireEvent.change(title, { target: { value: "Weekly plan" } });
    fireEvent.blur(title);
    await pass(AUTOSAVE_MS);
    expect(api.rename).toHaveBeenCalledWith(doc.id, "Weekly plan");
    expect(api.save.mock.lastCall![1]).toMatchObject({ content: noteFromText("Changed"), updatedAt: at(7) });
    expect(title).toHaveValue("Weekly plan");
    // An emptied title goes back to the saved one.
    fireEvent.change(title, { target: { value: " " } });
    fireEvent.blur(title);
    await pass(0);
    expect(title).toHaveValue("Weekly plan");
    expect(api.rename).toHaveBeenCalledTimes(1);
  });

  it("saves before the page is left, and asks when it can't", async () => {
    show();
    type("Changed");
    api.save.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
    await pass(0);
    const ask = screen.getByRole("alertdialog", { name: "This note has unsaved changes. Leave anyway?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Stay" }));
    await pass(0);
    expect(editor()).toHaveValue("Changed");
    fireEvent.click(screen.getByRole("link", { name: "Elsewhere" }));
    await pass(0);
    expect(screen.getByText("Another page")).toBeInTheDocument();
    expect(api.save).toHaveBeenCalledTimes(2);
  });

  it("is read-only without edit permission", () => {
    show({ ...doc, canEdit: false });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "History" })).toBeInTheDocument();
  });
});
