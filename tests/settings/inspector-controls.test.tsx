import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { SizePick, SpacingField, Stepper } from "../../src/app/live-edit/inspector-controls";
import type { BlockStyle } from "../../shared/layout";

it("steps integers by keyboard or buttons and clamps input to its bounds", async () => {
  function Harness() {
    const [value, setValue] = useState(2);
    return <Stepper label="Columns" value={value} min={1} max={3} onChange={setValue} />;
  }
  render(<Harness />);
  const user = userEvent.setup();
  await user.tab();
  expect(screen.getByRole("button", { name: "Decrease Columns" })).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("spinbutton", { name: "Columns" })).toHaveValue(1);
  expect(screen.getByRole("button", { name: "Decrease Columns" })).toBeDisabled();
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "999" } });
  expect(screen.getByRole("spinbutton")).toHaveValue(3);
  expect(screen.getByRole("button", { name: "Increase Columns" })).toBeDisabled();
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2.4" } });
  expect(screen.getByRole("spinbutton")).toHaveValue(2);
});

it("selects and clears a text size with the keyboard and supports exact values", async () => {
  const exact = vi.fn();
  function Harness() {
    const [value, setValue] = useState<BlockStyle["titleSize"]>();
    return <SizePick label="Size" value={value} onChange={setValue} exact={{ value: 16, onChange: exact }} />;
  }
  render(<Harness />);
  const user = userEvent.setup();
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "S" })).toHaveAttribute("aria-pressed", "true");
  await user.keyboard(" ");
  expect(screen.getByRole("button", { name: "S" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.change(screen.getByRole("spinbutton", { name: "Size Exact" }), { target: { value: "18" } });
  expect(exact).toHaveBeenLastCalledWith(18);
});

it("commits exact percentage sizes on Enter or blur, ignoring invalid and unchanged input", () => {
  const apply = vi.fn();
  render(<SizePick percent label="Width in This Row" value={2500} suffix="%" onApply={apply} />);
  const input = screen.getByRole("textbox", { name: "Width in This Row" });
  fireEvent.change(input, { target: { value: "12.34%" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(apply).toHaveBeenLastCalledWith(1234);
  apply.mockClear();
  for (const value of ["", "invalid", "25"]) {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  }
  expect(apply).not.toHaveBeenCalled();
});

it("commits a row height in whole px", () => {
  const apply = vi.fn();
  render(<SizePick percent px label="Row Height" value={360} suffix="px" onApply={apply} />);
  const input = screen.getByRole("textbox", { name: "Row Height" });
  expect(input).toHaveValue("360");
  fireEvent.change(input, { target: { value: "480 px" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(apply).toHaveBeenLastCalledWith(480);
});

it("starts custom spacing at the current look and restores quick actions without custom overrides", async () => {
  function Harness() {
    const [style, setStyle] = useState<BlockStyle>({ padding: "roomy" });
    return <SpacingField style={style} set={(patch) => setStyle({ ...style, ...patch })} />;
  }
  render(<Harness />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Custom" }));
  expect(screen.getByRole("spinbutton", { name: "Padding px" })).toHaveValue(28);
  await user.click(screen.getByRole("checkbox", { name: "Link Sides" }));
  fireEvent.change(screen.getByRole("spinbutton", { name: "Padding Left px" }), { target: { value: "12" } });
  expect(screen.getByRole("spinbutton", { name: "Padding Top px" })).toHaveValue(28);
  await user.click(screen.getByRole("button", { name: "Compact" }));
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.getByRole("button", { name: "Compact" })).toHaveAttribute("aria-pressed", "true");
});

it("keeps discrete row-count choices and their Default label", async () => {
  const change = vi.fn();
  render(<Stepper label="Rows Per Page Default" value={0} choices={[{ value: 0, label: "Default (25)" }, { value: 10, label: "10" }]} onChange={change} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Rows Per Page Default" }));
  await user.click(screen.getByRole("option", { name: "10" }));
  expect(change).toHaveBeenLastCalledWith(10);
});
