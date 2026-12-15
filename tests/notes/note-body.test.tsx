import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { noteFromText, type NoteDoc } from "../../shared/notes";

// In the browser: a changed note saves after a minute, at
// once on Ctrl+S / Cmd+S, and a stale save offers Reload or Overwrite.

vi.mock("../../src/components/rich-text/RichTextEditor", () => ({
  RichTextEditor: ({ label, onChange }: { label: string; onChange: (value: unknown) => void }) => (
    <textarea aria-label={label} onChange={(event) => onChange(noteFromText(event.target.value))} />
  ),
}));
const save = vi.fn();
vi.mock("../../src/services/notes", () => ({ notesApi: { save: (...args: unknown[]) => save(...args), get: vi.fn() } }));

const { NoteBody, AUTOSAVE_MS } = await import("../../src/features/notes/note-doc");
const { ApiRequestError } = await import("../../src/services/core");

const doc: NoteDoc = {
  id: "d3550000-0000-4000-8000-000000000001", title: "Weekly", pinned: false, editRoles: null, source: null,
  updatedAt: "2026-12-01T15:00:00.000Z", updatedBy: "Synthetic Admin", canEdit: true, content: noteFromText("Hello"),
};
const show = (note: NoteDoc = doc) => {
  const router = createMemoryRouter([{ path: "/", element: <NoteBody doc={note} onSaved={() => undefined} /> }]);
  return render(<RouterProvider router={router} />);
};

afterEach(() => {
  vi.useRealTimers();
  save.mockReset();
});

describe("NoteBody", () => {
  it("autosaves a change after a minute", async () => {
    vi.useFakeTimers();
    save.mockResolvedValue({ ...doc, updatedAt: "2026-12-01T15:01:00.000Z" });
    show();
    fireEvent.change(screen.getByLabelText("Weekly"), { target: { value: "Changed" } });
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_MS - 1);
    });
    expect(save).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][1]).toMatchObject({ updatedAt: doc.updatedAt });
  });

  it("saves at once on Ctrl+S or Cmd+S, without the browser's dialog", async () => {
    save.mockResolvedValue({ ...doc, updatedAt: "2026-12-01T15:01:00.000Z" });
    show();
    const editor = screen.getByLabelText("Weekly");
    fireEvent.change(editor, { target: { value: "Changed" } });
    const event = new KeyboardEvent("keydown", { key: "s", metaKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      editor.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Saved at/)).toBeInTheDocument();
  });

  it("warns on a stale save and lets the person overwrite", async () => {
    save.mockRejectedValueOnce(new ApiRequestError(409, "STALE", "Someone else saved this note."));
    save.mockResolvedValueOnce({ ...doc, updatedAt: "2026-12-01T15:02:00.000Z" });
    show();
    const editor = screen.getByLabelText("Weekly");
    fireEvent.change(editor, { target: { value: "Mine" } });
    await act(async () => {
      fireEvent.keyDown(editor, { key: "s", ctrlKey: true });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else saved this note");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Overwrite with mine" }));
    });
    expect(save).toHaveBeenLastCalledWith(doc.id, expect.objectContaining({ force: true }));
  });

  it("is read-only without edit permission", () => {
    show({ ...doc, canEdit: false });
    expect(screen.queryByLabelText("Weekly")).toBeNull();
    expect(screen.getByText("Hello")).toBeInTheDocument();
  });
});

describe("NoteBody autosave timer", () => {
  it("is not reset by re-renders", async () => {
    vi.useFakeTimers();
    save.mockResolvedValue({ ...doc, updatedAt: "2026-12-01T15:01:00.000Z" });
    const router = createMemoryRouter([{ path: "/", element: <NoteBody doc={doc} onSaved={() => undefined} /> }]);
    const view = render(<RouterProvider router={router} />);
    fireEvent.change(screen.getByLabelText("Weekly"), { target: { value: "Changed" } });
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_MS / 2);
    });
    // A new onSaved on every render, as a page's data hooks give.
    view.rerender(<RouterProvider router={router} />);
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_MS / 2);
    });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
