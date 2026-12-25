import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { ConfirmHost } from "../../src/components/shared/dialog";
import { PHONE_QUERY } from "../../src/components/shared/use-phone";
import { NotesCard } from "../../src/features/notes/notes-card";
import { noteDocSummarySchema, noteFromText, type NoteDoc, type NoteSpace } from "../../shared/notes";
import { TestAuth } from "../auth-provider";

// The Notes card of an event: its two spaces with their counts, the notes by
// title, and one open note with its editor and menu. Synthetic people only.

const place = { kind: "event", key: "e9350000-0000-4000-8000-000000000001" } as const;
let next = 0;
const note = (title: string, space: NoteSpace, over: Partial<NoteDoc> = {}): NoteDoc => ({
  id: `d9350000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`, title, space, place, pinned: false, editRoles: null, source: null,
  createdBy: "Robin Reed", updatedBy: "Robin Reed", updatedAt: new Date(Date.UTC(2026, 11, 1, 15, 59 - next)).toISOString(), canEdit: true,
  content: noteFromText(`${title} text`), ...over,
});
let notes: NoteDoc[];
let canAdd: boolean;
let readsCompany: boolean;
// The space whose list left notes out.
let leftOut: NoteSpace | null;
const summaries = (space: NoteSpace) => {
  const listed = notes.filter((each) => each.space === space).map((each) => noteDocSummarySchema.parse(each));
  return { count: listed.length, more: leftOut === space, notes: listed };
};

beforeEach(() => {
  next = 0;
  canAdd = true;
  readsCompany = true;
  leftOut = null;
  notes = [note("Event notes", "company"), note("Load-in", "company"), note("Budget worry", "personal")];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const path = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (path === `/api/notes/places/event/${place.key}`)
      return Response.json({ canAdd, readsCompany, company: summaries("company"), personal: summaries("personal") });
    if (path === "/api/notes" && init?.method === "POST") {
      const made = note(String(body.title), body.space as NoteSpace, { content: noteFromText("") });
      notes = [made, ...notes];
      return Response.json(made, { status: 201 });
    }
    const [, id, action] = /^\/api\/notes\/([0-9a-f-]{36})(?:\/(\w+))?/.exec(path) ?? [];
    const found = notes.find((each) => each.id === id);
    if (!found) return Response.json([]);
    if (action === "archive") notes = notes.filter((each) => each !== found);
    if (init?.method === "PATCH") found.title = String(body.title);
    return Response.json(found);
  });
});
afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = () => {
  const router = createMemoryRouter([{ path: "/", element: <NotesCard place={place} /> }]);
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /><ConfirmHost /></TestAuth></QueryClientProvider>);
};
const space = (name: string) => screen.findByRole("radio", { name });
const titles = () => within(screen.getByRole("tablist", { name: "Notes" })).getAllByRole("tab").map((tab) => tab.textContent);

it("opens on Company with its newest note, and marks the person's own space", async () => {
  const user = userEvent.setup();
  show();
  expect(await space("Company · 2")).toBeChecked();
  expect(titles()).toEqual(["Event notes", "Load-in"]);
  expect(await screen.findByRole("textbox", { name: "Event notes" })).toHaveTextContent("Event notes text");
  expect(screen.queryByText("Personal")).toBeNull();
  await user.click(await space("My Notes · 1"));
  expect(await screen.findByRole("textbox", { name: "Budget worry" })).toHaveTextContent("Budget worry text");
  expect(screen.getByText("Personal")).toBeInTheDocument();
  expect(screen.queryByText(/copy to company|share/i)).toBeNull();
});

it("gives the editor six controls and no Save button", async () => {
  show();
  const toolbar = await screen.findByRole("toolbar", { name: "Event notes Formatting" });
  expect(within(toolbar).getAllByRole("button").map((button) => button.getAttribute("aria-label")))
    .toEqual(["Bold", "Italic", "Underline", "Bulleted List", "Numbered List", "Link"]);
  expect(screen.queryByRole("button", { name: /^save/i })).toBeNull();
});

it("makes a new note in the space that shows, with its title ready to type over", async () => {
  const user = userEvent.setup();
  show();
  await user.click(await space("My Notes · 1"));
  await user.click(screen.getByRole("button", { name: "New Note" }));
  expect(await space("My Notes · 2")).toBeChecked();
  expect(await space("Company · 2")).toBeInTheDocument();
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Note Title" });
  expect(title).toHaveFocus();
  expect([title.selectionStart, title.selectionEnd]).toEqual([0, "Untitled note".length]);
  await user.keyboard("Follow up{Enter}");
  await waitFor(() => expect(titles()).toEqual(["Follow up", "Budget worry"]));
  // The open editor takes the new title as its name.
  expect(screen.getByRole("textbox", { name: "Follow up" })).toBeInTheDocument();
  // Rename in the note's menu goes to the same box.
  await user.click(screen.getByRole("combobox", { name: "Note Menu" }));
  await user.click(screen.getByRole("option", { name: "Rename" }));
  expect(title).toHaveFocus();
  await user.keyboard("Follow up Friday{Enter}");
  await waitFor(() => expect(titles()).toEqual(["Follow up Friday", "Budget worry"]));
});

it("deletes a note only once the person confirms, and offers Undo", async () => {
  const user = userEvent.setup();
  show();
  await user.click(await screen.findByRole("combobox", { name: "Note Menu" }));
  await user.click(screen.getByRole("option", { name: "Delete" }));
  const ask = await screen.findByRole("alertdialog", { name: "Delete Event notes?" });
  expect(notes).toHaveLength(3);
  await user.click(within(ask).getByRole("button", { name: "Delete" }));
  expect(await space("Company · 1")).toBeChecked();
  expect(titles()).toEqual(["Load-in"]);
  expect(await screen.findByRole("button", { name: "Undo" })).toBeInTheDocument();
});

it("keeps Company read-only for a reader, who still writes notes of their own", async () => {
  const user = userEvent.setup();
  canAdd = false;
  notes = [note("Event notes", "company", { canEdit: false })];
  show();
  expect(await screen.findByText("Event notes text")).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("combobox", { name: "Note Menu" })).toBeNull();
  expect(screen.queryByRole("button", { name: "New Note" })).toBeNull();
  await user.click(await space("My Notes · 0"));
  const empty = (await screen.findByText("No personal notes yet")).closest<HTMLElement>(".empty-state")!;
  await user.click(within(empty).getByRole("button", { name: "New Note" }));
  expect(await screen.findByRole("textbox", { name: "Untitled note" })).toBeInTheDocument();
});

it("gives someone who may not read the Company notes only their own, with no switch and no sign of others", async () => {
  const user = userEvent.setup();
  canAdd = false;
  readsCompany = false;
  notes = [];
  show();
  expect(await screen.findByText("No personal notes yet")).toBeInTheDocument();
  expect(screen.getByText("Personal")).toBeInTheDocument();
  expect(screen.queryByRole("radio")).toBeNull();
  expect(document.body).not.toHaveTextContent("Company");
  await user.click(screen.getAllByRole("button", { name: "New Note" })[0]);
  expect(await screen.findByRole("textbox", { name: "Untitled note" })).toBeInTheDocument();
  expect(notes[0].space).toBe("personal");
});

it("says a space with no notes is empty", async () => {
  notes = [];
  show();
  expect(await screen.findByText("No company notes yet")).toBeInTheDocument();
});

it("lists the notes that don't fit under More", async () => {
  const user = userEvent.setup();
  notes = ["One", "Two", "Three", "Four", "Five", "Six", "Seven"].map((title) => note(title, "company"));
  show();
  await space("Company · 7");
  expect(titles()).toEqual(["One", "Two", "Three", "Four", "Five"]);
  await user.click(screen.getByRole("combobox", { name: "More Notes" }));
  await user.click(screen.getByRole("option", { name: "Seven" }));
  expect(await screen.findByRole("textbox", { name: "Seven" })).toBeInTheDocument();
  expect(titles()).toEqual(["One", "Two", "Three", "Four", "Seven"]);
});

const limitLine = "Only the 500 notes changed last are listed.";
it("says under a space's notes that only some are listed, and keeps saying it after a new note", async () => {
  const user = userEvent.setup();
  leftOut = "company";
  show();
  expect(await screen.findByText(limitLine)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "New Note" }));
  expect(await space("Company · 3")).toBeChecked();
  expect(screen.getByText(limitLine)).toBeInTheDocument();
  await user.click(await space("My Notes · 1"));
  expect(await screen.findByRole("textbox", { name: "Budget worry" })).toBeInTheDocument();
  expect(screen.queryByText(limitLine)).toBeNull();
});

it("lists rows on a phone and opens a note over the whole screen", async () => {
  leftOut = "company";
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
  show();
  const rows = within(await screen.findByRole("list", { name: "Notes" })).getAllByRole("button");
  expect(rows.map((row) => row.textContent)).toEqual([expect.stringMatching(/^Event notesRobin Reed · /), expect.stringMatching(/^Load-inRobin Reed · /)]);
  expect(screen.queryByRole("toolbar")).toBeNull();
  expect(screen.getByText(limitLine)).toBeInTheDocument();
  fireEvent.click(rows[1]);
  const sheet = await screen.findByRole("dialog");
  expect(await within(sheet).findByRole("textbox", { name: "Load-in" })).toBeInTheDocument();
  expect(within(sheet).getByRole("button", { name: "History" })).toBeInTheDocument();
  fireEvent.click(within(sheet).getByRole("button", { name: "Close Dialog" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows the same card in a large view, and gives it back with what was typed", async () => {
  const user = userEvent.setup();
  show();
  const editor = await screen.findByRole("textbox", { name: "Event notes" });
  const expand = screen.getByRole("button", { name: "Expand Notes" });
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Note Title" });
  await user.click(expand);
  const large = await screen.findByRole("dialog", { name: "Notes" });
  // The open note moved there as it was: the same editor, not a new one.
  expect(large).toContainElement(editor);
  const collapse = within(large).getByRole("button", { name: "Collapse Notes" });
  expect(collapse).toHaveFocus();
  expect(within(large).getByRole("radio", { name: "Company · 2" })).toBeChecked();
  await user.click(within(large).getByRole("tab", { name: "Load-in" }));
  expect(await within(large).findByRole("textbox", { name: "Load-in" })).toBeInTheDocument();
  await user.click(collapse);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(expand).toHaveFocus());
  expect(screen.getByRole("textbox", { name: "Load-in" }).closest("section")).toContainElement(expand);
  expect(title.isConnected).toBe(false);
});

it("closes the large view with Escape, but not while a title is being typed", async () => {
  const user = userEvent.setup();
  show();
  await screen.findByRole("textbox", { name: "Event notes" });
  await user.click(screen.getByRole("button", { name: "Expand Notes" }));
  const large = await screen.findByRole("dialog", { name: "Notes" });
  const title = within(large).getByRole("textbox", { name: "Note Title" });
  await user.type(title, " again");
  await user.keyboard("{Escape}");
  expect(title).toHaveValue("Event notes");
  expect(large).toBeInTheDocument();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(screen.getByRole("button", { name: "Expand Notes" })).toHaveFocus());
});

it("keeps Tab in the large view, and shows Undo over it", async () => {
  const user = userEvent.setup();
  show();
  await screen.findByRole("textbox", { name: "Event notes" });
  await user.click(screen.getByRole("button", { name: "Expand Notes" }));
  const large = await screen.findByRole("dialog", { name: "Notes" });
  within(large).getByRole("button", { name: "History" }).focus();
  await user.tab();
  expect(within(large).getByRole("button", { name: "New Note" })).toHaveFocus();
  await user.click(within(large).getByRole("combobox", { name: "Note Menu" }));
  await user.click(screen.getByRole("option", { name: "Delete" }));
  await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
  expect(await within(large).findByRole("button", { name: "Undo" })).toBeInTheDocument();
});
