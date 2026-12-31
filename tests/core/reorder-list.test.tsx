import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { gapAt, LIST_MARGIN, movedTo, nearestHeadingGap, ReorderList } from "../../src/components/shared/reorder-list";

// The list ordered by a handle: where a drag lands, and the arrow keys.
const rows = [{ id: "a", name: "Buffet" }, { id: "b", name: "Plated" }, { id: "c", name: "Stations" }];
const handle = (name: string) => screen.getByRole("button", { name: `Reorder ${name}. Drag, or press the arrow keys.` });
const order = () => [...document.querySelectorAll("li")].map((row) => row.textContent);

function List({ save }: { save: (ids: string[]) => Promise<boolean> }) {
  const [kept, setKept] = useState(rows);
  return (
    <ReorderList rows={kept} label="Service Types" footer={<li>Internal</li>}
      onReorder={async (ids) => {
        const ok = await save(ids);
        if (ok) setKept(ids.map((id) => rows.find((row) => row.id === id)!));
        return ok;
      }}>
      {(row, grip) => <>{grip}<span>{row.name}</span></>}
    </ReorderList>
  );
}

describe("where a dragged row lands", () => {
  const rects = [0, 40, 80].map((top) => ({ top, bottom: top + 40, left: 0, right: 200 }));

  it("is before or after the row under the pointer, by the half it is on", () => {
    expect(gapAt(rects, { x: 20, y: 10 })).toBe(0);
    expect(gapAt(rects, { x: 20, y: 30 })).toBe(1);
    expect(gapAt(rects, { x: 20, y: 50 })).toBe(1);
    expect(gapAt(rects, { x: 20, y: 115 })).toBe(3);
  });

  it("is nowhere outside the list", () => {
    expect(gapAt(rects, { x: 20, y: -LIST_MARGIN - 1 })).toBeNull();
    expect(gapAt(rects, { x: 20, y: 120 + LIST_MARGIN + 1 })).toBeNull();
    expect(gapAt(rects, { x: 200 + LIST_MARGIN + 1, y: 50 })).toBeNull();
    expect(gapAt([], { x: 0, y: 0 })).toBeNull();
  });

  it("moves the row there and keeps the rest in order", () => {
    expect(movedTo(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(movedTo(["a", "b", "c"], "a", 2)).toEqual(["b", "a", "c"]);
    expect(movedTo(["a", "b", "c"], "a", 3)).toEqual(["b", "c", "a"]);
    expect(movedTo(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
    expect(movedTo(["a", "b", "c"], "b", 2)).toEqual(["a", "b", "c"]);
  });
});

describe("a handle's arrow keys", () => {
  it("move the row one place, save it, say where it is and keep the focus", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(<List save={save} />);
    handle("Buffet").focus();
    await act(async () => { fireEvent.keyDown(handle("Buffet"), { key: "ArrowDown" }); });
    expect(save).toHaveBeenCalledWith(["b", "a", "c"]);
    // The rows after the ordered ones stay last.
    expect(order()).toEqual(["Plated", "Buffet", "Stations", "Internal"]);
    expect(screen.getByText("Buffet is now 2 of 3.")).toBeInTheDocument();
    expect(handle("Buffet")).toHaveFocus();
    await act(async () => { fireEvent.keyDown(handle("Buffet"), { key: "ArrowUp" }); });
    expect(order()).toEqual(["Buffet", "Plated", "Stations", "Internal"]);
  });

  it("do nothing past either end", () => {
    const save = vi.fn();
    render(<List save={save} />);
    fireEvent.keyDown(handle("Buffet"), { key: "ArrowUp" });
    fireEvent.keyDown(handle("Stations"), { key: "ArrowDown" });
    expect(save).not.toHaveBeenCalled();
  });

  it("save the last place after quick presses, one save at a time", async () => {
    const answers: ((ok: boolean) => void)[] = [];
    const save = vi.fn(() => new Promise<boolean>((resolve) => { answers.push(resolve); }));
    render(<List save={save} />);
    fireEvent.keyDown(handle("Buffet"), { key: "ArrowDown" });
    fireEvent.keyDown(handle("Buffet"), { key: "ArrowDown" });
    expect(order()).toEqual(["Plated", "Stations", "Buffet", "Internal"]);
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => answers[0](true));
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(["b", "c", "a"]);
    await act(async () => answers[1](true));
    expect(order()).toEqual(["Plated", "Stations", "Buffet", "Internal"]);
  });

  it("put the row back when the save is refused", async () => {
    render(<List save={async () => false} />);
    await act(async () => { fireEvent.keyDown(handle("Buffet"), { key: "ArrowDown" }); });
    expect(order()).toEqual(["Buffet", "Plated", "Stations", "Internal"]);
  });
});

describe("rows under headings", () => {
  const start = [
    { id: "x", name: "Chair" },
    { id: "A", name: "Decor", heading: true }, { id: "a", name: "Linen" }, { id: "b", name: "Napkin" },
    { id: "B", name: "Buffet", heading: true }, { id: "c", name: "Lamp" },
  ];
  function Grouped({ save, fixed = false }: { save: (ids: string[], id: string) => Promise<boolean>; fixed?: boolean }) {
    const [shown, setShown] = useState(start);
    return (
      <ReorderList rows={shown} label="Things" fixed={fixed} rowProps={(row) => ({ "data-kind": row.heading ? "heading" : "row", className: row.heading ? "band" : undefined })}
        onReorder={async (ids, id) => {
          const ok = await save(ids, id);
          if (ok) setShown(ids.map((each) => start.find((row) => row.id === each)!));
          return ok;
        }}>
        {(row, grip) => <>{grip}{row.name}</>}
      </ReorderList>
    );
  }
  const press = (name: string, key: string) => act(async () => { fireEvent.keyDown(handle(name), { key }); });

  it("move with their heading, which lands only before another heading or last", () => {
    const ids = start.map((row) => row.id);
    expect(movedTo(ids, "A", 6, 3)).toEqual(["x", "B", "c", "A", "a", "b"]);
    expect(movedTo(ids, "B", 1, 2)).toEqual(["x", "B", "c", "A", "a", "b"]);
    expect(movedTo(ids, "A", 2, 3)).toEqual(ids);
    expect([0, 1, 2, 3, 5, 6].map((gap) => nearestHeadingGap(start, gap))).toEqual([1, 1, 1, 4, 4, 6]);
  });

  it("go under the heading they are put below, and the place is said within it", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(<Grouped save={save} />);
    await press("Napkin", "ArrowDown");
    expect(save).toHaveBeenLastCalledWith(["x", "A", "a", "B", "b", "c"], "b");
    expect(screen.getByText("Napkin is now 1 of 2 in Buffet.")).toBeInTheDocument();
    await press("Linen", "ArrowUp");
    expect(save).toHaveBeenLastCalledWith(["x", "a", "A", "B", "b", "c"], "a");
    expect(screen.getByText("Linen is now 2 of 2.")).toBeInTheDocument();
  });

  it("a heading's arrow keys take it past one whole section, and not above the rows under none", async () => {
    const save = vi.fn().mockResolvedValue(true);
    render(<Grouped save={save} />);
    await press("Decor", "ArrowUp");
    expect(save).not.toHaveBeenCalled();
    await press("Decor", "ArrowDown");
    expect(save).toHaveBeenLastCalledWith(["x", "B", "c", "A", "a", "b"], "A");
    expect(screen.getByText("Decor is now 2 of 2.")).toBeInTheDocument();
    expect(order()).toEqual(["Chair", "Buffet", "Lamp", "Decor", "Linen", "Napkin"]);
  });

  it("saves the moves of different rows one after another, none of them lost", async () => {
    const answers: ((ok: boolean) => void)[] = [];
    const save = vi.fn(() => new Promise<boolean>((resolve) => { answers.push(resolve); }));
    render(<Grouped save={save} />);
    fireEvent.keyDown(handle("Chair"), { key: "ArrowDown" });
    fireEvent.keyDown(handle("Napkin"), { key: "ArrowDown" });
    fireEvent.keyDown(handle("Napkin"), { key: "ArrowDown" });
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => answers[0](true));
    await act(async () => answers[1](true));
    expect(save.mock.calls).toEqual([[["A", "x", "a", "b", "B", "c"], "x"], [["A", "x", "a", "B", "c", "b"], "b"]]);
    expect(order()).toEqual(["Decor", "Chair", "Linen", "Buffet", "Lamp", "Napkin"]);
  });

  it("have no handles while the order is fixed, and carry their own attributes", () => {
    render(<Grouped save={vi.fn()} fixed />);
    expect(screen.queryByRole("button")).toBeNull();
    expect([...document.querySelectorAll("li.band")].map((row) => row.getAttribute("data-kind"))).toEqual(["heading", "heading"]);
  });
});
