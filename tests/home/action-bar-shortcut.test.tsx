import { useRef, useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestAuth } from "../auth-provider";
import { applyShortcuts, useShortcutHandler } from "../../src/app/shortcuts";
import { toggleBar } from "../../src/app/shortcut-press";
import { useBarShortcut } from "../../src/components/shared/bar-shortcut";
import { ActionBar } from "../../src/features/home/action-bar";

// The quick actions shortcut on the action bar: it opens and closes the bar,
// takes what the bar has open with it, and gives the keyboard back.

const bar = () => screen.queryByRole("toolbar", { name: "Quick Actions" });
const icon = () => screen.getByRole("button", { name: /^Open the Actions bar/ });
const first = () => document.querySelector<HTMLElement>("[data-bar-button]")!;
const notes = () => screen.getByRole("textbox", { name: "Notes" }) as HTMLTextAreaElement;
const press = (more: KeyboardEventInit = {}) => act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "j", ctrlKey: true, ...more }); });

function Page() {
  useShortcutHandler((id) => { if (id === "quick-actions") toggleBar(); });
  return <><label>Notes<textarea defaultValue={"Buy ice\nPack linens"} /></label><ActionBar /></>;
}
const mount = () => render(<TestAuth><MemoryRouter><Page /></MemoryRouter></TestAuth>);

beforeEach(() => {
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");
  vi.mocked(fetch).mockImplementation(async (input) => Response.json(String(input).includes("/api/tasks") ? { rows: [] } : null));
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  act(() => applyShortcuts({}));
});

describe("the quick actions shortcut", () => {
  it("opens the bar on its first button, and closes it with the cursor back in the field", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    notes().focus();
    notes().setSelectionRange(3, 3);
    await press();
    expect(first()).toHaveFocus();
    await press();
    expect(bar()).toBeNull();
    expect(notes()).toHaveFocus();
    expect(notes().selectionStart).toBe(3);
  });

  it("closes the bar from the page and leaves the keyboard there", async () => {
    mount();
    notes().focus();
    await press();
    expect(bar()).toBeNull();
    expect(notes()).toHaveFocus();
  });

  it("follows a person's own keys, and holding them down acts once", async () => {
    mount();
    act(() => applyShortcuts({ "quick-actions": "mod+e" }));
    await press();
    expect(bar()).not.toBeNull();
    await press({ key: "e" });
    expect(bar()).toBeNull();
    // The browser gets none of the repeats either.
    for (let i = 0; i < 3; i++) expect(fireEvent.keyDown(document.body, { key: "e", ctrlKey: true, repeat: true })).toBe(false);
    expect(bar()).toBeNull();
    await press({ key: "e" });
    expect(bar()).not.toBeNull();
  });

  it("closes an open menu with the bar, which opens again without it", async () => {
    mount();
    fireEvent.click(document.querySelector("[data-bar-slot='taskify-menu']")!, { detail: 1 });
    expect(await screen.findByRole("menu", { name: "Taskify" })).toBeInTheDocument();
    await press();
    expect(bar()).toBeNull();
    await press();
    expect(bar()).not.toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes the review list with the bar, and asks first about a changed row", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
    notes().focus();
    await press();
    notes().setSelectionRange(0, notes().value.length);
    const review = () => screen.queryByRole("dialog", { name: "Review Tasks" });
    const openList = async () => {
      notes().focus();
      notes().setSelectionRange(0, notes().value.length);
      fireEvent.click(document.querySelector("[data-bar-slot='taskify']")!, { detail: 1 });
      await waitFor(() => expect(review()).not.toBeNull());
    };
    await openList();
    await press();
    expect(review()).toBeNull();
    expect(bar()).toBeNull();
    await waitFor(() => expect(notes()).toHaveFocus());

    await press();
    await openList();
    fireEvent.click(screen.getAllByRole("checkbox")[0]);
    await press();
    const question = await screen.findByRole("alertdialog", { name: "Discard these tasks?" });
    // The keys again don't ask twice, and the list stays when it is kept.
    await press();
    fireEvent.click(screen.getByRole("button", { name: "Keep Editing" }));
    await waitFor(() => expect(question).not.toBeInTheDocument());
    expect(review()).not.toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await press();
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(review()).toBeNull());
    await waitFor(() => expect(icon()).toBeInTheDocument());
  });
});

describe("the keyboard's way back", () => {
  function Bar({ gone }: { gone: boolean }) {
    const host = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const { onFocus } = useBarShortcut(host, { open, holding: false, show: () => setOpen(true), hide: () => setOpen(false) });
    return (
      <>
        {!gone && <input aria-label="Field" />}
        <div ref={host} onFocus={onFocus}>
          {open ? <><button data-bar-button="" tabIndex={-1}>One</button><button data-bar-button="">Two</button></> : <button>Open</button>}
        </div>
      </>
    );
  }

  it("goes to the button Tab would reach, and to the bar's own button when the field is gone", async () => {
    const { rerender } = render(<Bar gone={false} />);
    screen.getByLabelText("Field").focus();
    await act(async () => toggleBar());
    expect(screen.getByRole("button", { name: "Two" })).toHaveFocus();
    rerender(<Bar gone />);
    await act(async () => toggleBar());
    expect(screen.getByRole("button", { name: "Open" })).toHaveFocus();
  });

  it("stays in a dialog that is open", async () => {
    render(<><div role="dialog" data-state="open"><input aria-label="Name" /></div><Bar gone={false} /></>);
    screen.getByLabelText("Name").focus();
    await act(async () => toggleBar());
    expect(screen.getByRole("button", { name: "Two" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    await act(async () => toggleBar());
    expect(screen.getByLabelText("Name")).toHaveFocus();
  });
});
