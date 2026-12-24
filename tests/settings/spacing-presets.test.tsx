import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { spacingPresetOf, spacingPresets, spacingPresetStyle, styleSchema, type BlockStyle } from "../../shared/layout";
import { SpacingField } from "../../src/app/live-edit/inspector-controls";
import { cleanStyle } from "../../src/app/live-edit/layout-style";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";
import { fillStyle, pageFillDefault } from "../../src/app/live-edit/grid-layout";

// Spacing you can see, Compact / Fit / Spacious quick actions and
// Settings cards that stop padding out with empty space.

const even = (px: number) => ({ top: px, right: px, bottom: px, left: px });

describe("spacing quick actions", () => {
  it("Compact and Spacious set margin / padding to 4/8 and 16/24 px; Fit is no spacing of its own", () => {
    expect(spacingPresets).toEqual({ compact: { margin: 4, padding: 8 }, fit: { margin: 0, padding: 20 }, spacious: { margin: 16, padding: 24 } });
    for (const preset of ["compact", "spacious"] as const) {
      const style = cleanStyle(spacingPresetStyle(preset));
      expect(style).toEqual({ paddingPx: even(spacingPresets[preset].padding), margin: even(spacingPresets[preset].margin) });
      expect(spacingPresetOf(style)).toBe(preset);
    }
    // Fit: the card's own spacing, like the page's built-in cards.
    expect(cleanStyle(spacingPresetStyle("fit"))).toBeUndefined();
    expect(cleanStyle({ ...cleanStyle(spacingPresetStyle("compact")), ...spacingPresetStyle("fit") })).toBeUndefined();
    expect(spacingPresetOf(undefined)).toBe("fit");
    // A organizer saved at the old Fit (8/14) keeps its look, as Custom.
    expect(spacingPresetOf({ paddingPx: even(14), margin: even(8) })).toBe("custom");
  });

  it("Custom with sides unlinked saves four values", () => {
    const seen: (BlockStyle | undefined)[] = [];
    function Harness() {
      const [style, setStyle] = useState<BlockStyle | undefined>(cleanStyle(spacingPresetStyle("fit")));
      return <SpacingField style={style} set={(patch) => { const next = cleanStyle({ ...style, ...patch }); seen.push(next); setStyle(next); }} />;
    }
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Link Sides" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Padding Left px" }), { target: { value: "30" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Margin Top px" }), { target: { value: "2" } });
    const saved = styleSchema.parse(seen.at(-1));
    expect(saved.paddingPx).toEqual({ top: 20, right: 20, bottom: 20, left: 30 });
    expect(saved.margin).toEqual({ top: 2, right: 0, bottom: 0, left: 0 });
    expect(spacingPresetOf(saved)).toBe("custom");
    expect(screen.getByRole("button", { name: "Custom" })).toHaveAttribute("aria-pressed", "true");
  });

  it("asks for the overlay while the pointer is over it and on each step", () => {
    const reveal = vi.fn();
    function Harness() {
      const [style, setStyle] = useState<BlockStyle | undefined>(undefined);
      return <SpacingField style={style} onReveal={reveal} set={(patch) => setStyle(cleanStyle({ ...style, ...patch }))} />;
    }
    render(<Harness />);
    const field = screen.getByRole("group", { name: "Spacing" });
    fireEvent.pointerEnter(field);
    expect(reveal).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    reveal.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Increase Padding px" }));
    expect(reveal).toHaveBeenCalledWith(true);
    expect(screen.getByRole("spinbutton", { name: "Padding px" })).toHaveValue(21);
    fireEvent.pointerLeave(field);
    expect(reveal).toHaveBeenLastCalledWith(false);
  });

  it("keeps saved spacing rendering the same after the label change", () => {
    const old: BlockStyle = { padding: "roomy", radius: "large" };
    expect(spacingPresetOf(old)).toBeNull();
    expect(styleClass(old)).toBe("layout-radius-large layout-padding-roomy");
    expect(styleVars(old)).toBeUndefined();
    const custom: BlockStyle = { paddingPx: even(24), margin: { top: 0, right: 0, bottom: 0, left: 16 } };
    expect(styleClass(custom)).toBe("layout-custom-padding layout-custom-margin");
    expect(spacingPresetOf(custom)).toBe("custom");
    render(<SpacingField style={old} set={() => {}} />);
    for (const name of ["Compact", "Fit", "Spacious", "Custom"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/Saved earlier as Roomy/)).toBeInTheDocument();
  });
});

describe("Settings cards", () => {
  it("default to Fill the whole space off on Settings pages only", () => {
    const grid = { rows: [{ height: 180, cols: [10000], merges: [], stacks: [] }] };
    expect(pageFillDefault("settings.inventory")).toBe(false);
    expect(pageFillDefault("events.detail")).toBe(true);
    expect(fillStyle({}, grid, { y: 0 }, false, pageFillDefault("settings.inventory"))).toEqual({ alignSelf: "start", minHeight: 180 });
    expect(fillStyle({}, grid, { y: 0 }, false, pageFillDefault("events.detail"))).toEqual({ alignSelf: "stretch" });
    // An Admin's own choice still wins.
    expect(fillStyle({ fill: true }, grid, { y: 0 }, false, false)).toEqual({ alignSelf: "stretch" });
    expect(fillStyle({ fill: false }, grid, { y: 0 }, false, true)).toMatchObject({ alignSelf: "start" });
  });
});
