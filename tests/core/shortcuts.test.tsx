import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyShortcuts, pressOf, SEQUENCE_MS, shortcutReader, useShortcutHandler } from "../../src/app/shortcuts";
import { focusBar, pressSave, pressShortcut, topDialog } from "../../src/app/shortcut-press";
import { Button } from "../../src/components/ui/button";
import { keysText, shortcutIds, shortcutKeys, shortcuts, type ShortcutId } from "../../shared/shortcuts";
import { allowedShortcuts, badShortcut, keyProblem, shortcutsUsing, withShortcut } from "../../shared/shortcut-rules";

const onDevice = (platform: string) => vi.spyOn(window.navigator, "platform", "get").mockReturnValue(platform);
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  act(() => applyShortcuts({}));
  document.body.innerHTML = "";
});

// The app's handler with every action written down in place of done.
function listen() {
  const ran: ShortcutId[] = [];
  function Handler() {
    useShortcutHandler((id) => ran.push(id));
    return null;
  }
  render(<Handler />);
  return ran;
}
// The keys of a shortcut as a person presses them.
function press(keys: string, target: Element = document.body, mod: "ctrlKey" | "metaKey" = "ctrlKey") {
  return keys.split(" ").map((one) => {
    const parts = one.split("+").filter(Boolean);
    const key = parts.at(-1) ?? "+";
    const shift = parts.includes("shift") || key === "?";
    return fireEvent.keyDown(target, { key: shift ? key.toUpperCase() : key, shiftKey: shift, [mod]: parts.includes("mod") });
  });
}

describe("the list", () => {
  it("has no two actions on the same keys, and only keys a person could choose", () => {
    for (const id of shortcutIds) expect(shortcutsUsing(shortcuts[id].keys, id, {}), id).toEqual([]);
    for (const id of shortcutIds.filter((id) => !shortcuts[id].fixed)) expect(keyProblem(shortcuts[id].keys), id).toBeNull();
  });

  it("names keys as each device does", () => {
    expect(keysText("mod+k", "windows")).toBe("Ctrl+K");
    expect(keysText("mod+k", "mac")).toBe("⌘K");
    expect(keysText("mod+shift+x", "windows")).toBe("Ctrl+Shift+X");
    expect(keysText("mod+shift+x", "mac")).toBe("Shift+⌘X");
    expect(keysText("shift+n", "mac")).toBe("Shift+N");
    expect(keysText("g d", "windows")).toBe("G then D");
    expect(keysText("?", "mac")).toBe("?");
  });
});

describe("pressing keys", () => {
  it.each([["Win32", "ctrlKey"], ["MacIntel", "metaKey"]] as const)("runs every action on %s", (platform, mod) => {
    onDevice(platform);
    const ran = listen();
    const ids = shortcutIds.filter((id) => !shortcuts[id].fixed);
    for (const id of ids) press(shortcuts[id].keys, document.body, mod);
    expect(ran).toEqual(ids);
  });

  it("leaves Ctrl alone on a Mac and the Windows key alone on Windows", () => {
    const event = { key: "k", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(pressOf({ ...event, ctrlKey: true }, "mac")).toBeNull();
    expect(pressOf({ ...event, metaKey: true }, "windows")).toBeNull();
    expect(pressOf({ ...event, altKey: true }, "windows")).toBeNull();
    expect(pressOf({ ...event, key: "K" }, "windows")).toBe("k");
  });

  it("only types in a field, an editor or a list's search box", () => {
    const ran = listen();
    document.body.insertAdjacentHTML("beforeend", `<input id="a"><textarea id="b"></textarea><div contenteditable="true"><p id="c">x</p></div>
      <input id="d" role="combobox"><div role="listbox"><div id="e" tabindex="0"></div></div>`);
    for (const id of ["a", "b", "c", "d", "e"]) for (const keys of ["n", "g d", "shift+n", "?", "e"])
      expect(press(keys, document.getElementById(id)!), `${keys} in ${id}`).not.toContain(false);
    expect(ran).toEqual([]);
    // Keys with Ctrl work there, and a checkbox isn't typed in.
    press("mod+s", document.getElementById("a")!);
    document.body.insertAdjacentHTML("beforeend", `<input id="f" type="checkbox">`);
    press("n", document.getElementById("f")!);
    expect(ran).toEqual(["save", "new-task"]);
  });

  it("leaves a text editor its own Ctrl+B", () => {
    const ran = listen();
    document.body.insertAdjacentHTML("beforeend", `<div contenteditable="true"><p id="text">x</p></div>`);
    press("mod+b", document.getElementById("text")!);
    expect(ran).toEqual([]);
    press("mod+b");
    expect(ran).toEqual(["sidebar"]);
  });

  it("does nothing with a key something else took, or one held down", () => {
    const ran = listen();
    document.body.addEventListener("keydown", (event) => event.preventDefault(), { once: true });
    press("n");
    fireEvent.keyDown(document.body, { key: "n", repeat: true });
    expect(ran).toEqual([]);
  });

  it("waits a moment for a sequence's second key", () => {
    let now = 0;
    const read = shortcutReader(() => shortcutKeys({}), () => now);
    const key = (name: string) => read({ key: name, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, target: document.body, defaultPrevented: false, repeat: false, isComposing: false });
    expect([key("g"), key("t")]).toEqual([null, "go-tasks"]);
    key("g");
    now += SEQUENCE_MS + 1;
    expect(key("t")).toBeNull();
    // Another key in between ends it, and works as itself.
    expect([key("g"), key("n"), key("t")]).toEqual([null, "new-task", null]);
  });

  it("stops the browser's own Save page and the like", () => {
    listen();
    expect(press("mod+s")).toEqual([false]);
    expect(press("mod+p")).toEqual([true]);
  });
});

describe("the buttons they press", () => {
  it("shows the keys in the tooltip, and follows a change", () => {
    onDevice("Win32");
    render(<><Button shortcut="new-task">New Task</Button><Button shortcut="save" title="Save the event">Save</Button><Button title="Plain">Other</Button></>);
    expect(screen.getByRole("button", { name: "New Task" }).title).toBe("New Task (N)");
    expect(screen.getByRole("button", { name: "Save" }).title).toBe("Save the event (Ctrl+S)");
    expect(screen.getByRole("button", { name: "Other" }).title).toBe("Plain");
    act(() => applyShortcuts({ "new-task": "t", save: null }));
    expect(screen.getByRole("button", { name: "New Task" }).title).toBe("New Task (T)");
    expect(screen.getByRole("button", { name: "Save" }).title).toBe("Save the event");
  });

  it("presses the first that can be pressed, and nothing without one", () => {
    const edit = vi.fn();
    render(<><Button shortcut="edit-record" disabled onClick={edit}>One</Button></>);
    expect(pressShortcut("edit-record")).toBe(false);
    render(<Button shortcut="edit-record" onClick={edit}>Two</Button>);
    expect(pressShortcut("edit-record")).toBe(true);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("saves what is open: the only form, the one the person is in, or the dialog on top", () => {
    vi.useFakeTimers();
    const saved: string[] = [];
    const save = () => {
      pressSave();
      vi.runAllTimers();
      return saved.splice(0);
    };
    const form = (name: string) => (
      <form aria-label={name} onSubmit={(event) => { event.preventDefault(); saved.push(name); }}>
        <input aria-label={`${name} field`} /><Button type="submit" shortcut="save">Save</Button>
      </form>
    );
    expect(save()).toEqual([]);
    const page = render(form("one"));
    expect(save()).toEqual(["one"]);
    page.rerender(<>{form("one")}{form("two")}</>);
    expect(save()).toEqual([]);
    const field = screen.getByLabelText("two field");
    field.focus();
    expect(save()).toEqual(["two"]);
    // The person goes on where they were.
    expect(document.activeElement).toBe(field);
    render(<div role="dialog" data-state="open"><form onSubmit={(event) => { event.preventDefault(); saved.push("dialog"); }}><button type="submit">Add</button></form></div>);
    expect(topDialog()).not.toBeNull();
    expect(save()).toEqual(["dialog"]);
  });

  it("puts the keyboard on the action bar's button Tab would reach, also before the bar was ever used", () => {
    document.body.insertAdjacentHTML("beforeend", `<div data-action-bar=""><button data-bar-button="" id="one"></button><button data-bar-button="" id="two"></button></div>`);
    focusBar();
    expect(document.activeElement?.id).toBe("one");
    document.getElementById("one")!.tabIndex = -1;
    focusBar();
    expect(document.activeElement?.id).toBe("two");
  });

  it("saves with what leaving the field sets", () => {
    vi.useFakeTimers();
    const order: string[] = [];
    render(<><input aria-label="Field" onBlur={() => order.push("left")} /><Button shortcut="save" onClick={() => order.push("saved")}>Save</Button></>);
    screen.getByLabelText("Field").focus();
    pressSave();
    vi.runAllTimers();
    expect(order).toEqual(["left", "saved"]);
  });
});

describe("a person's own keys", () => {
  it("replace the default, which then does nothing", () => {
    const ran = listen();
    act(() => applyShortcuts({ "new-task": "t" }));
    press("n");
    press("t");
    expect(ran).toEqual(["new-task"]);
  });

  it("finds who has the keys, a sequence's first key included", () => {
    expect(shortcutsUsing("shift+n", "new-task", {})).toEqual(["new-lead"]);
    expect(shortcutsUsing("g", "new-task", {})).toEqual(["go-dashboard", "go-leads", "go-events", "go-calendar", "go-tasks"]);
    expect(shortcutsUsing("g t", "new-task", {})).toEqual(["go-tasks"]);
    expect(shortcutsUsing("t", "new-task", {})).toEqual([]);
    expect(shortcutsUsing("n", "new-lead", { "new-task": "t" })).toEqual([]);
  });

  it("takes the keys from the action that had them", () => {
    const changes = withShortcut({}, "new-task", "shift+n");
    expect(changes).toEqual({ "new-task": "shift+n", "new-lead": null });
    // Back on its default, an action isn't changed any more.
    expect(withShortcut(changes, "new-task", "n")).toEqual({ "new-lead": null });
    expect(withShortcut({}, "save", null)).toEqual({ save: null });
  });

  it("refuses the browser's keys and those no shortcut can have", () => {
    for (const keys of ["mod+t", "mod+w", "mod+n", "mod+r", "mod+l", "mod+c", "mod+v", "mod+shift+t"]) expect(keyProblem(keys), keys).toBe("browser");
    for (const keys of ["", "esc", "mod+", "a b c", "mod+k d", "g mod+k", "N"]) expect(keyProblem(keys), keys).toBe("unusable");
    for (const keys of ["t", "shift+t", "/", "g x", "mod+e", "mod+shift+x", "+"]) expect(keyProblem(keys), keys).toBeNull();
  });

  it("keeps out of the account what isn't allowed", () => {
    expect(badShortcut({ "new-task": "t", save: null })).toBeNull();
    expect(badShortcut({ "new-task": "mod+w" })).toBe("new-task");
    expect(badShortcut({ close: "x" })).toBe("close");
    expect(allowedShortcuts({ "new-task": "t", save: "mod+w", close: null, gone: "x" } as never)).toEqual({ "new-task": "t" });
  });
});
