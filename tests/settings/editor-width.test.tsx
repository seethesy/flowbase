import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider, useLiveEdit } from "../../src/app/copy";
import { EDITOR_MIN_WIDTH, EDITOR_WIDTH_QUERY, editorFitsWidth } from "../../src/app/live-edit/editor-width";
import { queryClient } from "../../src/app/queryClient";
import { EditorControls, saveButton } from "./editor-controls";

// No page editing on phones and tablets: the Edit page button and edit mode
// need a window at least 1024px wide; narrowing while editing shows a bar.

let width = 1280;
const listeners = new Set<() => void>();
function resize(next: number) {
  width = next;
  act(() => listeners.forEach((listener) => listener()));
}
beforeEach(() => {
  width = 1280;
  listeners.clear();
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    get matches() {
      const min = /min-width:\s*(\d+)px/.exec(media);
      const max = /max-width:\s*(\d+)px/.exec(media);
      return (!min || width >= Number(min[1])) && (!max || width <= Number(max[1]));
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  }));
});
afterEach(() => vi.unstubAllGlobals());

// Stands in for any other way in (a link, a shortcut): it asks setEditing.
function OpenEditor() {
  const live = useLiveEdit();
  return <button type="button" onClick={() => live.setEditing(true)}>Open editor</button>;
}
function mount() {
  queryClient.clear();
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) === "/api/copy" && (init?.method ?? "GET") === "GET") return Response.json({});
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <CopyProvider canEdit>
        <EditorControls />
        <OpenEditor />
      </CopyProvider>
    </QueryClientProvider>,
  );
}
const editPage = () => screen.queryByRole("button", { name: "Edit page" });

describe("the page editor's width rule", () => {
  it("is one constant: 1024px and wider fits, 1023px doesn't", () => {
    expect(EDITOR_MIN_WIDTH).toBe(1024);
    expect(EDITOR_WIDTH_QUERY).toBe("(min-width: 1024px)");
    expect(editorFitsWidth(1024)).toBe(true);
    expect(editorFitsWidth(1023)).toBe(false);
  });

  it("the Edit page button is hidden at 1023px and shown at 1024px", async () => {
    width = 1023;
    mount();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(editPage()).toBeNull();
    resize(1024);
    expect(editPage()).not.toBeNull();
  });

  it("at 768px no other route opens edit mode", async () => {
    width = 768;
    mount();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    expect(screen.queryByRole("toolbar", { name: "Page editor" })).toBeNull();
    resize(1280);
    fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
    expect(await screen.findByRole("toolbar", { name: "Page editor" })).toBeTruthy();
  });

  it("narrowing to 800px while editing keeps the editor open with a bar; widening removes it", async () => {
    mount();
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    fireEvent.click(editPage()!);
    await screen.findByRole("toolbar", { name: "Page editor" });
    expect(screen.queryByText(/Editing needs a wider window/)).toBeNull();
    resize(800);
    expect(screen.getByRole("toolbar", { name: "Page editor" })).toBeTruthy();
    const bar = screen.getByText("Editing needs a wider window. Widen the window, or Save or Cancel.");
    expect(bar.getAttribute("role")).toBe("alert");
    expect(saveButton()).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    resize(1280);
    expect(screen.queryByText(/Editing needs a wider window/)).toBeNull();
  });
});
