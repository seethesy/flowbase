import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { gapAt, LIST_MARGIN, movedTo, ReorderList } from "../../src/components/shared/reorder-list";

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
