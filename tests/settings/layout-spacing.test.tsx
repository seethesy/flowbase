import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { presetPx, styleSchema, type BlockStyle } from "../../shared/layout";
import { cleanStyle, SpacingControl } from "../../src/app/live-edit/layout-style";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";
// Light's variables only: styleVars also writes each colour's Dark twin.
const lightVars = (vars: object | undefined) => Object.fromEntries(Object.entries(vars ?? {}).filter(([name]) => !name.endsWith("-dark")));

// Px padding, margin, border and corners per cell (option D:
// presets plus Custom…).
describe("cell spacing", () => {
  it("accepts px values and clamps them into range", () => {
    const style = styleSchema.parse({
      paddingPx: { top: 100, right: -4, bottom: 24.4, left: 24 },
      margin: { top: 0, right: 0, bottom: 0, left: 80 },
      borderWidth: { top: 0, right: 0, bottom: 12, left: 0 },
      borderStyle: "dashed",
      radiusPx: 40,
    });
    expect(style.paddingPx).toEqual({ top: 64, right: 0, bottom: 24, left: 24 });
    expect(style.margin?.left).toBe(64);
    expect(style.borderWidth?.bottom).toBe(8);
    expect(style.radiusPx).toBe(32);
    expect(styleSchema.safeParse({ borderStyle: "dotted" }).success).toBe(false);
    expect(styleSchema.safeParse({ paddingPx: { top: 1 } }).success).toBe(false);
  });

  it("keeps preset looks exactly as before", () => {
    const preset: BlockStyle = { padding: "normal", radius: "large", border: "#d6ddd8" };
    expect(styleClass(preset)).toBe("layout-styled-border layout-radius-large layout-padding-normal");
    expect(lightVars(styleVars(preset))).toEqual({ "--layout-border": "#d6ddd8" });
    expect(presetPx.padding).toEqual({ compact: 8, normal: 16, roomy: 28 });
  });

  it("draws 24px padding and a 16px left margin, capped on phones", () => {
    const style: BlockStyle = { paddingPx: { top: 24, right: 24, bottom: 24, left: 24 }, margin: { top: 0, right: 0, bottom: 0, left: 16 } };
    expect(styleClass(style)).toBe("layout-custom-padding layout-custom-margin");
    expect(styleVars(style)).toEqual({
      "--layout-pad": "min(24px, 8vw) min(24px, 8vw) min(24px, 8vw) min(24px, 8vw)",
      "--layout-margin": "0px 0px 0px min(16px, 8vw)",
    });
  });

  it("draws a 2px dashed bottom border only", () => {
    const style: BlockStyle = { borderWidth: { top: 0, right: 0, bottom: 2, left: 0 }, borderStyle: "dashed", border: "#327459" };
    expect(styleClass(style)).toBe("layout-custom-border");
    expect(styleVars(style)).toMatchObject({ "--layout-border-width": "0px 0px 2px 0px", "--layout-border-style": "dashed", "--layout-border": "#327459" });
  });

  it("opens Custom at the current look, sets all sides or each side, and a quick action replaces the custom values", () => {
    const seen: (BlockStyle | undefined)[] = [];
    function Harness() {
      const [style, setStyle] = useState<BlockStyle | undefined>({ padding: "roomy" });
      return <SpacingControl style={style} set={(patch) => { const next = cleanStyle({ ...style, ...patch }); seen.push(next); setStyle(next); }} />;
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(seen.at(-1)).toEqual({ paddingPx: { top: 28, right: 28, bottom: 28, left: 28 }, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Padding px" }), { target: { value: "24" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Margin px" }), { target: { value: "500" } });
    expect(seen.at(-1)).toMatchObject({ paddingPx: { top: 24, right: 24, bottom: 24, left: 24 }, margin: { top: 64, right: 64, bottom: 64, left: 64 } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Link Sides" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Border Width bottom px" }), { target: { value: "2" } });
    expect(seen.at(-1)?.borderWidth).toEqual({ top: 1, right: 1, bottom: 2, left: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(seen.at(-1)).toEqual({ paddingPx: { top: 8, right: 8, bottom: 8, left: 8 }, margin: { top: 4, right: 4, bottom: 4, left: 4 } });
  });
});
