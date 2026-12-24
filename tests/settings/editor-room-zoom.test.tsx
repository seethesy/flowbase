import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CopyProvider } from "../../src/app/copy";
import { Selectable } from "../../src/app/live-edit/selectable";
import { screenScale, setPageZoom } from "../../src/components/shared/screen-scale";
import { clampDock } from "../../src/app/live-edit/editor-context";
import { EditorControls, startEditing } from "./editor-controls";
import { TestAuth } from "../auth-provider";

// The header's Edit page button is a round pencil with no label.
// One editor panel with Inspector, Add, Grid and Deleted tabs,
// docked on the left, 320–480 px wide, one Float button; Ctrl+\ and Hide
// panels hide it.
// The top bar's zoom control (Fit, 100%, − and +, Ctrl+0); pointer
// math reads the zoom only inside the page.
// None of it is kept: each edit session opens in the default view.

const USER = "38000000-0000-4000-8000-000000000002";
// The key earlier versions kept the editor's layout under (no longer used).
const OLD_PREFS = "flowbase.editor-prefs.anonymous";

function mount() {
  vi.mocked(fetch).mockImplementation(async (input) => {
    if (String(input) === "/api/copy") return Response.json({});
    return Response.json({ error: { code: "NOT_FOUND", message: "Not found", requestId: "r" } }, { status: 404 });
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TestAuth>
        <CopyProvider canEdit canEditLayout userId={USER}>
          <EditorControls>
            <Selectable selectionKey="heading:test" kind="heading" label="Test heading">
              Test heading
            </Selectable>
          </EditorControls>
        </CopyProvider>
      </TestAuth>
    </QueryClientProvider>,
  );
}
const panel = () => screen.queryByRole("complementary", { name: "Editor Panel" });
const tabs = () => within(screen.getByRole("tablist", { name: "Editor Panel Tabs" }));
const tab = (name: string) => tabs().getByRole("tab", { name });
const edge = () => screen.getByRole("separator", { name: "Resize Editor Panel" });
const level = () => screen.getByLabelText("Zoom Level");
const cancel = () => fireEvent.click(within(screen.getByRole("toolbar", { name: "Page Editor" })).getByRole("button", { name: "Cancel" }));

beforeEach(() => {
  localStorage.clear();
  document.body.className = "";
});

describe("the Edit page button", () => {
  it("is named and titled Edit page and shows no text", () => {
    mount();
    const button = screen.getByRole("button", { name: "Edit Page" });
    expect(button).toHaveAttribute("title", "Edit Page");
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    startEditing();
    expect(screen.queryByRole("button", { name: "Edit Page" })).toBeNull();
    expect(screen.getByRole("toolbar", { name: "Page Editor" })).toBeInTheDocument();
  });
});

describe("one editor panel", () => {
  it("opens docked on the left with Inspector, Add, Grid and Deleted tabs and no rail", () => {
    mount();
    startEditing();
    expect(panel()).toHaveAttribute("data-mode", "docked");
    expect(screen.getAllByRole("complementary", { name: "Editor Panel" })).toHaveLength(1);
    expect(tabs().getAllByRole("tab").map((each) => each.textContent)).toEqual(["Inspector", "Add", "Grid", "Deleted"]);
    expect(tab("Inspector")).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("navigation", { name: "Editor Tools" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Structure" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Words" })).toBeNull();
    expect(document.body).toHaveClass("workspace-dock");
  });

  it("selecting on the page opens the Inspector tab; the other tabs keep their state", () => {
    mount();
    startEditing();
    fireEvent.click(tab("Deleted"));
    const body = screen.getByRole("tabpanel", { name: "Deleted Panel" });
    const content = body.firstElementChild;
    fireEvent.pointerDown(screen.getByRole("group", { name: "Test heading" }));
    expect(tab("Inspector")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Inspector" })).toHaveTextContent("Test heading");
    // The Deleted tab stays mounted while hidden, so it keeps its state.
    expect(body).toHaveAttribute("hidden");
    fireEvent.click(tab("Deleted"));
    expect(screen.getByRole("tabpanel", { name: "Deleted Panel" })).toBe(body);
    expect(body.firstElementChild).toBe(content);
  });

  it("Float floats the whole panel and Dock docks it back", () => {
    mount();
    startEditing();
    fireEvent.click(screen.getByRole("button", { name: "Float Editor Panel" }));
    expect(panel()).toHaveAttribute("data-mode", "floating");
    expect(document.body).not.toHaveClass("workspace-dock");
    // Floating, it has no resize edge and one Dock button.
    expect(screen.queryByRole("separator", { name: "Resize Editor Panel" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^(Float|Dock) / })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Dock Editor Panel" }));
    expect(panel()).toHaveAttribute("data-mode", "docked");
  });

  it("is 360 px wide by default and resizes from its inner edge within 320–480 px", () => {
    expect([clampDock(100), clampDock(320), clampDock(400.4), clampDock(900)]).toEqual([320, 320, 400, 480]);
    mount();
    startEditing();
    expect(edge()).toHaveAttribute("aria-valuenow", "360");
    fireEvent.keyDown(edge(), { key: "ArrowRight", shiftKey: true });
    expect(edge()).toHaveAttribute("aria-valuenow", "408");
    for (let i = 0; i < 10; i += 1) fireEvent.keyDown(edge(), { key: "ArrowRight", shiftKey: true });
    expect(edge()).toHaveAttribute("aria-valuenow", "480");
    expect(document.documentElement.style.getPropertyValue("--editor-dock")).toBe("480px");
    for (let i = 0; i < 10; i += 1) fireEvent.keyDown(edge(), { key: "ArrowLeft", shiftKey: true });
    expect(edge()).toHaveAttribute("aria-valuenow", "320");
  });

  it("Ctrl+\\ and Hide panels hide the panel, and show it again", () => {
    mount();
    startEditing();
    fireEvent.click(tab("Deleted"));
    expect(panel()).not.toBeNull();
    fireEvent.keyDown(document, { key: "\\", code: "Backslash", ctrlKey: true });
    expect(panel()).toBeNull();
    expect(screen.getByRole("button", { name: "Hide Panels" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(document, { key: "\\", code: "Backslash", metaKey: true });
    expect(panel()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hide Panels" }));
    expect(panel()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hide Panels" }));
    // The tab it was on comes back.
    expect(tab("Deleted")).toHaveAttribute("aria-selected", "true");
  });
});

describe("the zoom control", () => {
  it("Fit width by default; 100%, − and + step by 10% between 50% and 150%; Ctrl+0 returns to Fit", () => {
    mount();
    startEditing();
    const zoom = screen.getByRole("group", { name: "Zoom" });
    expect(within(zoom).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(zoom).getByRole("button", { name: "100%" }));
    expect(level()).toHaveTextContent("100%");
    fireEvent.click(within(zoom).getByRole("button", { name: "Zoom Out" }));
    expect(level()).toHaveTextContent("90%");
    for (let i = 0; i < 8; i += 1) fireEvent.click(within(zoom).getByRole("button", { name: "Zoom in" }));
    expect(level()).toHaveTextContent("150%");
    expect(within(zoom).getByRole("button", { name: "Zoom in" })).toBeDisabled();
    expect(document.documentElement.style.getPropertyValue("--page-zoom")).toBe("1.5");
    fireEvent.keyDown(document, { key: "0", code: "Digit0", ctrlKey: true });
    expect(within(zoom).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
  });

  it("Ctrl+scroll zooms in and out", () => {
    mount();
    startEditing();
    fireEvent.click(screen.getByRole("button", { name: "100%" }));
    act(() => {
      window.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, cancelable: true }));
    });
    expect(level()).toHaveTextContent("110%");
    act(() => {
      window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, metaKey: true, cancelable: true }));
    });
    expect(level()).toHaveTextContent("100%");
    // A plain scroll scrolls.
    act(() => {
      window.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, cancelable: true }));
    });
    expect(level()).toHaveTextContent("100%");
  });
});

describe("the editor opens in its default view", () => {
  it("forgets a floated panel, its tab, zoom and width when the editor closes", () => {
    mount();
    startEditing();
    // Within the session these all work.
    fireEvent.keyDown(edge(), { key: "ArrowRight", shiftKey: true });
    expect(edge()).toHaveAttribute("aria-valuenow", "408");
    const zoom = () => screen.getByRole("group", { name: "Zoom" });
    fireEvent.click(within(zoom()).getByRole("button", { name: "100%" }));
    fireEvent.click(within(zoom()).getByRole("button", { name: "Zoom Out" }));
    fireEvent.click(within(zoom()).getByRole("button", { name: "Zoom Out" }));
    fireEvent.click(within(zoom()).getByRole("button", { name: "Zoom Out" }));
    expect(level()).toHaveTextContent("70%");
    fireEvent.pointerDown(screen.getByRole("group", { name: "Test heading" }));
    fireEvent.click(tab("Grid"));
    fireEvent.click(screen.getByRole("button", { name: "Float Editor Panel" }));
    expect(panel()).toHaveAttribute("data-mode", "floating");

    cancel();
    startEditing();
    expect(edge()).toHaveAttribute("aria-valuenow", "360");
    expect(within(zoom()).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
    expect(tab("Inspector")).toHaveAttribute("aria-selected", "true");
    expect(document.querySelector('[data-selected="true"]')).toBeNull();
    expect(panel()).toHaveAttribute("data-mode", "docked");
    expect(localStorage.getItem(OLD_PREFS)).toBeNull();
  });

  it("ignores and removes the layout an earlier version stored", () => {
    localStorage.setItem(OLD_PREFS, JSON.stringify({ dockWidth: 480, zoom: 50, inspector: "floating", panel: "words" }));
    localStorage.setItem("flowbase.editor-prefs.38000000-0000-4000-8000-000000000002", JSON.stringify({ zoom: 75 }));
    mount();
    expect(Object.keys(localStorage).filter((key) => key.startsWith("flowbase.editor-prefs."))).toEqual([]);
    startEditing();
    expect(edge()).toHaveAttribute("aria-valuenow", "360");
    expect(within(screen.getByRole("group", { name: "Zoom" })).getByRole("button", { name: "Fit Width" })).toHaveAttribute("aria-pressed", "true");
    expect(tab("Inspector")).toHaveAttribute("aria-selected", "true");
  });
});

describe("the page scale", () => {
  it("scales only what is inside the zoomed page while editing", () => {
    const page = document.createElement("div");
    page.className = "page-zoom";
    const inside = document.createElement("span");
    page.append(inside);
    const outside = document.createElement("span");
    document.body.append(page, outside);
    setPageZoom(0.75);
    expect(screenScale(inside)).toBe(1);
    document.body.classList.add("workspace-editing");
    expect(screenScale(inside)).toBe(0.75);
    expect(screenScale(outside)).toBe(1);
    setPageZoom(1);
    page.remove();
    outside.remove();
  });
});
