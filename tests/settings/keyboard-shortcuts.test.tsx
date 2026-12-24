import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyShortcuts, useShortcuts } from "../../src/app/shortcuts";
import { shortcutsApi } from "../../src/app/shortcut-setting";
import { KeyboardShortcutsCard, SECOND_KEY_MS } from "../../src/features/settings/tabs/keyboard-shortcuts";
import type { ShortcutChanges } from "../../shared/shortcuts";

// Settings › Keyboard shortcuts: choosing keys, conflicts, refused keys, reset.
let save: ReturnType<typeof vi.spyOn>;
let saved: ShortcutChanges;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");
  save = vi.spyOn(shortcutsApi, "save").mockImplementation(async (shortcuts) => ({ shortcuts }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  act(() => applyShortcuts({}));
});

function Changes() {
  saved = useShortcuts().changes;
  return null;
}
const show = () => render(<><KeyboardShortcutsCard /><Changes /></>);
const change = (name: string, device = "Windows") => screen.getByRole("button", { name: new RegExp(`^Change ${name} \\(${device}\\)`) });
const key = (init: KeyboardEventInit) => fireEvent.keyDown(document.activeElement!, init);
const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(SECOND_KEY_MS)));
async function choose(name: string, ...presses: KeyboardEventInit[]) {
  fireEvent.click(change(name));
  for (const press of presses) key(press);
  await wait();
}

it("lists every action with both devices' keys, this one's first", () => {
  show();
  expect(screen.getAllByRole("columnheader").slice(0, 3).map((head) => head.textContent)).toEqual(["Action", "Windows", "Mac"]);
  expect(change("Search").textContent).toBe("Ctrl+K");
  expect(change("Search", "Mac").textContent).toBe("⌘K");
  expect(change("Go to Dashboard").textContent).toBe("G then D");
  // Esc closes a drawer or dialog whatever anyone chooses.
  expect(screen.queryByRole("button", { name: /^Change Close/ })).toBeNull();
});

it("records a key, two in a row, or Ctrl with a key, for both devices", async () => {
  show();
  await choose("New Task", { key: "t" });
  expect(saved).toEqual({ "new-task": "t" });
  expect(change("New Task", "Mac").textContent).toBe("T");
  await choose("New Lead", { key: "x" }, { key: "l" });
  expect(saved).toEqual({ "new-task": "t", "new-lead": "x l" });
  await choose("Search", { key: "e", ctrlKey: true });
  expect(change("Search", "Mac").textContent).toBe("⌘E");
  expect(save).toHaveBeenLastCalledWith({ "new-task": "t", "new-lead": "x l", search: "mod+e" });
});

it("Esc cancels and Backspace leaves none", async () => {
  show();
  await choose("New Task", { key: "Escape" });
  expect(save).not.toHaveBeenCalled();
  expect(change("New Task").textContent).toBe("N");
  await choose("New Task", { key: "Backspace" });
  expect(saved).toEqual({ "new-task": null });
  expect(change("New Task").textContent).toBe("None");
});

it("keeps the keys it waits for from the rest of the page", () => {
  const heard = vi.fn();
  document.addEventListener("keydown", heard);
  show();
  fireEvent.click(change("New Task"));
  key({ key: "Escape" });
  expect(heard).not.toHaveBeenCalled();
  document.removeEventListener("keydown", heard);
});

it("names the action that has the keys, and Replace takes them", async () => {
  show();
  await choose("New Task", { key: "N", shiftKey: true });
  const question = screen.getByRole("alert");
  expect(question.textContent).toContain("Shift+N is already used by New Lead.");
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("alert")).toBeNull();
  await choose("New Task", { key: "N", shiftKey: true });
  fireEvent.click(screen.getByRole("button", { name: "Replace" }));
  await wait();
  expect(saved).toEqual({ "new-task": "shift+n", "new-lead": null });
  expect(change("New Lead").textContent).toBe("None");
});

it("refuses the browser's keys with a message, and still waits for others", async () => {
  show();
  await choose("New Task", { key: "w", ctrlKey: true });
  expect(screen.getByRole("alert").textContent).toBe("Ctrl+W is used by the browser. Choose other keys.");
  key({ key: "F5" });
  expect(screen.getByRole("alert").textContent).toMatch(/^Those keys can't be a shortcut\./);
  expect(save).not.toHaveBeenCalled();
  key({ key: "t" });
  await wait();
  expect(saved).toEqual({ "new-task": "t" });
});

it("resets one action, asking when its keys are taken, or all of them", async () => {
  act(() => applyShortcuts({ "new-task": "t", "new-lead": "n", save: null }));
  show();
  fireEvent.click(screen.getByRole("button", { name: "Reset Save" }));
  await wait();
  expect(saved).toEqual({ "new-task": "t", "new-lead": "n" });
  fireEvent.click(screen.getByRole("button", { name: "Reset New Task" }));
  expect(screen.getByRole("alert").textContent).toContain("N is already used by New Lead.");
  fireEvent.click(screen.getByRole("button", { name: "Reset All" }));
  await wait();
  expect(saved).toEqual({});
  expect(save).toHaveBeenLastCalledWith({});
  expect((screen.getByRole("button", { name: "Reset All" }) as HTMLButtonElement).disabled).toBe(true);
});

it("puts the keys back when the save fails", async () => {
  save.mockRejectedValue(new Error("Couldn't save."));
  show();
  await choose("New Task", { key: "t" });
  expect(screen.getByRole("alert").textContent).toBe("Couldn't save.");
  expect(change("New Task").textContent).toBe("N");
});
