import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../../src/app/queryClient";
import { TabNotes } from "../../src/features/home/tab-notes";
import { noteDocSummarySchema, noteFromText, type NoteDoc, type NoteSpace } from "../../shared/notes";
import { TestAuth } from "../auth-provider";

// Marketing › Notes' Tab notes: the Notes card of the Marketing tab its picker
// names. Synthetic people only.

let next = 0;
const note = (tab: string, title: string, space: NoteSpace): NoteDoc => ({
  id: `d1073000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`, title, space, place: { kind: "tab", key: tab }, pinned: false, editRoles: null,
  source: null, createdBy: "Robin Reed", updatedBy: "Robin Reed", updatedAt: new Date(Date.UTC(2026, 11, 1, 15, 59 - next)).toISOString(), canEdit: true,
  content: noteFromText(`${title} text`),
});
let notes: NoteDoc[];
let places: string[];

beforeEach(() => {
  next = 0;
  places = [];
  notes = [note("marketing.events", "Tab notes", "company"), note("marketing.events", "Poster sizes", "personal"), note("marketing.seo", "Keywords", "company")];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const path = String(input);
    const at = (tab: string, space: NoteSpace) => notes.filter((each) => each.place.key === tab && each.space === space);
    if (path === "/api/notes/tabs")
      return Response.json(["marketing.events", "marketing.seo"].map((key) => ({ key, company: at(key, "company").length, personal: at(key, "personal").length })));
    const [, tab] = /^\/api\/notes\/places\/tab\/([\w.-]+)$/.exec(path) ?? [];
    if (tab) {
      places.push(tab);
      const listed = (space: NoteSpace) => {
        const found = at(tab, space).map((each) => noteDocSummarySchema.parse(each));
        return { count: found.length, more: false, notes: found };
      };
      return Response.json({ canAdd: true, readsCompany: true, company: listed("company"), personal: listed("personal") });
    }
    const [, id] = /^\/api\/notes\/([0-9a-f-]{36})/.exec(path) ?? [];
    return Response.json(notes.find((each) => each.id === id) ?? []);
  });
});
afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});

const show = (address: string) => {
  const router = createMemoryRouter([{ path: "/marketing/notes", element: <TabNotes /> }], { initialEntries: [address] });
  render(<QueryClientProvider client={queryClient}><TestAuth><RouterProvider router={router} /></TestAuth></QueryClientProvider>);
};
const picker = () => screen.findByRole("combobox", { name: "Tab" });

it("opens on the first tab that has notes, as that tab's Notes card with both spaces", async () => {
  show("/marketing/notes");
  expect(await screen.findByRole("heading", { name: "Tab Notes" })).toBeInTheDocument();
  expect(await picker()).toHaveTextContent("Events · 2");
  expect(await screen.findByRole("radio", { name: "Company · 1" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "My Notes · 1" })).toBeInTheDocument();
  expect(await screen.findByRole("textbox", { name: "Tab notes" })).toHaveTextContent("Tab notes text");
  expect(places).toEqual(["marketing.events"]);
});

it("opens on the tab the address names, and the picker lists every tab with its count", async () => {
  const user = userEvent.setup();
  show("/marketing/notes?note=seo");
  await waitFor(async () => expect(await picker()).toHaveTextContent("SEO · 1"));
  expect(await screen.findByRole("textbox", { name: "Keywords" })).toHaveTextContent("Keywords text");
  await user.click(await picker());
  const options = (await screen.findAllByRole("option")).map((option) => option.textContent);
  expect(options).toContain("Events · 2");
  expect(options).toContain("Overview");
  await user.click(screen.getByRole("option", { name: "Events · 2" }));
  expect(await screen.findByRole("textbox", { name: "Tab notes" })).toHaveTextContent("Tab notes text");
});
