import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { fillStyle, GridLayout } from "../../src/app/live-edit/grid-layout";
import { newRow, type GridItem } from "../../shared/page-grid";

// A cell of free elements is drawn as one positioned area holding
// them at their % places, back to front; fill doesn't apply to them.

const items: GridItem[] = [
  { id: "notes", kind: "builtin", x: 0, y: 0, w: 1, h: 1, free: { x: 3000, y: 2000, w: 5000, h: 5000, z: 1 } },
  { id: "details", kind: "builtin", x: 0, y: 0, w: 1, h: 1, free: { x: 0, y: 0, w: 6000, h: 8000, z: 0 } },
  { id: "client", kind: "builtin", x: 1, y: 0, w: 1, h: 1 },
];

it("draws a cell's free elements in one area at their % places, back to front", () => {
  const { container } = render(
    <GridLayout
      grid={{ rows: [newRow([5000, 5000], 4000)] }}
      items={items}
      colGap={12}
      rowGap={12}
      className="page-grid"
      gridKey="page:test"
      renderItem={(item, place) => <div key={item.id} data-id={item.id} style={place.style} />}
    />,
  );
  const area = container.querySelector<HTMLElement>("[data-free-area]")!;
  expect(area.style.gridColumn).toBe("1 / span 1");
  expect(area.dataset.slotKey).toBe("0:0");
  const placed = [...area.querySelectorAll<HTMLElement>("[data-id]")];
  expect(placed.map((element) => element.dataset.id)).toEqual(["details", "notes"]);
  expect(placed[1].style).toMatchObject({ position: "absolute", left: "30%", top: "20%", width: "50%", height: "50%", zIndex: "2" });
  // The snapped element beside it fills its own cell as before.
  expect(container.querySelector<HTMLElement>('[data-id="client"]')!.style.gridColumn).toBe("2 / span 1");
});

it("Fill the whole space doesn't apply to a free element", () => {
  const grid = { rows: [newRow([10000], 4000)] };
  expect(fillStyle(items[0], grid, { y: 0 }, false)).toEqual({});
  expect(fillStyle(items[2], grid, { y: 0 }, false)).toEqual({ alignSelf: "stretch" });
  // Off, it keeps its row's set height in px at least.
  expect(fillStyle({ ...items[2], fill: false }, { rows: [newRow([10000], 480)] }, { y: 0 }, false)).toEqual({ alignSelf: "start", minHeight: 480 });
});
