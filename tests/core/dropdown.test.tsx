import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Dropdown, type DropdownOption } from "../../src/components/ui/Dropdown";
import { peopleOptions } from "../../src/components/ui/people-picker";
import { StatusSelect } from "../../src/components/ui/status-pill";

// One shared dropdown in place of every native select.
function Fruit({ onChange = () => {} }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState("apple");
  return (
    <label>
      Fruit
      <Dropdown
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          onChange(event.target.value);
        }}
      >
        <option value="apple">Apple</option>
        <option value="banana">Banana</option>
        <option value="cherry" disabled>
          Cherry
        </option>
        <option value="date">Date</option>
      </Dropdown>
    </label>
  );
}

describe("Dropdown", () => {
  it("filters searchable multi-select options and keeps hidden selections from the keyboard", async () => {
    const user = userEvent.setup();
    function Searchable() {
      const [value, setValue] = useState<string[]>([]);
      return <Dropdown multiple checkboxes searchable aria-label="People" value={value} onValueChange={setValue}
        options={[{ value: "alex", label: "Alex" }, { value: "blair", label: "Blair" }, { value: "casey", label: "Casey" }]} />;
    }
    render(<Searchable />);
    const trigger = screen.getByRole("combobox", { name: "People" });
    await user.click(trigger);
    const search = screen.getByRole("searchbox", { name: "Search Options" });
    expect(search).toHaveFocus();
    await user.type(search, "BL");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Blair"]);
    await user.keyboard("{Enter}");
    expect(trigger).toHaveAttribute("data-value", "blair");
    await user.clear(search);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await user.keyboard("{ArrowDown}{Enter}{Escape}");
    expect(trigger).toHaveAttribute("data-value", "blair,casey");
    expect(trigger).toHaveFocus();
  });

  it("finds an option whatever the capitals and spaces typed", async () => {
    const user = userEvent.setup();
    render(<Dropdown searchable aria-label="Ingredient" value="" onValueChange={() => {}}
      options={[{ value: "saffron", label: "Saffron threads" }, { value: "salt", label: "Salt" }]} />);
    await user.click(screen.getByRole("combobox", { name: "Ingredient" }));
    await user.type(screen.getByRole("searchbox"), " SAFFRON  thr ");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Saffron threads"]);
  });

  it("shows only what the server found for the text typed, and Enter waits for that text's own answer", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn<(value: string) => void>();
    const offered = [{ value: "", label: "No event" }, { value: "fair", label: "Street fair" }];
    const list = (found: { text: string; options: DropdownOption[] } | null) => (
      <Dropdown searchable aria-label="Event" value="" options={offered} found={found} onQueryChange={() => {}} onValueChange={onPick} />
    );
    const { rerender } = render(list(null));
    const shown = () => screen.queryAllByRole("option").map((option) => option.textContent);
    await user.click(screen.getByRole("combobox", { name: "Event" }));
    expect(shown()).toEqual(["No event", "Street fair"]);
    await user.type(screen.getByRole("searchbox"), "birch");
    expect(shown()).toEqual([]);
    // Found by something the option's text doesn't say; its first choice can't be picked.
    const birch = { text: "birch", options: [{ value: "taken", label: "Brunch", disabled: true }, { value: "gala", label: "Gala" }, { value: "ball", label: "Ball" }] };
    rerender(list(birch));
    expect(shown()).toEqual(["Brunch", "Gala", "Ball"]);
    await user.hover(screen.getByRole("option", { name: "Ball" }));
    await user.clear(screen.getByRole("searchbox"));
    expect(shown()).toEqual(["No event", "Street fair"]);
    await user.type(screen.getByRole("searchbox"), "har");
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([]);
    expect(onPick).not.toHaveBeenCalled();
    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "birch{Enter}");
    expect(onPick).toHaveBeenCalledExactlyOnceWith("gala");
  });

  it("focuses the search box once the list shows, and Tab moves on from the trigger", async () => {
    const user = userEvent.setup();
    render(<>
      <Dropdown searchable aria-label="Type" value="" options={[{ value: "a", label: "Alpha" }]} />
      <button type="button">Next</button>
    </>);
    // A browser gives no focus to a hidden box; jsdom does, so it is looked at here.
    const focus = HTMLElement.prototype.focus;
    const hidden: boolean[] = [];
    const spy = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
      const list = this.closest<HTMLElement>(".fb-select-list");
      if (list) hidden.push(list.style.visibility === "hidden");
      focus.call(this);
    });
    try {
      await user.tab();
      await user.keyboard("{Enter}");
      expect(hidden).toEqual([false]);
      expect(screen.getByRole("searchbox", { name: "Search Options" })).toHaveFocus();
    } finally {
      spy.mockRestore();
    }
    await user.tab();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toHaveFocus();
  });

  it("offers all active assignees but only active Admin accounts as managers", () => {
    const staff = [
      { id: "a", name: "Admin", active: true, hasAccount: true, role: "admin" as const },
      { id: "b", name: "Offline", active: true, hasAccount: false, role: null },
      { id: "c", name: "Staff", active: true, hasAccount: true, role: "staff" as const },
      { id: "d", name: "Former", active: false, hasAccount: true, role: "admin" as const },
    ];
    expect(peopleOptions(staff, "assignees").map((person) => person.id)).toEqual(["a", "b", "c"]);
    expect(peopleOptions(staff, "managers").map((person) => person.id)).toEqual(["a"]);
  });
  it("is a combobox button that opens a listbox of options with a check on the current one", async () => {
    const user = userEvent.setup();
    render(<Fruit />);
    const trigger = screen.getByRole("combobox", { name: "Fruit" });
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveTextContent("Apple");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("listbox");
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["Apple", "Banana", "Cherry", "Date"]);
    expect(within(list).getByRole("option", { name: "Apple" })).toHaveAttribute("aria-selected", "true");
    await user.click(within(list).getByRole("option", { name: "Banana" }));
    expect(trigger).toHaveTextContent("Banana");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("renders the list in a portal outside a scrolling container", async () => {
    const user = userEvent.setup();
    render(
      <div data-testid="scroller" style={{ overflow: "auto", height: 40 }}>
        <Fruit />
      </div>,
    );
    await user.click(screen.getByRole("combobox", { name: "Fruit" }));
    expect(screen.getByTestId("scroller")).not.toContainElement(screen.getByRole("listbox"));
  });

  it("works from the keyboard alone", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Fruit onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "Fruit" });
    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    const activeName = () => document.getElementById(trigger.getAttribute("aria-activedescendant") ?? "")?.textContent;
    expect(activeName()).toBe("Apple");
    await user.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Banana");
    // Disabled options are skipped.
    await user.keyboard("{ArrowDown}");
    expect(activeName()).toBe("Date");
    await user.keyboard("{Home}");
    expect(activeName()).toBe("Apple");
    await user.keyboard("{End}");
    expect(activeName()).toBe("Date");
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith("date");
    expect(trigger).toHaveFocus();
    // Type-ahead, then Space chooses.
    await user.keyboard("b");
    expect(activeName()).toBe("Banana");
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith("banana");
    // Esc closes without choosing and keeps focus on the trigger.
    await user.keyboard("{ArrowDown}{ArrowDown}{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent("Banana");
  });

  it("takes Esc before a surrounding dialog, so only the list closes", async () => {
    const user = userEvent.setup();
    const dialogEscape = vi.fn();
    document.addEventListener("keydown", (event) => event.key === "Escape" && dialogEscape(), { capture: true });
    render(<Fruit />);
    await user.click(screen.getByRole("combobox", { name: "Fruit" }));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(dialogEscape).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(dialogEscape).toHaveBeenCalledTimes(1);
  });

  it("closes on an outside click", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Fruit />
        <p>Elsewhere</p>
      </>,
    );
    await user.click(screen.getByRole("combobox", { name: "Fruit" }));
    await user.click(screen.getByText("Elsewhere"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("submits its value with a form under its name, and keeps an uncontrolled value", async () => {
    const user = userEvent.setup();
    let submitted: FormData | null = null;
    render(
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted = new FormData(event.currentTarget);
        }}
      >
        <Dropdown name="role" defaultValue="staff" aria-label="Role">
          <option value="admin">Admin</option>
          <option value="staff">Staff</option>
        </Dropdown>
        <button type="submit">Save</button>
      </form>,
    );
    await user.click(screen.getByRole("combobox", { name: "Role" }));
    await user.click(screen.getByRole("option", { name: "Admin" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(submitted!.get("role")).toBe("admin");
  });

  it("keeps a multiple list open and toggles values", async () => {
    const user = userEvent.setup();
    function People() {
      const [ids, setIds] = useState<string[]>([]);
      return (
        <Dropdown multiple aria-label="People" value={ids} onChange={(e) => setIds([...e.target.selectedOptions].map((o) => o.value))}>
          <option value="a">Ann</option>
          <option value="b">Bo</option>
        </Dropdown>
      );
    }
    render(<People />);
    const trigger = screen.getByRole("combobox", { name: "People" });
    await user.click(trigger);
    await user.click(screen.getByRole("option", { name: "Ann" }));
    await user.click(screen.getByRole("option", { name: "Bo" }));
    expect(screen.getByRole("listbox")).toHaveAttribute("aria-multiselectable", "true");
    expect(trigger).toHaveTextContent("Ann, Bo");
    await user.click(screen.getByRole("option", { name: "Ann" }));
    expect(trigger).toHaveTextContent("Bo");
  });

  // A multiple-choice filter with a rounded-square checkbox on each
  // option's left and a summary on the trigger.
  it("draws a checkbox before each option and a summary on the trigger when asked", async () => {
    const user = userEvent.setup();
    function Layers() {
      const [on, setOn] = useState<string[]>(["holds"]);
      return (
        <Dropdown multiple checkboxes aria-label="Layers" value={on} summary={`Show: ${on.length} Layers`} onValueChange={setOn}>
          <option value="production">Production Tasks</option>
          <option value="holds">Tentative holds</option>
        </Dropdown>
      );
    }
    render(<Layers />);
    const trigger = screen.getByRole("combobox", { name: "Layers" });
    expect(trigger).toHaveTextContent("Show: 1 Layers");
    await user.click(trigger);
    const holds = screen.getByRole("option", { name: "Tentative holds" });
    const production = screen.getByRole("option", { name: "Production Tasks" });
    // The box comes first, checked for a chosen option, and there's no trailing check mark.
    expect(holds.firstElementChild).toHaveClass("fb-select-option__box", "is-checked");
    expect(production.firstElementChild).toHaveClass("fb-select-option__box");
    expect(production.firstElementChild).not.toHaveClass("is-checked");
    expect(holds.querySelector(".fb-select-option__check")).toBeNull();
    await user.click(production);
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    expect(production).toHaveAttribute("aria-selected", "true");
    expect(production.firstElementChild).toHaveClass("is-checked");
    expect(trigger).toHaveTextContent("Show: 2 Layers");
  });

  it("keeps the trailing check mark and no box without checkboxes", async () => {
    const user = userEvent.setup();
    render(<Fruit />);
    await user.click(screen.getByRole("combobox", { name: "Fruit" }));
    const apple = screen.getByRole("option", { name: "Apple" });
    expect(apple.querySelector(".fb-select-option__box")).toBeNull();
    expect(apple.querySelector(".fb-select-option__check")).not.toBeNull();
  });

  it("shows <optgroup> labels as headings over their options", async () => {
    const user = userEvent.setup();
    render(
      <Dropdown aria-label="Subcategory" defaultValue="">
        <option value="">All subcategories</option>
        <optgroup label="Liquor">
          <option>Vodka</option>
          <option>Gin</option>
        </optgroup>
        <optgroup label="Wine">
          <option>White</option>
        </optgroup>
      </Dropdown>,
    );
    await user.click(screen.getByRole("combobox", { name: "Subcategory" }));
    const liquor = screen.getByRole("group", { name: "Liquor" });
    expect(within(liquor).getAllByRole("option").map((o) => o.textContent)).toEqual(["Vodka", "Gin"]);
    expect(within(screen.getByRole("group", { name: "Wine" })).getByRole("option", { name: "White" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(screen.getByRole("combobox", { name: "Subcategory" })).toHaveAttribute("data-value", "Gin");
  });

  it("shows status options as their colored pills", async () => {
    const user = userEvent.setup();
    render(<StatusSelect label="Lead Status" value="pitching" onChange={() => {}} />);
    const trigger = screen.getByRole("combobox", { name: "Lead Status" });
    expect(trigger.querySelector(".status-pill--pitching")).toHaveTextContent("Pitching");
    await user.click(trigger);
    const closing = screen.getByRole("option", { name: "Closing" });
    expect(closing.querySelector(".status-pill.status-pill--closing")).not.toBeNull();
  });

  it("offers an Add box only when creatable, and selects the created option", async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn(async (name: string) => `id-${name}`);
    function Categories({ creatable }: { creatable: boolean }) {
      const [options, setOptions] = useState([{ value: "", label: "None" }]);
      const [value, setValue] = useState("");
      return (
        <Dropdown
          aria-label="Category"
          value={value}
          options={options}
          onValueChange={setValue}
          creatable={
            creatable
              ? {
                  onCreate: async (name) => {
                    const id = await onCreate(name);
                    setOptions((list) => [...list, { value: id, label: name }]);
                    return id;
                  },
                }
              : undefined
          }
        />
      );
    }
    const { unmount } = render(<Categories creatable={false} />);
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    expect(screen.queryByRole("textbox", { name: "Add Option" })).not.toBeInTheDocument();
    unmount();
    render(<Categories creatable />);
    await user.click(screen.getByRole("combobox", { name: "Category" }));
    await user.type(screen.getByRole("textbox", { name: "Add Option" }), "Furniture{Enter}");
    expect(onCreate).toHaveBeenCalledWith("Furniture");
    expect(screen.getByRole("combobox", { name: "Category" })).toHaveTextContent("Furniture");
  });

  it("checks what a menu that adds things has added, and says what a typed name is", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const options = [{ value: "a", label: "Apple", checked: true, disabled: true }, { value: "b", label: "Pear" }];
    render(<Dropdown aria-label="Add Fruit" value="" options={options} onValueChange={onValueChange}
      creatable={{ heading: "Another Fruit", onCreate: (name) => { if (name === "Apple") throw new Error("Already here."); return name; } }} />);
    await user.click(screen.getByRole("combobox", { name: "Add Fruit" }));
    expect(screen.getByRole("option", { name: "Apple" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: "Apple" }).querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("option", { name: "Pear" })).toHaveAttribute("aria-selected", "false");
    await user.click(screen.getByRole("option", { name: "Apple" }));
    expect(onValueChange).not.toHaveBeenCalled();
    // Tab goes on from the options to the box.
    await user.keyboard("{Tab}Apple{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Already here.");
    const box = screen.getByRole("textbox", { name: "Another Fruit" });
    expect(box).toHaveFocus();
    await user.clear(box);
    await user.type(box, "Plum{Enter}");
    expect(onValueChange.mock.calls).toEqual([["Plum"]]);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("passes axe checks closed and open", async () => {
    const user = userEvent.setup();
    const { container } = render(<Fruit />);
    const rules = { "color-contrast": { enabled: false }, region: { enabled: false } };
    const closed = await axe.run(container, { rules });
    expect(closed.violations).toEqual([]);
    await user.click(screen.getByRole("combobox", { name: "Fruit" }));
    const open = await axe.run(document.body, { rules });
    expect(open.violations).toEqual([]);
  });
});

// No screen renders a browser-default dropdown. The lint rule catches the
// same thing in the editor; this keeps it true if the rule is ever bypassed.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(tsx|ts)$/.test(name) ? [path] : [];
  });
}
it("has no native select anywhere in src", () => {
  const offenders = sourceFiles(join(process.cwd(), "src")).filter((path) => /<select[\s>]/.test(readFileSync(path, "utf8")));
  expect(offenders).toEqual([]);
});
