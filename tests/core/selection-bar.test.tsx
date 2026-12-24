import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Download, MapPin, Truck } from "lucide-react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { DetailDrawer, SelectionAction, SelectionBar, SelectionDropdown, SelectionMenu } from "../../src/components/shared";

// The floating selection bar: its count, action slots, keyboard and what a
// screen reader hears.
const places = [{ value: "a", label: "Main Kitchen" }, { value: "b", label: "Warehouse B" }];

function Harness({ start = 0, onDownload = () => {}, onMove = () => {}, onDelete }: {
  start?: number; onDownload?: () => void; onMove?: (place: string) => void; onDelete?: () => void;
}) {
  const [count, setCount] = useState(start);
  return <>
    <button type="button" onClick={() => setCount(count + 1)}>Pick</button>
    <SelectionBar count={count} label="Selected things" onClear={() => setCount(0)} onDelete={onDelete}>
      <SelectionAction icon={Download} onClick={onDownload}>Download</SelectionAction>
      <SelectionDropdown icon={MapPin} label="Change Location" options={places} onChoose={onMove} />
      <SelectionMenu icon={Truck} label="Set Vendor" name="Set vendor">
        {(close) => <><input aria-label="Vendor" data-autofocus="" /><button type="button" onClick={close}>Done</button></>}
      </SelectionMenu>
    </SelectionBar>
  </>;
}
const bar = () => screen.getByRole("toolbar", { name: "Selected things" });
const announced = () => document.querySelector("[aria-live='polite']")!;

it("shows the count, the actions, Delete and Clear Selection in that order, and goes when cleared", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  render(<Harness onDownload={onDownload} onDelete={() => {}} />);
  expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Pick" }));
  expect(bar()).toHaveTextContent(/^1 Selected/);
  const controls = [...bar().querySelectorAll("button")];
  expect(controls.map((button) => button.textContent)).toEqual(["Download", "Change Location", "Set Vendor", "Delete", "Clear Selection"]);
  // Each has its name whether its label shows or not.
  expect(within(bar()).getByRole("combobox", { name: "Change Location" })).toBe(controls[1]);
  await user.click(within(bar()).getByRole("button", { name: "Download" }));
  expect(onDownload).toHaveBeenCalledOnce();
  await user.click(within(bar()).getByRole("button", { name: "Clear Selection" }));
  expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
});

it("offers no Delete where the screen has none", () => {
  render(<Harness start={2} />);
  expect(within(bar()).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
});

it("announces the count each time it changes, from a region that is there before the first pick", async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const region = announced();
  expect(region).toBeEmptyDOMElement();
  await user.click(screen.getByRole("button", { name: "Pick" }));
  expect(region).toHaveTextContent("1 selected");
  await user.click(screen.getByRole("button", { name: "Pick" }));
  expect(region).toHaveTextContent("2 selected");
  await user.click(screen.getByRole("button", { name: "Clear Selection" }));
  expect(region).toHaveTextContent("0 selected");
});

it("moves between its buttons with the arrow keys and clears with Escape, but not from an open menu", async () => {
  const user = userEvent.setup();
  const onMove = vi.fn();
  render(<Harness start={1} onMove={onMove} />);
  within(bar()).getByRole("button", { name: "Download" }).focus();
  await user.keyboard("{ArrowRight}");
  const location = within(bar()).getByRole("combobox", { name: "Change Location" });
  expect(location).toHaveFocus();
  await user.keyboard("{Enter}{ArrowDown}{Enter}");
  expect(onMove).toHaveBeenCalledWith("b");
  await user.keyboard("{Enter}");
  expect(screen.getByRole("listbox")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(bar()).toBeInTheDocument();

  await user.keyboard("{ArrowRight}{Enter}");
  expect(screen.getByRole("dialog", { name: "Set vendor" })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Vendor" })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(bar()).toBeInTheDocument();
  expect(within(bar()).getByRole("button", { name: "Set Vendor" })).toHaveFocus();

  await user.keyboard("{End}{Escape}");
  expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
});

it("passes over a disabled button with the arrow keys", async () => {
  const user = userEvent.setup();
  render(
    <SelectionBar count={1} label="Selected things" onClear={() => {}}>
      <SelectionAction icon={Download} disabled>Download</SelectionAction>
      <SelectionAction icon={Truck}>Set Vendor</SelectionAction>
    </SelectionBar>,
  );
  // Tab enters at the first one that can be pressed.
  await user.tab();
  expect(within(bar()).getByRole("button", { name: "Set Vendor" })).toHaveFocus();
  await user.keyboard("{ArrowLeft}");
  expect(within(bar()).getByRole("button", { name: "Clear Selection" })).toHaveFocus();
  await user.keyboard("{ArrowRight}");
  expect(within(bar()).getByRole("button", { name: "Set Vendor" })).toHaveFocus();
});

it("is part of the dialog its table is in, so it can be used there", async () => {
  const user = userEvent.setup();
  const onDownload = vi.fn();
  render(<div className="app-shell"><DetailDrawer open onClose={() => {}} title="Add Items"><Harness onDownload={onDownload} /></DetailDrawer></div>);
  const dialog = screen.getByRole("dialog", { name: "Add Items" });
  await user.click(within(dialog).getByRole("button", { name: "Pick" }));
  await user.click(within(within(dialog).getByRole("toolbar", { name: "Selected things" })).getByRole("button", { name: "Download" }));
  expect(onDownload).toHaveBeenCalledOnce();
});

it("shows icons with their names kept when the labels don't fit", () => {
  // jsdom has no layout: a bar 300px wide whose last button ends at 420px.
  const measured = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const right = this.getAttribute("role") === "toolbar" ? 300 : this.textContent === "Clear Selection" ? 420 : 0;
    return Object.assign(measured.call(this), { right });
  };
  document.head.insertAdjacentHTML("beforeend", "<style id='pill'>.selection-bar { padding-right: 4px; }</style>");
  try {
    render(<Harness start={1} />);
    expect(bar()).toHaveAttribute("data-compact");
  } finally {
    Element.prototype.getBoundingClientRect = measured;
    document.getElementById("pill")!.remove();
  }
  expect(bar()).toHaveTextContent(/^1 Selected/);
  expect(within(bar()).getByRole("button", { name: "Download" })).toBeInTheDocument();
  expect(within(bar()).getByRole("button", { name: "Clear Selection" })).toBeInTheDocument();
});
