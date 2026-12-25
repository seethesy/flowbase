import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import type { NoteDoc } from "../../shared/notes";
import { OrganizerFold } from "../../src/app/live-edit/notes-fold";
import { DataTable } from "../../src/components/shared";
import { BlockFoldConfigContext } from "../../src/components/shared/card-fold";
import { LazyPageNote } from "../../src/features/notes/lazy-page-note";
import { TestAuth } from "../auth-provider";

// A folded card says how many rows it has, or its note's first line, as soon as
// that is there, without being opened. Invented names only.
const { forSource } = vi.hoisted(() => ({ forSource: vi.fn() }));
vi.mock("../../src/services/notes", () => ({ notesApi: { forSource } }));

const at = "2026-10-27T14:00:00.000Z";
const text = (...lines: string[]) => ({ type: "doc", content: lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })) });
const note = (canEdit: boolean): NoteDoc => ({
  id: "9a000000-0000-4000-8000-000000000001", title: "Door notes", space: "company", place: { kind: "page", key: null }, pinned: false, editRoles: null,
  source: "page:door", createdBy: "Ann", updatedAt: at, updatedBy: null, canEdit, content: text("Bring the synthetic keys.", "Then lock up."),
} as NoteDoc);

const summary = () => document.querySelector(".organizer-fold__summary")?.textContent ?? null;
const show = (start: "open" | "collapsed", card: React.ReactNode) => render(
  <MemoryRouter><TestAuth><BlockFoldConfigContext.Provider value={{ allowed: true, start }}>{card}</BlockFoldConfigContext.Provider></TestAuth></MemoryRouter>,
);
const noteCard = (key: string) => (
  <OrganizerFold label="Door notes" foldKey={key} textSummary>
    <LazyPageNote pageKey="page" itemId={key} fallback="Words of the layout." className="layout-box-note" />
  </OrganizerFold>
);

it("says how many rows a table that starts folded has once they load, and follows them", async () => {
  let set: (rows: string[] | null) => void = () => {};
  function Clients() {
    const [rows, setRows] = useState<string[] | null>(null);
    set = setRows;
    return <DataTable loading={!rows} search={false} data={(rows ?? []).map((name) => ({ name }))} columns={[{ accessorKey: "name", header: "Name" }]} />;
  }
  show("collapsed", <OrganizerFold label="Clients" foldKey="clients.block"><Clients /></OrganizerFold>);
  expect(document.querySelector("tr.placeholder-row")).not.toBeNull();
  expect(summary()).toBeNull();
  await act(async () => set(["Harbor Tech", "Oak Hall"]));
  expect(summary()).toBe("2 rows");
  await act(async () => set(["Harbor Tech"]));
  expect(summary()).toBe("1 row");
  expect(screen.getByText("Harbor Tech")).not.toBeVisible();
});

it.each([["edits", true], ["reads", false]])("says a note's first line once it loads, for someone who %s it", async (_who, canEdit) => {
  let answer: (doc: NoteDoc) => void = () => {};
  forSource.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  show("collapsed", noteCard(`folded-${canEdit}`));
  expect(summary()).toBeNull();
  await vi.waitFor(() => expect(forSource).toHaveBeenCalled());
  expect(summary()).toBeNull();
  await act(async () => answer(note(canEdit)));
  await vi.waitFor(() => expect(summary()).toBe("Bring the synthetic keys."));
});

it("shows no summary for a note folded by hand while it loads, then its first line", async () => {
  let answer: (doc: NoteDoc) => void = () => {};
  forSource.mockReset().mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  show("open", noteCard("by-hand"));
  await vi.waitFor(() => expect(forSource).toHaveBeenCalled());
  expect(screen.getByText("Words of the layout.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Fold Door notes" }));
  expect(document.querySelector(".organizer-fold__title")).toHaveTextContent("Door notes");
  expect(summary()).toBeNull();
  await act(async () => answer(note(true)));
  await vi.waitFor(() => expect(summary()).toBe("Bring the synthetic keys."));
  expect(screen.getByRole("button", { name: "Unfold Door notes" })).toBeInTheDocument();
});

it("says the words the layout holds when the note can't load", async () => {
  forSource.mockReset().mockRejectedValue(new Error("Offline"));
  show("collapsed", noteCard("failed"));
  await vi.waitFor(() => expect(summary()).toBe("Words of the layout."));
});
