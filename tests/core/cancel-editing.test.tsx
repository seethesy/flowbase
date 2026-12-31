import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { useCancelEditing, useEscapeCancels } from "../../src/app/cancel-editing";
import { Button } from "../../src/components/shared";
import { Dialog } from "../../src/components/shared/dialog";
import { usePageEdit, PageEditActions } from "../../src/components/shared/page-edit";
import { SaveOnBlur } from "../../src/components/shared/save-on-blur";
import { Dropdown } from "../../src/components/ui/Dropdown";

// Escape cancels editing, from the inside out: one press does one thing.

const escape = (target: Element = document.activeElement ?? document.body, init: object = {}) =>
  fireEvent.keyDown(target, { key: "Escape", ...init });
const type = (field: HTMLElement, value: string) => {
  field.focus();
  fireEvent.input(field, { target: { value } });
};
const question = () => screen.queryByText("Discard your unsaved changes?");

// A record page in edit mode, with a dropdown, a dialog, a search box, a table
// and a small form with its own Cancel in it.
const rice = { id: "rice", name: "Rice" };
function Page() {
  useEscapeCancels();
  const edit = usePageEdit({
    record: rice, draftOf: ({ name }) => ({ name }), save: async (record) => record, load: async () => rice, onSaved: () => {}, what: "recipe",
  });
  const [note, setNote] = useState<string | null>(null);
  const [cell, setCell] = useState("2 cups");
  const [asking, setAsking] = useState(false);
  return <>
    <header><PageEditActions edit={edit} /></header>
    <input type="search" aria-label="Search" />
    {edit.draft && <>
      <input aria-label="Name" value={edit.draft.name} onChange={(event) => edit.set("name", event.target.value)} />
      <Dropdown aria-label="Kind" value="side" options={[{ value: "side", label: "Side" }, { value: "main", label: "Main" }]} onValueChange={() => {}} />
      <table><tbody><tr><td><input aria-label="Amount" value={cell} onChange={(event) => setCell(event.target.value)} /></td></tr></tbody></table>
      <Button onClick={() => setAsking(true)}>Ask</Button>
      <Dialog open={asking} onClose={() => setAsking(false)} title="Add Photo"><p>Pick one</p></Dialog>
      <section>
        {note === null ? <Button onClick={() => setNote("")}>Add Note</Button> : <div>
          <label>Note<input value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <div><Button shortcut="cancel-editing" data-drops="" onClick={() => setNote(null)}>Cancel Note</Button></div>
        </div>}
      </section>
    </>}
  </>;
}
const open = () => {
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Page /> }])} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
};
const editing = () => screen.queryByLabelText("Name") !== null;

it("leaves at once with nothing changed, and does nothing outside edit mode", () => {
  open();
  escape();
  expect(editing()).toBe(false);
  expect(question()).toBeNull();
  // Not taken: the press stays the browser's.
  expect(escape()).toBe(true);
});

it("asks with something changed, and Escape there keeps editing", async () => {
  open();
  type(screen.getByLabelText("Name"), "Fried Rice");
  escape();
  await waitFor(() => expect(question()).not.toBeNull());
  escape(screen.getByRole("button", { name: "Keep Editing" }));
  await waitFor(() => expect(question()).toBeNull());
  expect(screen.getByLabelText("Name")).toHaveValue("Fried Rice");
});

it("closes an open list or dialog first", async () => {
  open();
  fireEvent.click(screen.getByRole("combobox", { name: "Kind" }));
  expect(await screen.findByRole("option", { name: "Main" })).toBeInTheDocument();
  escape();
  expect(screen.queryByRole("option", { name: "Main" })).toBeNull();
  expect(editing()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  escape(await screen.findByRole("dialog"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(editing()).toBe(true);
  escape();
  expect(editing()).toBe(false);
});

it("leaves Escape to a search box, to text being composed and to a held key", () => {
  open();
  escape(screen.getByLabelText("Search"));
  escape(screen.getByLabelText("Name"), { isComposing: true });
  escape(screen.getByLabelText("Name"), { keyCode: 229 });
  escape(screen.getByLabelText("Name"), { repeat: true });
  expect(editing()).toBe(true);
});

it("puts back the table cell that is typed in, then cancels", () => {
  open();
  type(screen.getByLabelText("Amount"), "20 cups");
  escape();
  expect(screen.getByLabelText("Amount")).toHaveValue("2 cups");
  expect(editing()).toBe(true);
  escape();
  expect(editing()).toBe(false);
});

it("cancels the form the person is in before the page, asking when it was typed in", async () => {
  open();
  fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
  screen.getByLabelText("Note").focus();
  escape();
  await waitFor(() => expect(screen.queryByLabelText("Note")).toBeNull());
  expect(editing()).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Add Note" }));
  type(screen.getByLabelText("Note"), "No nuts");
  escape();
  fireEvent.click(await screen.findByRole("button", { name: "Keep Editing" }));
  await waitFor(() => expect(question()).toBeNull());
  expect(screen.getByLabelText("Note")).toHaveValue("No nuts");
  escape(screen.getByLabelText("Note"));
  fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByLabelText("Note")).toBeNull());
  expect(editing()).toBe(true);
});

it("leaves an editor with no Cancel button, saving the field that saves as it is left", () => {
  const did: string[] = [];
  function Editor({ held }: { held: boolean }) {
    useEscapeCancels();
    useCancelEditing(held ? null : () => did.push("left"));
    return <input aria-label="Guests" defaultValue="10" onBlur={(event) => did.push(event.currentTarget.value)} />;
  }
  const { rerender } = render(<Editor held />);
  type(screen.getByLabelText("Guests"), "12");
  escape();
  expect(did).toEqual([]);
  rerender(<Editor held={false} />);
  escape();
  expect(did).toEqual(["12", "left"]);
});

it("puts back a field that saves on its own before anything is cancelled", () => {
  const cancel = vi.fn();
  function Form() {
    useEscapeCancels();
    return <><SaveOnBlur aria-label="Title" value="Tasting" onSave={() => {}} /><Button shortcut="cancel-editing" onClick={cancel}>Cancel</Button></>;
  }
  render(<Form />);
  const field = screen.getByLabelText("Title");
  field.focus();
  fireEvent.change(field, { target: { value: "Tast" } });
  escape(field);
  expect(field).toHaveValue("Tasting");
  expect(cancel).not.toHaveBeenCalled();
  escape(field);
  expect(cancel).toHaveBeenCalledOnce();
});
