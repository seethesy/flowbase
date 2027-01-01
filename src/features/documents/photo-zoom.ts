// What the photo viewer shows of a photo: the sums behind its buttons, the
// mouse wheel, a pinch, a drag and the keyboard. Sizes and points are in pixels
// of the stage, the part of the window the photo has.

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
// `zoom` is 1 when the whole photo fits the stage; `x` and `y` are the point of the
// photo, from 0 to 1 of its width and height, in the middle of the stage.
export type View = { zoom: number; x: number; y: number };
// Where the photo is drawn on the stage.
export type Place = Size & { left: number; top: number };

export const FIT: View = { zoom: 1, x: 0.5, y: 0.5 };
export const MAX_ZOOM = 8;
// The levels the zoom buttons and keys go through.
const LEVELS = [1, 1.5, 2, 3, 4, 6, MAX_ZOOM];

const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

export function place({ zoom, x, y }: View, photo: Size, stage: Size): Place {
  const scale = Math.min(stage.width / photo.width, stage.height / photo.height) * zoom;
  const width = photo.width * scale;
  const height = photo.height * scale;
  return { left: stage.width / 2 - x * width, top: stage.height / 2 - y * height, width, height };
}

// The nearest view that leaves no gap: a photo larger than the stage covers it, and
// one that fits stands in its middle.
function settled(view: View, photo: Size, stage: Size): View {
  const zoom = clamp(view.zoom, 1, MAX_ZOOM);
  const { width, height } = place({ ...view, zoom }, photo, stage);
  const middle = (at: number, size: number, room: number) => {
    const half = room / 2 / size;
    return half >= 0.5 ? 0.5 : clamp(at, half, 1 - half);
  };
  return { zoom, x: middle(view.x, width, stage.width), y: middle(view.y, height, stage.height) };
}

// Zooms to a level, keeping the photo's point under `at` where it is.
export function zoomAt(view: View, photo: Size, stage: Size, zoom: number, at: Point = { x: stage.width / 2, y: stage.height / 2 }): View {
  return moved(view, photo, stage, clamp(zoom, 1, MAX_ZOOM), at, at);
}

// Brings the photo's point under `from` to `to`, at another zoom.
function moved(view: View, photo: Size, stage: Size, zoom: number, from: Point, to: Point): View {
  const before = place(view, photo, stage);
  const after = place({ ...view, zoom }, photo, stage);
  return settled({
    zoom,
    x: (from.x - before.left) / before.width - (to.x - stage.width / 2) / after.width,
    y: (from.y - before.top) / before.height - (to.y - stage.height / 2) / after.height,
  }, photo, stage);
}

export const panBy = (view: View, photo: Size, stage: Size, by: Point): View =>
  moved(view, photo, stage, view.zoom, { x: 0, y: 0 }, by);

// Two fingers that went from one pair of points to another: the photo follows
// them, as far apart as they are.
export function pinch(view: View, photo: Size, stage: Size, from: readonly [Point, Point], to: readonly [Point, Point]): View {
  const middle = ([a, b]: readonly [Point, Point]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const apart = ([a, b]: readonly [Point, Point]) => Math.hypot(a.x - b.x, a.y - b.y);
  const spread = apart(from) > 0 ? apart(to) / apart(from) : 1;
  return moved(view, photo, stage, clamp(view.zoom * spread, 1, MAX_ZOOM), middle(from), middle(to));
}

// The level a turn of the wheel leads to. A trackpad's pinch arrives as a turn
// with Ctrl held, in much smaller steps.
export function wheelZoom(zoom: number, { deltaY, deltaMode, ctrlKey }: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">): number {
  const pixels = clamp(deltaMode === 0 ? deltaY : deltaY * (deltaMode === 1 ? 20 : 120), -120, 120);
  return clamp(zoom * Math.exp(-pixels * (ctrlKey ? 0.01 : 0.002)), 1, MAX_ZOOM);
}

export const nextLevel = (zoom: number, by: 1 | -1): number =>
  (by === 1 ? LEVELS.find((level) => level > zoom + 0.001) : LEVELS.findLast((level) => level < zoom - 0.001)) ?? (by === 1 ? MAX_ZOOM : 1);

// How far Shift and an arrow key move a zoomed photo.
const KEY_STEP = 80;
const arrows: Record<string, Point> = {
  ArrowLeft: { x: KEY_STEP, y: 0 }, ArrowRight: { x: -KEY_STEP, y: 0 }, ArrowUp: { x: 0, y: KEY_STEP }, ArrowDown: { x: 0, y: -KEY_STEP },
};
// What a key shows: + and - zoom, 0 fits, Shift with an arrow moves. Null for a key
// that isn't the viewer's, among them the browser's own zoom (with Ctrl or Cmd).
export function keyView(view: View, photo: Size, stage: Size, key: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey">): View | null {
  if (key.ctrlKey || key.metaKey || key.altKey) return null;
  if (key.key === "+" || key.key === "=") return zoomAt(view, photo, stage, nextLevel(view.zoom, 1));
  if (key.key === "-" || key.key === "_") return zoomAt(view, photo, stage, nextLevel(view.zoom, -1));
  if (key.key === "0") return FIT;
  return key.shiftKey && key.key in arrows ? panBy(view, photo, stage, arrows[key.key]) : null;
}

export const percent = (zoom: number) => `${Math.round(zoom * 100)}%`;

// The drawing over a photo has units of its own, 1,000 along the photo's longer
// side, so it lies on the same spot at every zoom and on every screen.
const DRAWING_SIDE = 1000;
export function drawingSize({ width, height }: Size): Size {
  const unit = DRAWING_SIDE / Math.max(width, height);
  return { width: width * unit, height: height * unit };
}
// Where the drawing library has its canvas: a point of the drawing is on the stage
// at (point + scroll) × zoom.
export type DrawingAt = { scrollX: number; scrollY: number; zoom: number };
export function drawingAt(view: View, photo: Size, stage: Size): DrawingAt {
  const { left, top, width } = place(view, photo, stage);
  const zoom = width / drawingSize(photo).width;
  return { scrollX: left / zoom, scrollY: top / zoom, zoom };
}
// The view for a canvas that was moved or zoomed on its own, kept within the photo.
export function viewOfDrawing({ scrollX, scrollY, zoom }: DrawingAt, photo: Size, stage: Size): View {
  const { width, height } = drawingSize(photo);
  const fit = place(FIT, photo, stage);
  return settled({
    zoom: (width * zoom) / fit.width,
    x: (stage.width / 2 / zoom - scrollX) / width,
    y: (stage.height / 2 / zoom - scrollY) / height,
  }, photo, stage);
}
