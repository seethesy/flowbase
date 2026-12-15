import { useState } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { presetOf, presetStyle } from "../../shared/card-presets";
import { buttonContrastOk, readableText } from "../../shared/contrast";
import { styleSchema, type BlockStyle } from "../../shared/layout";
import { StylePanel } from "../../src/app/live-edit/layout-style";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";

// Four organizer presets in an accent color, the old looks still
// rendering, the Style tab's accordion and a button's shape, size and style.

const fit = { paddingPx: { top: 14, right: 14, bottom: 14, left: 14 }, margin: { top: 8, right: 8, bottom: 8, left: 8 } };

describe("card presets", () => {
  it("gives each preset its class and keeps the accent and spacing", () => {
    const style = presetStyle("oreo", { ...fit, accent: "#a91e34", shadow: "large", border: "#000000" });
    expect(style).toEqual({ preset: "oreo", accent: "#a91e34", ...fit });
    expect(styleSchema.safeParse(style).success).toBe(true);
    expect(styleClass(style)).toContain("layout-preset-oreo");
    // With a preset the accent colors the preset; it is not a stripe.
    expect(styleClass(style)).not.toContain("layout-styled-accent");
    expect(styleVars(style)).toMatchObject({ "--layout-accent": "#a91e34", "--layout-pad-top": "min(14px, 8vw)" });
    expect(styleClass(presetStyle("outline", style))).toContain("layout-preset-outline");
    expect(presetStyle("outline", style).accent).toBe("#a91e34");
  });

  it("shows Custom once an option below the preset changes, and Soft by default", () => {
    expect(presetOf(undefined)).toBe("soft");
    expect(presetOf(fit)).toBe("soft");
    expect(presetOf({ preset: "stripe", accent: "#4f46e5", ...fit })).toBe("stripe");
    expect(presetOf({ preset: "stripe", shadow: "large" })).toBe("custom");
  });

  it("maps the old looks: Standard shows as Soft, Elevated and Minimal as Custom", () => {
    const standard: BlockStyle = { border: "#d6ddd8", radius: "large", padding: "normal" };
    const elevated: BlockStyle = { border: "none", radius: "large", padding: "normal", shadow: "large" };
    const minimal: BlockStyle = { border: "#e8ede9", radius: "small", padding: "compact", shadow: "none" };
    expect(presetOf(standard)).toBe("soft");
    expect(presetOf(elevated)).toBe("custom");
    expect(presetOf(minimal)).toBe("custom");
    // They render with the classes they always had.
    expect(styleClass(standard).split(" ")).toEqual(["layout-styled-border", "layout-radius-large", "layout-padding-normal"]);
    expect(styleClass(elevated).split(" ")).toEqual(["layout-border-none", "layout-radius-large", "layout-padding-normal", "layout-shadow-large"]);
    expect(styleClass(minimal).split(" ")).toEqual(["layout-styled-border", "layout-radius-small", "layout-padding-compact", "layout-shadow-none"]);
    // An old accent stripe is still a stripe.
    expect(styleClass({ accent: "#327459" })).toContain("layout-styled-accent");
  });
});

describe("button looks", () => {
  it("saves shape, size, style and color, and renders them as custom properties", () => {
    const style: BlockStyle = { buttonShape: "pill", buttonSize: "large", buttonVariant: "outlined", buttonFill: "#4f46e5" };
    expect(styleSchema.parse(style)).toEqual(style);
    expect(styleClass(style).split(" ")).toEqual(
      expect.arrayContaining(["layout-button-fill", "layout-button-text", "layout-button-border", "layout-button-shape", "layout-button-size"]),
    );
    expect(styleVars(style)).toMatchObject({
      "--button-radius": "999px",
      "--button-h": "40px",
      "--button-fill": "transparent",
      "--button-text": "#4f46e5",
      "--button-border": "#4f46e5",
    });
    expect(styleSchema.safeParse({ buttonShape: "round" }).success).toBe(false);
  });

  it("picks readable words for a fill unless they are set", () => {
    expect(readableText("#4f46e5")).toBe("#ffffff");
    expect(readableText("#fef3c7")).toBe("#202c27");
    expect(styleVars({ buttonFill: "#fef3c7" })).toMatchObject({ "--button-text": "#202c27" });
    expect(styleVars({ buttonFill: "#fef3c7", buttonText: "#92400e" })).toMatchObject({ "--button-text": "#92400e" });
    // Outlined words sit on the card, so a pale color fails the guard.
    expect(buttonContrastOk({ buttonVariant: "outlined", buttonFill: "#fef3c7" })).toBe(false);
  });

  it("text-style buttons have no border or fill", () => {
    expect(styleVars({ buttonVariant: "text" })).toMatchObject({ "--button-fill": "transparent", "--button-border": "transparent" });
  });
});

describe("the Style tab", () => {
  afterEach(cleanup);
  const presetButton = (name: string) => within(screen.getByRole("group", { name: "Presets" })).getByRole("button", { name });
  function Harness({ initial, table = false }: { initial?: BlockStyle; table?: boolean }) {
    const [style, setStyle] = useState<BlockStyle | undefined>(initial);
    return (
      <>
        <StylePanel kind="card" table={table} style={style} onChange={setStyle} />
        <output data-testid="style">{JSON.stringify(style ?? null)}</output>
      </>
    );
  }
  const saved = () => JSON.parse(screen.getByTestId("style").textContent ?? "null");

  it("shows exactly four presets, Soft for a new card", () => {
    render(<Harness initial={{ preset: "soft" }} />);
    const presets = within(screen.getByRole("group", { name: "Presets" })).getAllByRole("button");
    expect(presets.map((button) => button.textContent)).toEqual(["Soft", "Outline", "Stripe", "Oreo"]);
    expect(presetButton("Soft")).toHaveAttribute("aria-pressed", "true");
  });

  it("marks a changed preset Custom and resets on a preset click", async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ preset: "oreo", accent: "#a91e34" }} />);
    await user.click(within(screen.getByRole("group", { name: "Shadow" })).getByRole("button", { name: "Lifted" }));
    expect(saved()).toEqual({ preset: "oreo", accent: "#a91e34", shadow: "large" });
    expect(within(screen.getByRole("group", { name: "Presets" })).getByRole("status")).toHaveTextContent("Custom");
    await user.click(presetButton("Outline"));
    expect(saved()).toEqual({ preset: "outline", accent: "#a91e34" });
    expect(presetButton("Outline")).toHaveAttribute("aria-pressed", "true");
  });

  it("opens one part at a time, each closed header showing its preview", async () => {
    const user = userEvent.setup();
    render(<Harness table initial={{ preset: "soft", titleSize: "large", buttonShape: "pill", buttonSize: "large", buttonVariant: "outlined" }} />);
    const heads = ["Card", "Title", "Text", "Buttons", "Table"].map((name) => screen.getByRole("button", { name: new RegExp(`^${name}`) }));
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["true", "false", "false", "false", "false"]);
    expect(heads[1]).toHaveTextContent("Size L");
    expect(heads[3]).toHaveTextContent("Pill · L · Outlined");
    await user.click(heads[3]);
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["false", "false", "false", "true", "false"]);
    expect(screen.queryByRole("group", { name: "Card" })).toBeNull();
    await user.click(within(screen.getByRole("group", { name: "Shape" })).getByRole("button", { name: "Square" }));
    expect(saved()).toMatchObject({ buttonShape: "square" });
  });

  it("has no hex text box outside the color picker", () => {
    render(<Harness table initial={{ preset: "soft" }} />);
    expect(screen.queryAllByRole("textbox")).toEqual([]);
  });
});
