import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider, Plural, T, useCopy } from "../../src/app/copy";
import { LiveEditLayer } from "../../src/app/live-edit/live-edit";
import { allowEditorMove } from "../../src/app/live-edit/edit-navigation";
import { discardChanges, EditorControls, saveAndExit, saveButton, startEditing } from "./editor-controls";
import { queryClient } from "../../src/app/queryClient";
import { comparePlaceholders, copySlug, placeholderError, placeholderLabel, placeholderNames } from "../../shared/copy";

// Admin live text editing: <T>, plurals, edit mode, save and reset.

function Screen({ onAction }: { onAction: () => void }) {
  const searchPlaceholder = useCopy("test.screen.search.placeholder", "Search leads…");
  return (
    <>
      <EditorControls />
      <h1>
        <T id="test.screen.title">Inbox</T>
      </h1>
      <button type="button" onClick={onAction}>
        <T id="test.screen.save-lead">Save lead</T>
      </button>
      <a href="#/elsewhere" onClick={onAction}>
        <T id="test.screen.open">Open lead</T>
      </a>
      <p data-testid="count">
        <T id="test.screen.leads" values={{ count: 3 }}>
          {"{count} leads"}
        </T>
      </p>
      <p data-testid="rows">
        <Plural id="test.screen.rows" count={2} one="{count} row" other="{count} rows" />
      </p>
      <input aria-label="Search" placeholder={searchPlaceholder} data-copy-id="test.screen.search.placeholder" />
      <LiveEditLayer />
    </>
  );
}

function mount({
  canEdit = true,
  overrides = {} as Record<string, string>,
  orphans = { copy: [], blocks: [] } as { copy: { key: string; text: string }[]; blocks: { pageKey: string; id: string; kind: string }[] },
} = {}) {
  const writes: { method: string; path: string; body: unknown }[] = [];
  let saved = { ...overrides };
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const path = String(input);
    const method = init?.method ?? "GET";
    if (path === "/api/copy" && method === "GET") return Response.json(saved);
    if (path === "/api/copy" && method === "PUT") {
      const body = JSON.parse(String(init?.body)) as { key: string; text: string }[];
      writes.push({ method, path, body });
      for (const edit of body) saved[edit.key] = edit.text;
      return Response.json(saved);
    }
    if (path === "/api/copy/orphans" && method === "GET") return Response.json(orphans);
    if (path === "/api/copy/orphans" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as { action: string; key: string; to?: string };
      writes.push({ method, path, body });
      orphans = { ...orphans, copy: orphans.copy.filter((orphan) => orphan.key !== body.key) };
      return new Response(null, { status: 204 });
    }
    if (path.startsWith("/api/copy/") && method === "DELETE") {
      writes.push({ method, path, body: null });
      const key = decodeURIComponent(path.slice("/api/copy/".length));
      saved = Object.fromEntries(Object.entries(saved).filter(([k]) => k !== key));
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
  const onAction = vi.fn();
  const router = createMemoryRouter([
    { path: "/", element: <Screen onAction={onAction} /> },
    { path: "/elsewhere", element: <p>Elsewhere</p> },
  ]);
  render(
    <QueryClientProvider client={queryClient}>
      <CopyProvider canEdit={canEdit}>
        <RouterProvider router={router} />
      </CopyProvider>
    </QueryClientProvider>,
  );
  return { onAction, writes, router };
}
const editor = () => screen.getByRole("dialog", { name: "Edit Text" });
// The wording box is contentEditable; data-text holds its text with
// live values as {name}.
const textBox = () => within(editor()).getByRole("textbox", { name: "Text" });
const typeText = (value: string) => {
  const box = textBox();
  box.textContent = value;
  fireEvent.input(box);
};

describe("<T> outside the providers", () => {
  it("renders the default, fills placeholders and picks the plural key", () => {
    render(
      <p>
        <T id="test.default.title">Leads</T> <T id="test.default.count" values={{ count: 2, name: <b>Ann</b> }}>{"{count} for {name}"}</T>{" "}
        <Plural id="test.default.rows" count={1} one="{count} row" other="{count} rows" />{" "}
        <Plural id="test.default.items" count={4} one="{count} item" other="{count} items" />
      </p>,
    );
    expect(screen.getByText(/Leads 2 for/)).toHaveTextContent("Leads 2 for Ann 1 row 4 items");
    expect(screen.getByText("Ann").tagName).toBe("B");
  });
});

describe("placeholder helpers", () => {
  it("compares the placeholders of an edit with its default", () => {
    expect(placeholderNames("{count} of {total}, {count}")).toEqual(["count", "total"]);
    expect(comparePlaceholders(["count"], "rows")).toEqual({ missing: ["count"], unknown: [] });
    expect(comparePlaceholders(["count"], "{cuont} rows")).toEqual({ missing: ["count"], unknown: ["cuont"] });
    // Leaving a value out is fine; one the text can't show is refused.
    expect(placeholderError(["count"], "rows")).toBeNull();
    expect(placeholderError(["count"], "{count} rows, {count} shown")).toBeNull();
    expect(placeholderError(["count"], "{foo} rows")).toBe("{foo} isn't a value this text can show");
    expect(placeholderError([], "{foo} of {bar}")).toBe("{bar}, {foo} aren't values this text can show");
    expect(placeholderError(["count"], "{count} rows")).toBeNull();
    expect(placeholderLabel("clientName")).toBe("client name");
    expect(placeholderLabel("first_name")).toBe("first name");
    expect(placeholderLabel("count")).toBe("count");
    expect(copySlug("Staff & roles…")).toBe("staff-roles");
  });
});

describe("live edit mode", () => {
  // The wording editor is loaded on demand (lazy): load it once, so each test
  // can open it without waiting.
  let loaded = false;
  beforeEach(async () => {
    if (loaded) return;
    mount();
    startEditing();
    fireEvent.click(screen.getByText("Inbox"));
    await screen.findByRole("dialog", { name: "Edit Text" });
    cleanup();
    queryClient.clear();
    loaded = true;
  });

  it("shows the saved wording as plain text to everyone", async () => {
    mount({ canEdit: false, overrides: { "test.screen.title": "<b>Leads</b><script>alert(1)</script>" } });
    expect(await screen.findByRole("heading", { name: "<b>Leads</b><script>alert(1)</script>" })).toBeInTheDocument();
    expect(document.querySelector("h1 b, h1 script")).toBeNull();
    // Only copy.edit sees the pencil.
    expect(screen.queryByRole("button", { name: "Edit Page" })).toBeNull();
  });

  it("shows a label the Admin retyped exactly as typed, whatever its case", async () => {
    mount({ canEdit: false, overrides: { "test.screen.title": "incoming leads", "test.screen.save-lead": "save this lead NOW" } });
    expect(await screen.findByRole("heading", { name: "incoming leads" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "save this lead NOW" })).toBeInTheDocument();
    // The key finds the wording, not its built-in words.
    expect(screen.queryByRole("heading", { name: "Inbox" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Save lead$/i })).toBeNull();
  });

  it("edits text inside a button or link without firing it", async () => {
    const { onAction, router } = mount();
    startEditing();
    expect(screen.getByText("Inbox").closest(".live-copy")).not.toBeNull();
    fireEvent.click(screen.getByText("Save lead"));
    expect(onAction).not.toHaveBeenCalled();
    expect(textBox()).toHaveAttribute("data-text", "Save lead");
    fireEvent.click(screen.getByText("Open lead"));
    expect(onAction).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/");
    expect(textBox()).toHaveAttribute("data-text", "Open lead");
  });

  it("previews an edit, marks it changed and saves the batch", async () => {
    const { writes } = mount();
    startEditing();
    expect(saveButton()).toBeDisabled();
    fireEvent.click(screen.getByText("Inbox"));
    typeText("Lead inbox");
    expect(screen.getByRole("heading", { name: "Lead inbox" }).querySelector(".live-copy-edited")).not.toBeNull();
    fireEvent.click(screen.getByText("{count} leads".replace("{count}", "3")));
    typeText("{count} open leads");
    expect(screen.getByTestId("count")).toHaveTextContent("3 open leads");
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual([
      { key: "test.screen.title", text: "Lead inbox", placeholders: [] },
      { key: "test.screen.leads", text: "{count} open leads", placeholders: ["count"] },
    ]);
    // Saved: edit mode ends and the new wording stays.
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Page" })).toBeInTheDocument());
    expect(await screen.findByRole("heading", { name: "Lead inbox" })).toBeInTheDocument();
  });

  // Live values show as chips that can be removed and put back.
  it("shows live values as chips, removes one and saves without it", async () => {
    const { writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("3 leads"));
    const chip = textBox().querySelector(".live-copy-chip");
    expect(chip).toHaveTextContent("count");
    expect(chip).toHaveAttribute("data-placeholder", "count");
    fireEvent.click(within(textBox()).getByRole("button", { name: "Remove count" }));
    expect(textBox()).toHaveAttribute("data-text", " leads");
    expect(textBox().querySelector(".live-copy-chip")).toBeNull();
    expect(screen.getByTestId("count")).toHaveTextContent(/^leads$/);
    expect(within(editor()).queryByRole("alert")).toBeNull();
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual([{ key: "test.screen.leads", text: " leads", placeholders: ["count"] }]);
  });

  it("puts a value back with Insert value", () => {
    mount();
    startEditing();
    fireEvent.click(screen.getByText("3 leads"));
    fireEvent.click(within(textBox()).getByRole("button", { name: "Remove count" }));
    fireEvent.click(within(editor()).getByRole("button", { name: /Insert Value/ }));
    fireEvent.click(within(editor()).getByRole("menuitem", { name: "count" }));
    expect(textBox().querySelectorAll(".live-copy-chip")).toHaveLength(1);
    expect(textBox().getAttribute("data-text")).toContain("{count}");
    expect(screen.getByTestId("count")).toHaveTextContent("3");
    // Twice is allowed.
    fireEvent.click(within(editor()).getByRole("button", { name: /Insert Value/ }));
    fireEvent.click(within(editor()).getByRole("menuitem", { name: "count" }));
    expect(textBox().querySelectorAll(".live-copy-chip")).toHaveLength(2);
    expect(saveButton()).toBeEnabled();
  });

  it("refuses a value the text can't show", () => {
    mount();
    startEditing();
    fireEvent.click(screen.getByText("3 leads"));
    typeText("{foo} leads");
    expect(within(editor()).getByRole("alert")).toHaveTextContent("{foo} isn't a value this text can show");
    expect(saveButton()).toBeDisabled();
    // A text with no live values offers no Insert value.
    fireEvent.click(screen.getByText("Inbox"));
    expect(within(editor()).queryByRole("button", { name: /Insert Value/ })).toBeNull();
  });

  it("edits both plural forms side by side", async () => {
    const { writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("2 rows"));
    const one = within(editor()).getByRole("textbox", { name: "One" });
    const other = within(editor()).getByRole("textbox", { name: "Other" });
    expect(one).toHaveAttribute("data-text", "{count} row");
    expect(other).toHaveAttribute("data-text", "{count} rows");
    fireEvent.click(within(other).getByRole("button", { name: "Remove count" }));
    other.textContent = "Several rows";
    fireEvent.input(other);
    expect(screen.getByTestId("rows")).toHaveTextContent("Several rows");
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual([{ key: "test.screen.rows.other", text: "Several rows", placeholders: ["count"] }]);
  });

  it("asks before Cancel drops the pending edits", async () => {
    const { writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("Inbox"));
    typeText("Lead inbox");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep Editing" }));
    expect(screen.queryByRole("button", { name: "Edit Page" })).toBeNull();
    await discardChanges();
    expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Edit Text" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit Page" })).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("resets a saved override to the default on Save", async () => {
    const { writes } = mount({ overrides: { "test.screen.title": "Lead inbox" } });
    expect(await screen.findByRole("heading", { name: "Lead inbox" })).toBeInTheDocument();
    startEditing();
    fireEvent.click(screen.getByText("Lead inbox"));
    fireEvent.click(within(editor()).getByRole("button", { name: "Use Original" }));
    expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument();
    saveAndExit();
    await waitFor(() => expect(writes).toEqual([{ method: "DELETE", path: "/api/copy/test.screen.title", body: null }]));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Inbox" })).toBeInTheDocument());
  });

  it("edits an input placeholder from a click on the input", () => {
    mount();
    startEditing();
    fireEvent.click(screen.getByRole("textbox", { name: "Search" }));
    typeText("Find a lead…");
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveAttribute("placeholder", "Find a lead…");
  });

  // No route change starts from the page while editing; the
  // editor's Page menu moves (no prompt) and edits stay staged across pages.
  it("stops a move the Page menu didn't make, with no prompt and the edits kept", async () => {
    const { router, writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("Inbox"));
    typeText("Lead inbox");
    await act(() => router.navigate("/elsewhere"));
    expect(router.state.location.pathname).toBe("/");
    expect(screen.queryByRole("dialog", { name: "Save your text changes?" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Lead inbox" })).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("moves when the Page menu asks, keeps the edits staged and saves them later", async () => {
    const { router, writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("Inbox"));
    typeText("Lead inbox");
    allowEditorMove();
    await act(() => router.navigate("/elsewhere"));
    expect(await screen.findByText("Elsewhere")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(writes).toEqual([]);
    // Back goes to the previous page, still editing, the edit still there.
    await act(() => router.navigate(-1));
    expect(await screen.findByRole("heading", { name: "Lead inbox" })).toBeInTheDocument();
  });
});

// Edits that outlive their screen or their default's placeholders.
describe("live edits across releases", () => {
  it("shows the default while an override's placeholders don't match it", async () => {
    // Saved for an older default "{total} leads"; the default is now "{count} leads".
    mount({ overrides: { "test.screen.leads": "{total} open leads" } });
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("3 leads"));
    expect(screen.getByTestId("count")).not.toHaveTextContent("{total}");
    startEditing();
    await waitFor(() => expect(screen.getByTestId("count").querySelector(".live-copy-stale")).not.toBeNull());
    const flagged = screen.getByTestId("count").querySelector(".live-copy-stale");
    expect(flagged).toHaveAttribute("title", "Update for new {count}");
    fireEvent.click(screen.getByText("3 leads"));
    // The editor opens on the saved text; Save stays blocked while it uses {total}.
    expect(textBox()).toHaveAttribute("data-text", "{total} open leads");
    expect(within(editor()).getByText(/saved for an older version/)).toBeInTheDocument();
    typeText("{total} leads!");
    expect(saveButton()).toBeDisabled();
    typeText("open leads");
    expect(saveButton()).toBeEnabled();
  });

  it("keeps rendering an override that leaves a value out", async () => {
    mount({ overrides: { "test.screen.leads": "Some leads" } });
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("Some leads"));
    startEditing();
    expect(screen.getByTestId("count").querySelector(".live-copy-stale")).toBeNull();
  });

  it("trims line breaks before saving", async () => {
    const { writes } = mount();
    startEditing();
    fireEvent.click(screen.getByText("Save lead"));
    typeText("Save Order\n\n");
    saveAndExit();
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toEqual([{ key: "test.screen.save-lead", text: "Save Order", placeholders: [] }]);
  });

  it("lists saved edits that no longer match a screen, to delete or move", async () => {
    const { writes } = mount({
      orphans: {
        copy: [
          { key: "retired.screen.title", text: "Old title" },
          { key: "retired.screen.note", text: "Old note" },
        ],
        blocks: [],
      },
    });
    startEditing();
    // They are listed in the editor panel's Deleted tab.
    fireEvent.click(await screen.findByRole("tab", { name: "Deleted" }));
    const notice = await screen.findByRole("region", { name: "Saved Edits That No Longer Match a Screen" });
    expect(await within(notice).findByText("Saved Edits That No Longer Match a Screen (2)")).toBeInTheDocument();
    const first = within(notice).getByText('"Old title"').closest("li")!;
    fireEvent.click(within(first as HTMLElement).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(writes.at(-1)?.body).toEqual({ action: "delete", type: "copy", key: "retired.screen.title" }),
    );
    expect(await within(notice).findByText("Saved Edits That No Longer Match a Screen (1)")).toBeInTheDocument();
    const second = within(notice).getByText('"Old note"').closest("li") as HTMLElement;
    fireEvent.click(within(second).getByRole("button", { name: "Move to Key" }));
    fireEvent.change(within(second).getByRole("textbox", { name: "New Wording Key" }), { target: { value: "test.screen.title" } });
    fireEvent.click(within(second).getByRole("button", { name: "Move" }));
    await waitFor(() =>
      expect(writes.at(-1)?.body).toEqual({ action: "move", type: "copy", key: "retired.screen.note", to: "test.screen.title" }),
    );
    expect(await within(notice).findByText("Every saved edit matches a screen.")).toBeInTheDocument();
  });
});
