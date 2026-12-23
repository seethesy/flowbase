import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { STALE_CODE } from "../../shared/schema-primitives";
import { ApiRequestError } from "../../src/services/core";
import {
  contactsProblem,
  firstProblem,
  PageEditActions,
  PartlySaved,
  usePageEdit,
  type EditCheck,
} from "../../src/components/shared/page-edit";
import { staleMessage } from "../../src/components/shared/record-edit";

// Page-wide Edit on a record page: one draft for every card, one Save changes
// that checks the cards in order and saves once, and Cancel that asks before
// dropping changes. Invented data only.
type Contact = { key: string; name: string; email: string };
type Rec = { id: string; updatedAt: string; name: string; notes: string; contacts: Contact[] };
type Draft = Omit<Rec, "id" | "updatedAt">;
const record: Rec = {
  id: "c0000000-0000-4000-8000-000000000828",
  updatedAt: "2026-12-01T00:00:00.000Z",
  name: "Juniper & Co.",
  notes: "",
  contacts: [
    { key: "a", name: "Olivia Bennett", email: "olivia@example.test" },
    { key: "b", name: "Quinn Spencer", email: "quinn@example.test" },
  ],
};
const draftOf = ({ name, notes, contacts }: Rec): Draft => ({ name, notes, contacts });
const checks: EditCheck<Draft>[] = [
  (draft) => !draft.name.trim() && { field: "name", message: "Name is required." },
  (draft) => contactsProblem(draft.contacts, { list: "contacts", card: "Contacts", row: "Contact" }),
];

type Options = { save?: (record: Rec, draft: Draft) => Promise<Rec>; load?: (id: string) => Promise<Rec> };
// A record page with two cards: Facts (name, notes) and Contacts (email per row).
function Page({ save, load, saved }: Required<Options> & { saved: Rec[] }) {
  const [current, setCurrent] = useState(record);
  const edit = usePageEdit({
    record: current,
    draftOf,
    checks,
    save,
    load,
    onSaved: (next) => { saved.push(next); setCurrent(next); },
    what: "client",
  });
  const { draft } = edit;
  return (
    <>
      <PageEditActions edit={edit} />
      <p data-testid="error">{edit.error}</p>
      <section aria-label="Facts">
        {draft ? (
          <>
            <input aria-label="Name" value={draft.name} onChange={(event) => edit.set("name", event.target.value)} {...edit.field("name", true)} />
            <input aria-label="Notes" value={draft.notes} onChange={(event) => edit.set("notes", event.target.value)} {...edit.field("notes")} />
          </>
        ) : <h1>{current.name}</h1>}
      </section>
      <section aria-label="Contacts">
        {(draft ?? current).contacts.map((contact, index) => draft ? (
          <input key={contact.key} aria-label={`Contact ${index + 1} email`} value={contact.email}
            onChange={(event) => edit.update("contacts", (rows) => rows.map((row) => (row.key === contact.key ? { ...row, email: event.target.value } : row)))}
            {...edit.field(`contacts.${contact.key}.email`)} />
        ) : <p key={contact.key}>{contact.email}</p>)}
      </section>
    </>
  );
}

function mount({ save = async (_record, draft) => ({ ...record, ...draft, updatedAt: "2026-12-02T00:00:00.000Z" }), load = async () => record }: Options = {}) {
  const saved: Rec[] = [];
  const saveSpy = vi.fn(save);
  const loadSpy = vi.fn(load);
  const router = createMemoryRouter([{ path: "/", element: <Page save={saveSpy} load={loadSpy} saved={saved} /> }]);
  render(<RouterProvider router={router} />);
  return { saved, save: saveSpy, load: loadSpy };
}
const type = (name: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("page-wide Edit", () => {
  it("collects changes from several cards and saves them in one press, from the version Edit started on", async () => {
    const { save, saved } = mount();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    press("Edit");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    // Facts and Contacts write into the one draft.
    type("Name", "Juniper Holdings");
    type("Contact 2 email", "quinn@juniper.test");
    press("Save changes");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [base, draft] = save.mock.calls[0];
    expect(base.updatedAt).toBe(record.updatedAt);
    expect(draft).toEqual({
      name: "Juniper Holdings",
      notes: "",
      contacts: [record.contacts[0], { ...record.contacts[1], email: "quinn@juniper.test" }],
    });
    await screen.findByRole("heading", { name: "Juniper Holdings" });
    expect(saved).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("names the first field that stops the save, focuses it, and keeps every typed value", async () => {
    const { save } = mount();
    press("Edit");
    type("Notes", "Prefers email");
    type("Contact 1 email", "not-an-email");
    press("Save changes");
    expect(await screen.findByTestId("error")).toHaveTextContent("Contacts › Contact 1 email: Enter a valid email address.");
    const email = screen.getByRole("textbox", { name: "Contact 1 email" });
    expect(email).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(email).toHaveFocus());
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveValue("Prefers email");
    expect(email).toHaveValue("not-an-email");
    // The name comes first in the page's order, so it is named first.
    type("Name", " ");
    press("Save changes");
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("Name is required."));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveAttribute("aria-required", "true");
    expect(email).not.toHaveAttribute("aria-invalid");
  });

  it("Cancel asks before dropping changes, then starts again from the record", async () => {
    const { save } = mount();
    press("Edit");
    // Nothing changed: Cancel leaves at once.
    press("Cancel");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
    press("Edit");
    type("Name", "Winter Co.");
    type("Contact 2 email", "q@winter.test");
    press("Cancel");
    const ask = await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Winter Co.");
    press("Cancel");
    fireEvent.click(within(await screen.findByRole("alertdialog", { name: "Discard your unsaved changes?" })).getByRole("button", { name: "Discard" }));
    await screen.findByRole("heading", { name: "Juniper & Co." });
    press("Edit");
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Juniper & Co.");
    expect(screen.getByRole("textbox", { name: "Contact 2 email" })).toHaveValue("quinn@example.test");
    expect(save).not.toHaveBeenCalled();
  });

  it("a failed save stays in Edit with every typed value and says what failed", async () => {
    mount({ save: async () => { throw new Error("The server is unavailable."); } });
    press("Edit");
    type("Name", "Juniper Holdings");
    press("Save changes");
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("The server is unavailable."));
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Juniper Holdings");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });

  it("a save refused because the record changed shows the current version and says so, as the event page does", async () => {
    const current = { ...record, name: "Juniper Events", updatedAt: "2026-12-03T00:00:00.000Z" };
    const { load, saved } = mount({
      save: async () => { throw new ApiRequestError(409, STALE_CODE, "Changed."); },
      load: async () => current,
    });
    press("Edit");
    type("Name", "Juniper Holdings");
    press("Save changes");
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent(staleMessage("client")));
    expect(load).toHaveBeenCalledWith(record.id);
    expect(saved).toEqual([current]);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Juniper Events");
  });

  it("a save in steps whose first step saved stays in Edit on the saved version, keeping what was typed", async () => {
    const first = { ...record, name: "Juniper Holdings", updatedAt: "2026-12-04T00:00:00.000Z" };
    const save = vi.fn<(record: Rec, draft: Draft) => Promise<Rec>>(async () => { throw new PartlySaved(first, new Error("Contacts couldn't be saved.")); });
    const { saved } = mount({ save });
    press("Edit");
    type("Name", "Juniper Holdings");
    type("Contact 1 email", "olivia@juniper.test");
    press("Save changes");
    await waitFor(() => expect(screen.getByTestId("error")).toHaveTextContent("Contacts couldn't be saved."));
    expect(saved).toEqual([first]);
    expect(screen.getByRole("textbox", { name: "Contact 1 email" })).toHaveValue("olivia@juniper.test");
    // Trying again starts from the saved version.
    save.mockResolvedValueOnce(first);
    press("Save changes");
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[1][0].updatedAt).toBe(first.updatedAt);
  });
});

describe("Edit before the record has loaded", () => {
  it("waits, disabled, then starts from the loaded record", () => {
    function Loading({ loaded }: { loaded?: Rec }) {
      const edit = usePageEdit<Rec, Draft>({ record: loaded, draftOf, save: async (base) => base, load: async () => record, onSaved: () => {}, what: "client" });
      return <PageEditActions edit={edit} />;
    }
    const at = (loaded?: Rec) => <RouterProvider router={createMemoryRouter([{ path: "/", element: <Loading loaded={loaded} /> }])} />;
    const waiting = render(at());
    expect(screen.getByRole("button", { name: "Edit" }).hasAttribute("disabled")).toBe(true);
    waiting.unmount();
    render(at(record));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  });
});

describe("the page's checks", () => {
  it("answer the first problem in the order given", () => {
    const draft = { name: "", notes: "", contacts: [{ key: "a", name: "", email: "x" }] };
    expect(firstProblem(draft, checks)).toEqual({ field: "name", message: "Name is required." });
    expect(firstProblem({ ...draft, name: "Juniper" }, checks)?.field).toBe("contacts.a.name");
    expect(firstProblem({ ...draft, name: "Juniper", contacts: [] }, checks)).toBeNull();
  });

  it("check each contact's name and email, and leave hidden contacts alone", () => {
    const where = { list: "contacts", card: "Contacts", row: "Venue contact" };
    expect(contactsProblem(null, where)).toBeNull();
    expect(contactsProblem([{ key: "a", name: "Ada", email: "" }, { key: "b", name: "Bo", email: null }], where)).toBeNull();
    expect(contactsProblem([{ key: "a", name: "Ada", email: "ada@" }], where))
      .toEqual({ field: "contacts.a.email", message: "Contacts › Venue contact 1 email: Enter a valid email address." });
    expect(contactsProblem([{ key: "a", name: "Ada" }, { key: "b", name: " " }], where))
      .toEqual({ field: "contacts.b.name", message: "Contacts › Venue contact 2: the contact name is required." });
  });
});
