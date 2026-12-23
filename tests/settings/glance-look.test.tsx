import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { LayoutBlock } from "../../shared/layout";
import { glanceStyle } from "../../shared/page-defaults";
import { BlockContent, blockLook, contentHeightBlocks } from "../../src/app/live-edit/page-grid";
import { foldSummaryOf } from "../../src/app/live-edit/notes-fold";

// At a glance has no card look and never folds; a built-in card with nothing in
// it keeps its name and the empty look; a folded card says only what is written
// for it.
afterEach(cleanup);

const block = (id: string, extra: object = {}) => ({ kind: "builtin", id, x: 0, y: 0, w: 1, h: 1, ...extra }) as LayoutBlock;
const holder = (html: string) => Object.assign(document.createElement("div"), { innerHTML: html });

describe("At a glance", () => {
  it("keeps a text color and margins, and no card look, padding or preset", () => {
    const margin = { top: 4, right: 4, bottom: 4, left: 4 };
    expect(glanceStyle({ text: "#112233", margin, background: "#ffffff", border: "#000000", shadow: "large", radiusPx: 8, padding: "roomy" })).toEqual({ text: "#112233", margin });
    expect(blockLook(block("at-a-glance"), { preset: "stripe", accent: "#a91e34", inside: "roomy" })).toEqual({});
    expect(blockLook(block("payments"), { preset: "stripe" })?.preset).toBe("stripe");
  });

  it("has its content's height, as a folded card's line does", () => {
    expect([...contentHeightBlocks([block("at-a-glance"), block("payments"), block("client")], new Set(["client"]))].sort()).toEqual(["at-a-glance", "client"]);
  });

  it("shares that height with the blocks the code marks as fitting their content", () => {
    const builtins = [{ id: "gallery", name: "Gallery", w: 12, h: 20, fit: true }, { id: "payments", name: "Payments", w: 12, h: 8 }];
    expect([...contentHeightBlocks([block("gallery"), block("payments")], new Set(), builtins)]).toEqual(["gallery"]);
  });

  it("has no fold arrow, where another block without a card has one", () => {
    const content = new Map([["at-a-glance", <p key="a">Facts</p>], ["tools", <p key="b">Tools</p>]]);
    const { rerender } = render(<BlockContent pageKey="events.detail" block={block("at-a-glance", { fold: { allowed: true, start: "collapsed" } })} content={content} record={null} builtinName="At a glance" />);
    expect(screen.getByText("Facts")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<BlockContent pageKey="events.detail" block={block("tools")} content={content} record={null} builtinName="Tools" />);
    expect(screen.getByRole("button", { name: "Fold Tools" })).toBeTruthy();
  });
});

describe("a built-in card with nothing in it", () => {
  it("shows its name and the empty look, and still folds", () => {
    render(<BlockContent pageKey="events.timeline" block={block("suggestions")} content={new Map([["suggestions", false]])} record={null} builtinName="Timeline suggestions" />);
    expect(screen.getByRole("heading", { name: "Timeline suggestions" })).toBeTruthy();
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fold Timeline suggestions" })).toBeTruthy();
  });
});

describe("a built-in block meant to stay blank", () => {
  it("draws no empty card", () => {
    render(<BlockContent pageKey="inventory.photos" block={block("filters")} content={new Map([["filters", <></>]])} record={null} builtinName="Photo filters" />);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
  });
});

describe("what a folded card says beside its title", () => {
  it("is a table's row count, or a note's first line, and nothing for any other card", () => {
    expect(foldSummaryOf(holder("<table><tbody><tr></tr><tr></tr></tbody></table>"), false)).toEqual({ rows: 2 });
    const facts = holder("<p>Staff</p><p>0 of 0 assigned</p>");
    expect(foldSummaryOf(facts, false)).toBeNull();
    const note = holder('<h3>Door notes</h3><button>Open</button><div class="note-doc-text"><p></p><p>Bring the keys.</p><p>Then lock up.</p></div><span>Saved</span>');
    expect(foldSummaryOf(note, true)).toEqual({ text: "Bring the keys." });
  });
});
