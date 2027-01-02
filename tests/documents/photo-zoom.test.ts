import { describe, expect, it } from "vitest";
import {
  drawingAt, drawingSize, FIT, keyView, MAX_ZOOM, nextLevel, panBy, percent, pinch, place, viewOfDrawing, wheelZoom, zoomAt,
  type Point, type View,
} from "../../src/features/documents/photo-zoom";

// A landscape photo on a stage that leaves room above and under it, and a tall one
// that leaves room at its sides.
const photo = { width: 1600, height: 800 };
const tall = { width: 600, height: 1200 };
const stage = { width: 1000, height: 700 };
// The point of the photo, from 0 to 1, drawn at a point of the stage.
const under = (view: View, at: Point, of = photo) => {
  const { left, top, width, height } = place(view, of, stage);
  return { x: (at.x - left) / width, y: (at.y - top) / height };
};
const near = (point: Point) => ({ x: expect.closeTo(point.x, 6) as number, y: expect.closeTo(point.y, 6) as number });

describe("fitting", () => {
  it("shows the whole photo in the middle of the stage", () => {
    expect(place(FIT, photo, stage)).toEqual({ left: 0, top: 100, width: 1000, height: 500 });
    expect(place(FIT, tall, stage)).toEqual({ left: 325, top: 0, width: 350, height: 700 });
  });
});

describe("zooming", () => {
  it("keeps the point under the pointer where it is", () => {
    const at = { x: 620, y: 300 };
    const zoomed = zoomAt(FIT, photo, stage, 4, at);
    expect(zoomed.zoom).toBe(4);
    expect(under(zoomed, at)).toEqual(near(under(FIT, at)));
    const further = zoomAt(zoomed, photo, stage, 2, at);
    expect(under(further, at)).toEqual(near(under(FIT, at)));
  });

  it("goes through the levels with the buttons, from the whole photo to 800%", () => {
    const levels = [1];
    while (levels.at(-1)! < MAX_ZOOM) levels.push(nextLevel(levels.at(-1)!, 1));
    expect(levels.map(percent)).toEqual(["100%", "150%", "200%", "300%", "400%", "600%", "800%"]);
    expect(nextLevel(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(nextLevel(2.7, -1)).toBe(2);
    expect(nextLevel(2.7, 1)).toBe(3);
    expect(nextLevel(1, -1)).toBe(1);
  });

  it("stays between the whole photo and the largest level", () => {
    expect(zoomAt(FIT, photo, stage, 100).zoom).toBe(MAX_ZOOM);
    expect(zoomAt({ zoom: 3, x: 0.2, y: 0.2 }, photo, stage, 0.1)).toEqual(FIT);
  });

  it("zooms in as the wheel turns away and out as it turns back", () => {
    const wheel = (deltaY: number, more: Partial<WheelEvent> = {}) => wheelZoom(2, { deltaY, deltaMode: 0, ctrlKey: false, ...more });
    expect(wheel(-100)).toBeGreaterThan(2);
    expect(wheel(100)).toBeLessThan(2);
    expect(wheel(-100) * wheel(100)).toBeCloseTo(4);
    // A wheel that counts in lines goes about as far, and one big turn no further than a few.
    expect(wheel(-5, { deltaMode: 1 })).toBeCloseTo(wheel(-100));
    expect(wheel(-5000)).toBe(wheel(-120));
    // A trackpad's pinch comes in small steps.
    expect(wheel(-4, { ctrlKey: true })).toBeGreaterThan(wheel(-4));
  });
});

describe("moving", () => {
  it("drags a zoomed photo along, up to its edges", () => {
    const zoomed = zoomAt(FIT, photo, stage, 4);
    const before = place(zoomed, photo, stage);
    const after = place(panBy(zoomed, photo, stage, { x: 120, y: -40 }), photo, stage);
    expect([after.left - before.left, after.top - before.top]).toEqual([expect.closeTo(120, 6), expect.closeTo(-40, 6)]);
    const corner = place(panBy(zoomed, photo, stage, { x: 1e6, y: 1e6 }), photo, stage);
    expect([corner.left, corner.top]).toEqual([expect.closeTo(0, 6), expect.closeTo(0, 6)]);
  });

  it("leaves a photo that fits in the middle", () => {
    expect(panBy(FIT, photo, stage, { x: 200, y: 200 })).toEqual(FIT);
    // Zoomed, but still lower than the stage: it moves to the sides alone.
    const wide = panBy(zoomAt(FIT, photo, stage, 1.2), photo, stage, { x: 50, y: 50 });
    expect(wide.x).toBeLessThan(0.5);
    expect(wide.y).toBe(0.5);
  });
});

describe("a pinch", () => {
  it("zooms by how far the fingers went apart, and the photo stays under them", () => {
    const from = [{ x: 400, y: 300 }, { x: 500, y: 300 }] as const;
    const to = [{ x: 350, y: 320 }, { x: 600, y: 320 }] as const;
    const pinched = pinch(FIT, photo, stage, from, to);
    expect(pinched.zoom).toBeCloseTo(2.5);
    expect(under(pinched, { x: 475, y: 320 })).toEqual(near(under(FIT, { x: 450, y: 300 })));
  });

  it("moves the photo when both fingers go the same way", () => {
    const zoomed = zoomAt(FIT, photo, stage, 3);
    const moved = pinch(zoomed, photo, stage, [{ x: 400, y: 300 }, { x: 500, y: 300 }], [{ x: 430, y: 310 }, { x: 530, y: 310 }]);
    expect(moved.zoom).toBeCloseTo(3);
    expect(moved).toEqual({ zoom: expect.closeTo(3), ...near(panBy(zoomed, photo, stage, { x: 30, y: 10 })) });
  });

  it("does nothing odd with both fingers on one spot", () => {
    const spot = { x: 300, y: 300 };
    expect(pinch(FIT, photo, stage, [spot, spot], [spot, { x: 400, y: 300 }])).toEqual(FIT);
  });
});

describe("the keyboard", () => {
  const press = (key: string, more: Partial<KeyboardEvent> = {}, view: View = { zoom: 2, x: 0.5, y: 0.5 }) =>
    keyView(view, photo, stage, { key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...more });
  it("zooms with + and -, fits with 0 and moves with Shift and an arrow", () => {
    expect(press("+")?.zoom).toBe(3);
    expect(press("=")?.zoom).toBe(3);
    expect(press("-")?.zoom).toBe(1.5);
    expect(press("0")).toEqual(FIT);
    expect(press("ArrowRight", { shiftKey: true })!.x).toBeGreaterThan(0.5);
    expect(press("ArrowUp", { shiftKey: true })!.y).toBeLessThan(0.5);
  });

  it("leaves the other keys alone: a plain arrow, the browser's zoom", () => {
    expect(press("ArrowRight")).toBeNull();
    expect(press("+", { ctrlKey: true })).toBeNull();
    expect(press("0", { metaKey: true })).toBeNull();
    expect(press("a")).toBeNull();
  });
});

describe("the drawing over the photo", () => {
  it("lies on the same spot of the photo at every zoom", () => {
    expect(drawingSize(photo)).toEqual({ width: 1000, height: 500 });
    expect(drawingSize(tall)).toEqual({ width: 500, height: 1000 });
    for (const [of, view] of [[photo, FIT], [photo, zoomAt(FIT, photo, stage, 4, { x: 200, y: 200 })], [tall, zoomAt(FIT, tall, stage, 2)]] as const) {
      const at = drawingAt(view, of, stage);
      const mark = { x: 300, y: 200 };
      const on = { x: (mark.x + at.scrollX) * at.zoom, y: (mark.y + at.scrollY) * at.zoom };
      const size = drawingSize(of);
      expect(under(view, on, of)).toEqual(near({ x: mark.x / size.width, y: mark.y / size.height }));
    }
  });

  it("follows a canvas that was moved on its own, and keeps it within the photo", () => {
    const view = zoomAt(FIT, photo, stage, 3, { x: 700, y: 300 });
    const back = viewOfDrawing(drawingAt(view, photo, stage), photo, stage);
    expect(back).toEqual({ zoom: expect.closeTo(3), ...near(view) });
    expect(viewOfDrawing({ scrollX: 500, scrollY: 900, zoom: 0.2 }, photo, stage)).toEqual(FIT);
  });
});
