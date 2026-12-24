// Where the action bar sits once a person has moved it: its centre as a share
// of the page area, so it keeps its place when the window changes size, kept
// per person on this device. With no place it rests at the bottom centre.

export type BarPlace = { x: number; y: number };
export type BarSize = { width: number; height: number };
export type Corner = { left: number; top: number };
export type Area = { left: number; top: number; right: number; bottom: number };

// The bar keeps this far from the page area's edges and from a bottom bar.
export const EDGE = 8;
// Closer to a side than this, the buttons' labels line up with their button
// instead of centring on it, so none is cut off.
const NEAR = 80;

const placeKey = (userId: string) => `flowbase.action-bar.place.${userId}`;
const isShare = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 1;

export function storedPlace(userId: string): BarPlace | null {
  try {
    const { x, y } = JSON.parse(localStorage.getItem(placeKey(userId)) ?? "{}") as Partial<BarPlace>;
    return isShare(x) && isShare(y) ? { x, y } : null;
  } catch {
    return null;
  }
}
export function storePlace(userId: string, place: BarPlace | null) {
  try {
    if (place) localStorage.setItem(placeKey(userId), JSON.stringify(place));
    else localStorage.removeItem(placeKey(userId));
  } catch {
    // Private mode: the place lasts for this page only.
  }
}

// `low` wins where there is no room for both.
const between = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
const inside = (area: Area, size: BarSize, { left, top }: Corner): Corner => ({
  left: between(left, area.left, area.right - size.width),
  top: between(top, area.top, area.bottom - size.height),
});
const share = (value: number, from: number, to: number) =>
  to > from ? Math.round(between((value - from) / (to - from), 0, 1) * 10_000) / 10_000 : 0.5;

// The place of a bar whose top left corner was dragged or stepped to `corner`.
export function placeAt(area: Area, size: BarSize, corner: Corner): BarPlace {
  const { left, top } = inside(area, size, corner);
  return {
    x: share(left + size.width / 2, area.left, area.right),
    y: share(top + size.height / 2, area.top, area.bottom),
  };
}

// The top left corner that shows a place: always fully inside the page area,
// and just above any of the page's bottom bars it would cover.
export function cornerOf(area: Area, size: BarSize, place: BarPlace, bottomBars: readonly Area[] = []): Corner {
  const corner = inside(area, size, {
    left: area.left + place.x * (area.right - area.left) - size.width / 2,
    top: area.top + place.y * (area.bottom - area.top) - size.height / 2,
  });
  // Lowest first: rising above one can bring the bar over the next.
  for (const bar of [...bottomBars].sort((a, b) => b.top - a.top)) {
    const covers = corner.left < bar.right && corner.left + size.width > bar.left
      && corner.top < bar.bottom && corner.top + size.height > bar.top;
    if (covers) corner.top = Math.max(area.top, bar.top - EDGE - size.height);
  }
  return corner;
}

// Which way the bar's labels, menus and panel open, so nothing is cut off:
// down from a bar in the upper half (`room` is the space there), and lined up
// with the side the bar is near.
export function opening(area: Area, size: BarSize, { left, top }: Corner) {
  const down = top + size.height / 2 < (area.top + area.bottom) / 2;
  const start = left - area.left;
  const end = area.right - left - size.width;
  return {
    down,
    room: Math.max(0, Math.floor(down ? area.bottom - top - size.height : top - area.top)),
    near: Math.min(start, end) >= NEAR ? undefined : start <= end ? "start" as const : "end" as const,
  };
}
