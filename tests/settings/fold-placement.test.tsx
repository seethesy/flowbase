import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { liftOffsets, lineKey, type LineBox, type PlacedBox } from "../../shared/fold-placement";
import type { PageGridSpec } from "../../shared/page-grid";
import { NotesFold, noteLabel } from "../../src/app/live-edit/notes-fold";
import { BlockFoldConfigContext } from "../../src/components/shared/card-fold";
import { Section } from "../../src/components/shared";
import { TestAuth } from "../auth-provider";

// A folded card's space is filled by the organizer below when the
// whole width above it is free; Notes can be set collapsible.

const row = (cols: number[], stacks: PageGridSpec["rows"][number]["stacks"] = []) => ({ height: 300, cols, merges: [], stacks });
// Row 1: A over columns 1–2, B in column 3; row 2: C over columns 1–2.
const grid: PageGridSpec = { rows: [row([3333, 3333, 3334]), row([3333, 3333, 3334])] };
const lines = new Map<string, LineBox>([["0", { top: 0, bottom: 300 }], ["1", { top: 312, bottom: 612 }]]);
const box = (id: string, y: number, left: number, right: number, top: number, bottom: number, folded = false): PlacedBox => ({ id, y, left, right, top, bottom, folded });

describe("column-based collapse", () => {
  it("folding A moves C up under A's header; folding only B moves nothing", () => {
    const a = (folded: boolean) => box("a", 0, 0, 660, 0, folded ? 48 : 300, folded);
    const b = (folded: boolean) => box("b", 0, 672, 1000, 0, folded ? 48 : 300, folded);
    const c = box("c", 1, 0, 660, 312, 612);
    expect(liftOffsets(grid, [a(true), b(false), c], lines)).toEqual(new Map([["c", 252]]));
    expect(liftOffsets(grid, [a(false), b(true), c], lines)).toEqual(new Map());
  });

  it("unfolding A puts C back: nothing moves and the layout is untouched", () => {
    const before = structuredClone(grid);
    expect(liftOffsets(grid, [box("a", 0, 0, 660, 0, 300), box("b", 0, 672, 1000, 0, 48, true), box("c", 1, 0, 660, 312, 612)], lines).size).toBe(0);
    expect(grid).toEqual(before);
  });

  it("a card spanning two columns moves up only when both cards above it are folded, even with column 3 open", () => {
    const above = [box("a1", 0, 0, 330, 0, 40, true), box("a2", 0, 342, 660, 0, 300), box("b", 0, 672, 1000, 0, 300)];
    const c = box("c", 1, 0, 660, 312, 612);
    expect(liftOffsets(grid, [...above, c], lines).size).toBe(0);
    above[1] = box("a2", 0, 342, 660, 0, 56, true);
    expect(liftOffsets(grid, [...above, c], lines).get("c")).toBe(244);
  });

  it("authored empty space alone never moves anything", () => {
    expect(liftOffsets(grid, [box("b", 0, 672, 1000, 0, 300), box("c", 1, 0, 660, 312, 612)], lines).size).toBe(0);
  });

  it("follows stacks: a sub-row looks at the sub-row above it, a row below at the stack's bottom sub-row", () => {
    const stacked: PageGridSpec = { rows: [row([5000, 5000], [{ x: 0, w: 1, rows: [{ height: 140, cols: [10000], merges: [] }, { height: 140, cols: [10000], merges: [] }] }]), row([10000])] };
    const stackLines = new Map<string, LineBox>([
      ["0", { top: 0, bottom: 300 }],
      [lineKey({ y: 0, at: 0, sub: 0 }), { top: 0, bottom: 144 }],
      [lineKey({ y: 0, at: 0, sub: 1 }), { top: 156, bottom: 300 }],
      ["1", { top: 312, bottom: 612 }],
    ]);
    const top: PlacedBox = { ...box("top", 0, 0, 490, 0, 40, true), at: 0, sub: 0 };
    const bottom: PlacedBox = { ...box("bottom", 0, 0, 490, 156, 300), at: 0, sub: 1 };
    const right = box("right", 0, 510, 1000, 0, 40, true);
    const under = box("under", 1, 0, 1000, 312, 612);
    const lifts = liftOffsets(stacked, [top, bottom, right, under], stackLines);
    // The stack's lower sub-row moves up under the folded upper one…
    expect(lifts.get("bottom")).toBe(104);
    // …but it is open, so the row below stays: an open card above it.
    expect(lifts.has("under")).toBe(false);
    const folded = liftOffsets(stacked, [top, { ...bottom, bottom: 196, folded: true }, right, under], stackLines);
    // Both stack rows and the right cell folded: the row below follows the moved stack row up.
    expect(folded.get("under")).toBe(300 - (196 - 104));
  });

  it("on a phone's one column, reduces to moving up when the card above is folded", () => {
    const phone: PageGridSpec = { rows: [row([10000]), row([10000])] };
    expect(liftOffsets(phone, [box("a", 0, 0, 360, 0, 40, true), box("c", 1, 0, 360, 312, 612)], lines).get("c")).toBe(260);
  });
});

describe("Notes collapsible", () => {
  beforeEach(() => window.localStorage.clear());

  it("a Notes organizer with Collapsible on shows a chevron, folds to its header and remembers it", async () => {
    const user = userEvent.setup();
    const mount = () =>
      render(
        <TestAuth>
          <BlockFoldConfigContext.Provider value={{ allowed: true, start: "open", stamp: "s1" }}>
            <NotesFold label="Kitchen notes" foldKey="note-1.note"><p>Prep at 3</p></NotesFold>
          </BlockFoldConfigContext.Provider>
        </TestAuth>,
      );
    const first = mount();
    expect(screen.getByText("Prep at 3")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Fold Kitchen notes" }));
    expect(screen.getByText("Prep at 3", { selector: "p" })).not.toBeVisible();
    // Folded, its one-line summary shows beside the title.
    expect(screen.getByText("Prep at 3", { selector: ".organizer-fold__summary" })).toBeVisible();
    first.unmount();
    mount();
    expect(screen.getByRole("button", { name: "Unfold Kitchen notes" })).toHaveAttribute("aria-expanded", "false");
  });

  it("always folds, but adds no fold of its own when its card already folds", () => {
    render(
      <TestAuth>
        <NotesFold label="Notes" foldKey="n.notes"><p>Plain</p></NotesFold>
        <BlockFoldConfigContext.Provider value={{ allowed: true, start: "open" }}>
          <NotesFold label="Lead notes" foldKey="lead.notes"><Section title="Comments"><p>Called</p></Section></NotesFold>
        </BlockFoldConfigContext.Provider>
      </TestAuth>,
    );
    expect(screen.getByRole("button", { name: "Fold Notes" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fold Lead notes" })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Fold / })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Fold Comments" })).toBeInTheDocument();
  });

  it("a card that mounts later claims the block without remounting what is already there", () => {
    let load: () => void = () => {};
    function Later() {
      const [loaded, setLoaded] = useState(false);
      load = () => setLoaded(true);
      return <div data-testid="kept">{loaded && <Section title="Drinks"><p>Packages</p></Section>}</div>;
    }
    render(<TestAuth><BlockFoldConfigContext.Provider value={{ allowed: true, start: "open" }}><NotesFold label="Drinks" foldKey="drinks.block"><Later /></NotesFold></BlockFoldConfigContext.Provider></TestAuth>);
    const kept = screen.getByTestId("kept");
    // Nothing inside folds yet: the block folds as a whole.
    expect(screen.getByRole("button", { name: "Fold Drinks" })).toBeInTheDocument();
    act(() => load());
    // The Section claims the block: one arrow, its own, and the same element.
    expect(screen.getAllByRole("button", { name: "Fold Drinks" })).toHaveLength(1);
    expect(screen.getByText("Packages")).toBeVisible();
    expect(screen.getByTestId("kept")).toBe(kept);
  });

  it("labels a note without a title by its first line", () => {
    expect(noteLabel(undefined, "\n  Call the florist\nthen the venue", "Note")).toBe("Call the florist");
    expect(noteLabel("Kitchen notes", "x", "Note")).toBe("Kitchen notes");
    expect(noteLabel("", "", "Note")).toBe("Note");
  });
});
