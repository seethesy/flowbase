import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { boxSchema, buttonLinkSchema, emptyLayout, fontSchema, layoutDocSaveSchema, styleSchema, type BlockStyle, type LayoutBlock } from "../../shared/layout";
import { TEXT_SIZES, textLook, textSizePx, withFont } from "../../shared/text-style";
import { emptyBoxGrid } from "../../shared/page-grid-edit";
import { addTextBox } from "../../src/app/live-edit/box-editor";
import { AdvancedText, TextStyleControls, type AdvancedLook } from "../../src/app/live-edit/inspector-controls";
import { addDestination, pageLabel } from "../../src/app/live-edit/editor-panels";
import type { GridHandle, OrganizerTools, PageTools } from "../../src/app/live-edit/editor-context";
import { actingTarget, guardPage } from "../../src/app/live-edit/edit-guard";
import { ContentButton, ContentList, contentTextKind } from "../../src/components/content-view";
import { styleClass, styleVars } from "../../src/app/live-edit/layout-style-view";

// Every text's S/M/L and Advanced look; the page-level guard that
// keeps the page inert while editing. Button and List content,
// placement into an organizer's grid, and where a clicked Add tile goes.

describe("text sizes per kind", () => {
  it("has the set px for S, M and L of each kind", () => {
    expect(TEXT_SIZES).toEqual({
      heading: { small: 16, normal: 20, large: 26 },
      subheading: { small: 14, normal: 16, large: 19 },
      body: { small: 13, normal: 15, large: 17 },
      label: { small: 12, normal: 13, large: 14 },
    });
    expect(textSizePx("heading", { font: { size: "large" } })).toBe(26);
    expect(textSizePx("body", { font: { size: "large" } })).toBe(17);
    expect(textSizePx("label", { font: { size: "small" } })).toBe(12);
    expect(textSizePx("body", undefined)).toBeUndefined();
  });
  it("lets an exact px win over S/M/L and reads a heading's older titleSize", () => {
    expect(textSizePx("heading", { font: { size: "large", px: 22 } })).toBe(22);
    expect(textSizePx("heading", { titleSize: "small" })).toBe(16);
    // A card's title size is not a body text's size.
    expect(textSizePx("body", { titleSize: "small" })).toBeUndefined();
  });
  it("draws the look as classes and CSS variables, only for what is set", () => {
    const style: BlockStyle = { font: { size: "large", italic: true, highlight: "#fef3c7", align: "center", underline: true, strike: true, lineHeight: 1.6, upper: true, bold: true } };
    const look = textLook("heading", style);
    expect(look.vars).toEqual({ "--font-size": "26px", "--font-decor": "underline line-through", "--font-highlight": "#fef3c7", "--font-align": "center", "--font-line": "1.6" });
    expect(look.classes).toEqual(["layout-font-size", "layout-font-bold", "layout-font-italic", "layout-font-decor", "layout-font-highlight", "layout-font-align", "layout-font-line", "layout-font-upper"]);
    expect(textLook("body", undefined)).toEqual({ vars: {}, classes: [] });
    expect(styleClass(style, "heading")).toContain("layout-font-size");
    expect(styleVars(style, "heading")).toMatchObject({ "--font-size": "26px" });
    // A text's S/M/L replaces the card title class.
    expect(styleClass({ titleSize: "large" }, "heading")).not.toContain("layout-title-large");
    expect(styleClass({ titleSize: "large" })).toContain("layout-title-large");
  });
  it("saves only valid Advanced settings", () => {
    expect(fontSchema.safeParse({ size: "large", px: 22, italic: true, highlight: "#FEF3C7", align: "center", lineHeight: 1.4, upper: true }).success).toBe(true);
    expect(fontSchema.parse({ highlight: "#FEF3C7" }).highlight).toBe("#fef3c7");
    for (const bad of [{ px: 4 }, { px: 200 }, { px: 15.5 }, { align: "justify" }, { highlight: "red" }, { lineHeight: 9 }, { size: "huge" }, { color: "#000000" }])
      expect(fontSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(styleSchema.safeParse({ font: { size: "small" }, background: "#ffffff" }).success).toBe(true);
  });
  it("Default removes the look; S/M/L replaces a heading's titleSize", () => {
    expect(withFont({ font: { italic: true, px: 22 } }, undefined)).toBeUndefined();
    expect(withFont({ background: "#ffffff", font: { italic: true } }, undefined)).toEqual({ background: "#ffffff" });
    expect(withFont({ titleSize: "small" }, { size: "large" })).toEqual({ font: { size: "large" } });
    expect(withFont(undefined, { bold: false, italic: undefined })).toBeUndefined();
  });
  it("saves a text block's look with the page layout (save shape)", () => {
    const heading: LayoutBlock = { kind: "text", id: "heading-1", variant: "heading", text: "Partner venues", x: 0, y: 0, w: 1, h: 1, style: { font: { size: "large", italic: true, align: "center", highlight: "#fef3c7" } } };
    const saved = layoutDocSaveSchema.parse({ ...emptyLayout(), blocks: [heading] });
    expect(saved.blocks[0]).toMatchObject({ style: { font: { size: "large", italic: true, align: "center", highlight: "#fef3c7" } } });
  });
});

describe("the text size control", () => {
  function Harness({ initial, spy }: { initial?: BlockStyle; spy: (style: BlockStyle | undefined) => void }) {
    const [style, setStyle] = useState<BlockStyle | undefined>(initial);
    return <TextStyleControls kind="heading" style={style} onChange={(next) => { setStyle(next); spy(next); }} />;
  }
  it("sets S/M/L, keeps a saved exact look, and Default clears it all (no Advanced here)", () => {
    const spy = vi.fn();
    render(<Harness spy={spy} initial={{ font: { px: 22, italic: true } }} />);
    expect(screen.queryByRole("button", { name: /Advanced/ })).toBeNull();
    for (const name of ["Italic", "Bold", "Underline", "Strikethrough", "Center"]) expect(screen.queryByRole("checkbox", { name })).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Size L (26 px)" }));
    expect(spy).toHaveBeenLastCalledWith({ font: { size: "large", italic: true } });
    fireEvent.click(screen.getByRole("button", { name: "Default Text" }));
    expect(spy).toHaveBeenLastCalledWith(undefined);
  });
  it("sets a kind of text's exact size, italic and align in the page's Advanced", () => {
    const spy = vi.fn();
    function Advanced() {
      const [look, setLook] = useState<AdvancedLook>({});
      return <AdvancedText name="Body text" look={look} basePx={13} onChange={(next) => { setLook(next); spy(next); }} />;
    }
    render(<Advanced />);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Body text Exact Size px" }), { target: { value: "14" } });
    expect(spy).toHaveBeenLastCalledWith({ px: 14 });
    fireEvent.click(screen.getByRole("checkbox", { name: "Body text Bold" }));
    expect(spy).toHaveBeenLastCalledWith({ px: 14, bold: true });
  });
  it("shows a heading's older S/M/L as chosen", () => {
    render(<Harness spy={vi.fn()} initial={{ titleSize: "small" }} />);
    expect(screen.getByRole("button", { name: "Size S (16 px)" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Button and List content", () => {
  it("accepts a Flowbase page or a web link, nothing else", () => {
    expect(buttonLinkSchema.safeParse({ page: "/sales/overview" }).success).toBe(true);
    expect(buttonLinkSchema.safeParse({ url: "https://example.com/menu" }).success).toBe(true);
    for (const bad of [{ page: "//example.com" }, { page: "sales" }, { url: "javascript:alert(1)" }, { url: "ftp://x" }, { action: "archive" }])
      expect(buttonLinkSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });
  it("lets an organizer's grid hold every content kind", () => {
    for (const kind of ["heading", "text", "note", "divider", "button", "list"])
      expect(boxSchema.safeParse({ id: `${kind}-1`, kind, text: "", x: 0, y: 0, w: 1, h: 1 }).success, kind).toBe(true);
    const placed = addTextBox(addTextBox(emptyBoxGrid(), "heading"), "button");
    // A Heading starts with no words (its kind is a placeholder); a Button keeps its name.
    expect(placed.boxes.map((box) => [box.kind, box.text])).toEqual([["heading", ""], ["button", "Button"]]);
    // The heading took the first empty cell; the button a new row.
    expect(placed.boxes[1].y).toBeGreaterThan(placed.boxes[0].y);
    expect(addTextBox(emptyBoxGrid(), "list").boxes[0].text).toBe("First item\nSecond item");
  });
  it("renders a Button as a link and a List as its lines", () => {
    render(
      <MemoryRouter>
        <ContentButton text="Open sales" link={{ page: "/sales/overview" }} />
        <ContentButton text="Menu" link={{ url: "https://example.com/menu" }} />
        <ContentList text={"Linens\n\nChairs"} listStyle="number" />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Open sales" })).toHaveAttribute("href", "/sales/overview");
    expect(screen.getByRole("link", { name: "Menu" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("list").tagName).toBe("OL");
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Linens", "Chairs"]);
    expect([contentTextKind("heading"), contentTextKind("button"), contentTextKind("list"), contentTextKind("divider")]).toEqual(["heading", "label", "body", undefined]);
  });
});

describe("where a clicked Add tile goes", () => {
  const pageTools = (label: string, main: boolean): PageTools => ({ pageKey: label, label, main, refusal: () => undefined, startAdd: vi.fn(), placing: false } as unknown as PageTools);
  const organizer: OrganizerTools = { label: "Fields of Event details", ownerKey: "block:events.detail:card-1", refusal: () => undefined, startAdd: vi.fn(), add: vi.fn(), placing: false };
  const grids = [
    { key: "page:events.detail", page: pageTools("This Page", true) },
    { key: "page:events.timeline", page: pageTools("Timeline", false) },
    { key: "card:events.detail:Fields of Event details", organizer },
  ] as unknown as GridHandle[];
  it("is the selected organizer, a selected nested grid, else the page", () => {
    expect(addDestination(grids, { key: "block:events.detail:card-1", gridKey: "page:events.detail" }, "Event Page")?.label).toBe("Fields of Event details");
    expect(addDestination(grids, { key: "box:x:heading-1", gridKey: "card:events.detail:Fields of Event details" }, "Event Page")?.label).toBe("Fields of Event details");
    expect(addDestination(grids, { key: "cell:page:events.timeline:0:0", gridKey: "page:events.timeline" }, "Event Page")?.label).toBe("Timeline");
    expect(addDestination(grids, null, "Event Page")?.label).toBe("Event Page");
    expect(addDestination(grids, { key: "block:events.detail:notes", gridKey: "page:events.detail" }, "Event Page")?.label).toBe("Event Page");
  });
  it("keeps organizers out of organizers", () => {
    const into = addDestination(grids, { key: "block:events.detail:card-1" }, "Event Page")!;
    expect(into.refusal({ kind: "text", variant: "heading" })).toBeUndefined();
    expect(into.refusal({ kind: "fields" })).toMatch(/can't go inside another organizer/);
  });
  it("names the page", () => {
    expect(pageLabel("Event")).toBe("Event Page");
    expect(pageLabel("This Page")).toBe("This Page");
  });
});

describe("nothing on the page acts while editing", () => {
  const page = () => {
    document.body.innerHTML = `
      <nav><a id="side" href="/sales">Sales</a></nav>
      <div class="page-zoom">
        <div data-grid-key="page:x" data-slot-key="0:0" tabindex="0">
          <div data-selectable="item:x:row:proposal" tabindex="0" role="group" aria-label="Proposal">
            <button id="proposal" type="button">Proposal</button>
          </div>
          <a id="link" href="/elsewhere">Elsewhere</a>
          <textarea id="note"></textarea>
          <div class="layout-mini-toolbar"><button id="tool" type="button">Hide</button></div>
          <div role="tablist"><button id="tab" role="tab" type="button">Timeline</button></div>
        </div>
      </div>`;
    return (id: string) => document.getElementById(id)!;
  };
  it("finds the page's own controls, not the editor's or the sidebar's", () => {
    const get = page();
    expect(actingTarget(get("proposal"))).toBe(get("proposal"));
    expect(actingTarget(get("link"))).toBe(get("link"));
    expect(actingTarget(get("note"))).toBe(get("note"));
    expect(actingTarget(get("tool"))).toBeNull();
    expect(actingTarget(get("tab"))).toBeNull();
    expect(actingTarget(get("side"))).toBeNull();
  });
  it("stops clicks, typing and Enter, and Enter selects the element around", () => {
    const get = page();
    const unguard = guardPage();
    const acted = vi.fn();
    get("proposal").addEventListener("click", acted);
    get("link").addEventListener("click", acted);
    get("tool").addEventListener("click", acted);
    get("proposal").click();
    get("link").click();
    expect(acted).not.toHaveBeenCalled();
    get("tool").click();
    expect(acted).toHaveBeenCalledOnce();
    const typed = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
    get("note").dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(true);
    const selected = vi.fn();
    get("proposal").parentElement!.addEventListener("keydown", (event) => event.key === "Enter" && event.target === get("proposal").parentElement && selected());
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    get("proposal").dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(selected).toHaveBeenCalledOnce();
    unguard();
    get("link").addEventListener("click", (event) => event.preventDefault());
    get("proposal").click();
    expect(acted).toHaveBeenCalledTimes(2);
  });
});
