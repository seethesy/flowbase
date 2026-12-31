import { useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import { baseBeoContent, rich, type RichDoc, type RichNode } from "../../shared/document-template";
import { customSectionId, documentSections, layoutToChange, type RenderInput } from "../../shared/proposal-model";
import { highlightsOf, textColorsOf } from "../../shared/rich-text";
import { inOrder, withPlace } from "../../shared/section-layout";
import type { StructuredDocument } from "../../shared/structured-document";
import { queryClient } from "../../src/app/queryClient";
import { DocumentHistory, useDocumentHistory } from "../../src/features/documents/layout-mode/history";
import { changedDocument, changedTemplate, keepingPlaces, withoutBreaks } from "../../src/features/documents/layout-mode/host";
import { LayoutMode } from "../../src/features/documents/layout-mode/layout-mode";
import { cleanPastedHtml } from "../../src/features/documents/layout-mode/paste";
import {
  breakBefore, clearFormatting, insertDivider, insertTable, KeptBreaks, removeBreak, removeColumn, removeRow, setAlign, setColumns, setIndent, setLook, tableState, toggleHeader,
} from "../../src/features/documents/layout-mode/text-editing";
import { sampleBeo } from "../../src/features/documents/render/sample-beo";
import { pageExtensions } from "../../src/features/sales/proposal-editor/extensions";
import { TestAuth } from "../auth-provider";

// Layout mode of the document editors: what its bars do to a text and to the
// document, what is kept of pasted text, and Undo.

vi.mock("../../src/features/documents/render/fonts", () => ({ browserFonts: async () => new Uint8Array(), PREVIEW_FAMILY: "Preview", previewFontFaces: "" }));

// jsdom scrolls nothing.
Element.prototype.scrollIntoView = vi.fn();

const { style } = baseBeoContent();
const colors = { text: textColorsOf(style), highlight: highlightsOf(style) };
const editorOf = (...content: RichNode[]) => new Editor({ extensions: [...pageExtensions, KeptBreaks], content: { type: "doc", content } });
const cursorIn = (editor: Editor, words: string, to = words.length) => {
  let start = -1;
  editor.state.doc.descendants((node, pos) => { if (start < 0 && node.isText && node.text!.includes(words)) start = pos + node.text!.indexOf(words); });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start, start + to)));
};
const lines = (editor: Editor) => (editor.getJSON() as RichDoc).content;

describe("pasted text", () => {
  it("keeps the allowed styles alone", () => {
    const html = cleanPastedHtml(`<style>p{color:red}</style><p class="x" onclick="steal()" style="font-family:'Comic Sans MS';position:fixed;text-align:center"><b>Bold</b> <span style="font-family:Papyrus;color:#c00000;font-size:14pt">red</span>
      <script>alert(1)</script><img src="https://example.com/pixel.png"><a href="https://example.com">a link</a> <span style="background:#ffff00">marked</span></p>`, colors);
    expect(html).not.toMatch(/script|alert|example\.com|Comic|Papyrus|onclick|position|class=|href/);
    const editor = new Editor({ extensions: [...pageExtensions], content: html });
    const [line] = lines(editor);
    expect(line.attrs).toMatchObject({ textAlign: "center" });
    const run = (words: string) => line.content!.find((part) => part.text?.includes(words))!;
    expect(run("Bold").marks).toMatchObject([{ type: "bold" }]);
    const red = run("red").marks![0].attrs!;
    expect(colors.text.map(({ hex }) => hex)).toContain(red.color);
    expect(red.fontSize).toBe("14pt");
    expect(colors.highlight.map(({ hex }) => hex)).toContain(run("marked").marks![0].attrs!.backgroundColor);
    expect(editor.getText()).toContain("a link");
  });

  it("reads Word's lists and headings as the document's own", () => {
    const item = (level: number, mark: string, text: string) => `<p class="MsoListParagraph" style="margin-left:36pt;mso-list:l0 level${level} lfo1"><span style="mso-list:Ignore">${mark}</span>${text}</p>`;
    const editor = new Editor({ extensions: [...pageExtensions], content: cleanPastedHtml(`<h1>Plan</h1>${item(1, "1.", "Wash")}${item(2, "·", "Gently")}${item(1, "2.", "Dry")}<p>After</p>`, colors) });
    const [heading, list, after] = lines(editor);
    expect(heading.attrs).toMatchObject({ look: "heading" });
    expect(list.type).toBe("orderedList");
    expect(list.content!.map((one) => one.content!.map(({ type }) => type))).toEqual([["paragraph", "bulletList"], ["paragraph"]]);
    expect(after.content![0].text).toBe("After");
  });

  it("drops black, white and gray, which are what the text has anyway", () => {
    expect(cleanPastedHtml(`<p><span style="color:#111111;background-color:white">plain</span></p>`, colors)).not.toMatch(/color/);
  });
});

describe("the format bar on a text", () => {
  it("sets a line's style, place and indent, and clears them all", () => {
    const editor = editorOf(rich.p("First line"), rich.p("Second line"));
    cursorIn(editor, "First", 0);
    editor.commands.selectAll();
    editor.commands.toggleMark("bold");
    editor.commands.setFontSize("20pt");
    setLook(editor, "subheading");
    setAlign(editor, "right");
    setIndent(editor, 1);
    setIndent(editor, 1);
    for (const one of lines(editor)) {
      expect(one.attrs).toMatchObject({ look: "subheading", textAlign: "right", indent: 2 });
      // A style brings its own size.
      expect(one.content![0].marks).toEqual([{ type: "bold" }]);
    }
    setIndent(editor, -1);
    expect(lines(editor)[0].attrs!.indent).toBe(1);
    clearFormatting(editor);
    for (const one of lines(editor)) {
      expect(one.content![0].marks).toBeUndefined();
      expect(Object.values(one.attrs ?? {}).filter((value) => value && value !== "start")).toEqual([]);
    }
  });

  it("puts a divider after the line, with a line to write on under it", () => {
    const editor = editorOf(rich.p("Above"));
    cursorIn(editor, "Above", 0);
    insertDivider(editor);
    expect(lines(editor).map(({ type }) => type)).toEqual(["paragraph", "horizontalRule", "paragraph"]);
    expect(editor.state.selection.$from.parent.content.size).toBe(0);
  });
});

describe("tables in a text", () => {
  const withTable = () => {
    const editor = editorOf(rich.p("Rooms"));
    cursorIn(editor, "Rooms", 0);
    insertTable(editor, 4, 3);
    return editor;
  };
  it("are put in as large as asked, the cursor in the first cell", () => {
    const editor = withTable();
    expect(tableState(editor)).toEqual({ rows: 3, columns: 4, header: true });
    editor.commands.insertContent("Name");
    const [, table] = lines(editor);
    expect(table.content![0].content![0].content![0].content![0].text).toBe("Name");
  });

  it("lose and gain rows, columns and their header", () => {
    const editor = withTable();
    toggleHeader(editor);
    editor.commands.addRowAfter();
    editor.commands.addColumnAfter();
    expect(tableState(editor)).toEqual({ rows: 4, columns: 5, header: false });
    removeRow(editor);
    removeColumn(editor);
    expect(tableState(editor)).toMatchObject({ rows: 3, columns: 4 });
  });

  it("are gone with their last column, or their last row", () => {
    for (const [remove, count] of [[removeColumn, 4], [removeRow, 3]] as const) {
      const editor = withTable();
      for (let index = 0; index < count; index += 1) {
        expect(tableState(editor)).not.toBeNull();
        remove(editor);
      }
      expect(lines(editor).map(({ type }) => type)).not.toContain("table");
    }
  });

  it("keep the widths their columns are dragged to", () => {
    const editor = withTable();
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (node.type.name === "table") at = pos; });
    setColumns(editor, at, [100, 200, 80, 120]);
    for (const row of lines(editor)[1].content!) expect(row.content!.map((cell) => cell.attrs!.colwidth)).toEqual([[100], [200], [80], [120]]);
  });
});

describe("a page break in a text", () => {
  const broken = () => {
    const editor = editorOf(rich.p("One"), rich.p("Two"), rich.p("Three"), rich.p("Four"));
    cursorIn(editor, "Three", 0);
    breakBefore(editor, "b1");
    return editor;
  };
  const breaks = (editor: Editor) => lines(editor).filter((one) => one.attrs?.pageBefore).map((one) => one.content?.[0].text);

  it("is before the line with the cursor, until it is removed", () => {
    const editor = broken();
    expect(breaks(editor)).toEqual(["Three"]);
    removeBreak(editor, "#b1");
    expect(breaks(editor)).toEqual([]);
  });

  it("is before the next line once its own is deleted", () => {
    const editor = broken();
    let [from, to] = [0, 0];
    editor.state.doc.forEach((node, pos) => { if (node.textContent === "Three") [from, to] = [pos, pos + node.nodeSize]; });
    editor.view.dispatch(editor.state.tr.delete(from, to));
    expect(breaks(editor)).toEqual(["Four"]);
  });

  it("goes when the layout is reset, with the words left as they are", () => {
    const doc = broken().getJSON() as RichDoc;
    const plain = withoutBreaks(doc);
    expect(JSON.stringify(plain)).not.toContain("b1");
    expect(plain.content.map((one) => one.content![0].text)).toEqual(["One", "Two", "Three", "Four"]);
    expect(withoutBreaks(plain)).toBe(plain);
  });
});

describe("undo and redo", () => {
  it("ten times each give the same document", () => {
    const history = new DocumentHistory<number>();
    let now = 0;
    for (let next = 1; next <= 10; next += 1) { history.note(now); now = next; }
    for (let count = 0; count < 10; count += 1) now = history.undo(now)!;
    expect([now, history.canUndo]).toEqual([0, false]);
    for (let count = 0; count < 10; count += 1) now = history.redo(now)!;
    expect([now, history.canRedo]).toEqual([10, false]);
  });

  it("takes typing back as one step while it goes on", () => {
    const history = new DocumentHistory<string>();
    history.note("", "typing", 0);
    history.note("a", "typing", 300);
    history.note("ab", "typing", 600);
    history.note("abc", "typing", 2000);
    expect(history.undo("abcd")).toBe("abc");
    expect(history.undo("abc")).toBe("");
    expect(history.canUndo).toBe(false);
  });
});

const id = "00000000-0000-4000-8000-000000000000";
const text = (...words: string[]) => ({ type: "doc" as const, content: words.map((one) => rich.p(one)) });
const sample = (): RenderInput => {
  const input = sampleBeo({ id, templateId: id, number: 1, content: baseBeoContent() });
  return { ...input, document: { ...input.document, customSections: [{ id: "park", title: "Parking", lines: [], content: text("Vans park behind the hall.", "Ask at the door.") }] } };
};

describe("what Layout mode changes", () => {
  it("is a template's blocks when its sections move, and never its page breaks beside them", () => {
    const content = baseBeoContent();
    const base = layoutToChange({ ...sample(), marks: { of: "template" } });
    const [first, second] = base.order;
    const made = changedTemplate(content, { layout: { ...base, order: [second, first, ...base.order.slice(2)] } });
    const kept = made.blocks.map((block) => block.id).filter((one) => base.order.includes(one));
    expect(kept.indexOf(second)).toBeLessThan(kept.indexOf(first));
    expect(made.layout!.order).toEqual([]);
    expect(made.blocks.some((block) => block.kind === "page_break")).toBe(false);
  });

  it("keeps each custom section where it was when Content changes them", () => {
    const { document } = sample();
    const own = customSectionId(document.customSections[0]);
    const placed: StructuredDocument = { ...document, layout: withPlace(layoutToChange(sample()), own, { width: "half" }) };
    const added = keepingPlaces(placed, { ...placed, customSections: [...placed.customSections, { id: "more", title: "More", lines: [], content: text("x") }] });
    expect(added.layout!.sections[own].width).toBe("half");
    // The added one follows the last of them.
    const order = inOrder(documentSections({ ...sample(), document: added }), added.layout!.order).map((one) => one.id);
    expect(order.slice(order.indexOf(own), order.indexOf(own) + 2)).toEqual([own, "custom:more"]);
    const gone = keepingPlaces(placed, { ...placed, customSections: [] });
    expect(gone.layout!.order).not.toContain(own);
    expect(gone.layout!.sections[own]).toBeUndefined();
  });
});

describe("the pages", () => {
  let latest: StructuredDocument;
  function Host({ editable = true }: { editable?: boolean }) {
    const [input] = useState(sample);
    const [document, setDocument] = useState<StructuredDocument>(input.document);
    const history = useDocumentHistory<StructuredDocument>(document, setDocument);
    latest = document;
    return <LayoutMode host={{ input: { ...input, document }, of: "document", editable, onChange: (change, step) => history.change(changedDocument(history.now.current!, change), step), history: history.controls, eventId: id, upload: vi.fn(), onPictures: vi.fn() }} />;
  }
  const open = async (editable?: boolean) => {
    render(<QueryClientProvider client={queryClient}><TestAuth><Host editable={editable} /></TestAuth></QueryClientProvider>);
    await screen.findByRole("listbox", { name: "Lines of Page 1" });
  };
  const tool = (name: string) => screen.getByRole("button", { name });
  const pick = async (words: string) => {
    const option = screen.getByRole("option", { name: words });
    const list = option.closest<HTMLElement>("[role='listbox']")!;
    list.focus();
    for (let count = 0; count < 200 && option.getAttribute("aria-selected") !== "true"; count += 1) fireEvent.keyDown(list, { key: "ArrowDown" });
    await waitFor(() => expect(option.getAttribute("aria-selected")).toBe("true"));
    return list;
  };

  it("style a line of the event chosen with the keyboard, and take it back", async () => {
    await open();
    expect(tool("Bold").hasAttribute("disabled")).toBe(true);
    const list = await pick("Smoked Salmon Blini");
    fireEvent.click(tool("Bold"));
    expect(tool("Bold").getAttribute("aria-pressed")).toBe("true");
    expect(Object.values(latest.layout!.lines)).toEqual([{ bold: true }]);
    fireEvent.keyDown(list, { key: "z", ctrlKey: true });
    expect(latest.layout?.lines ?? {}).toEqual({});
    fireEvent.click(tool("Redo"));
    expect(Object.values(latest.layout!.lines)).toEqual([{ bold: true }]);
    fireEvent.click(tool("Clear Formatting"));
    expect(latest.layout!.lines).toEqual({});
  });

  it("change the text someone typed where it stands", async () => {
    await open();
    fireEvent.keyDown(await pick("Text of Parking"), { key: "Enter" });
    const box = await screen.findByRole("textbox", { name: "Text of Parking" });
    fireEvent.click(tool("Numbered List"));
    expect(latest.customSections[0].content.content[0].type).toBe("orderedList");
    fireEvent.click(tool("Undo"));
    expect(latest.customSections[0].content.content[0].type).toBe("paragraph");
    fireEvent.click(tool("Break Here"));
    expect(latest.customSections[0].content.content[0].attrs?.pageBefore).toBeTruthy();
    expect(box.textContent).toContain("Vans park behind the hall.");
    // Escape goes back to the lines, not out of the editor.
    expect(fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Text of Parking" })).toBeNull();
  });

  it("place the chosen section, and go back to the template's layout", async () => {
    await open();
    const sections = within(screen.getByRole("navigation", { name: "Sections" }));
    const names = () => sections.getAllByRole("listitem").map((one) => one.textContent!.replace(/Page \d+|Not Printing/, "").trim());
    const before = names();
    fireEvent.click(sections.getByRole("button", { name: /^Event Summary/ }));
    fireEvent.click(tool("Move Section Down"));
    // Food and Schedule are side by side, so it goes under both.
    expect(names().slice(0, 3)).toEqual(["Food", "Schedule", "Event Summary"]);
    fireEvent.click(screen.getByRole("radio", { name: "2 Columns" }));
    fireEvent.click(screen.getByRole("radio", { name: "Half" }));
    fireEvent.click(tool("New Page"));
    fireEvent.click(tool("Can Split"));
    const place = Object.values(latest.layout!.sections).find((one) => one.columns === 2)!;
    expect(place).toMatchObject({ width: "half", newPage: "on", split: false });
    fireEvent.click(tool("Reset Layout"));
    expect(names()).toEqual(before);
    expect(tool("Reset Layout").hasAttribute("disabled")).toBe(true);
  });

  it("name every control, and change nothing for someone who can only read", async () => {
    await open(false);
    const bars = ["Text Formatting", "Section Layout"].map((name) => screen.getByRole("toolbar", { name }));
    for (const control of bars.flatMap((bar) => within(bar).getAllByRole("button"))) expect(control.getAttribute("aria-label") ?? control.textContent).toBeTruthy();
    const list = await pick("Smoked Salmon Blini");
    for (const control of within(bars[0]).getAllByRole("button")) expect(control.hasAttribute("disabled"), control.getAttribute("aria-label") ?? "").toBe(true);
    fireEvent.keyDown(list, { key: "b", ctrlKey: true });
    expect(latest.layout ?? null).toBeNull();
  });
});
