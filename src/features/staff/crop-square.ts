// The square of a picture a person keeps, in the picture's own pixels.
export type Crop = { x: number; y: number; side: number };

export const MAX_ZOOM = 4;

const between = (value: number, most: number) => Math.min(Math.max(value, 0), Math.max(most, 0));

// Never past the picture's edges.
export const clampCrop = ({ x, y, side }: Crop, width: number, height: number): Crop =>
  ({ side, x: between(x, width - side), y: between(y, height - side) });

// The largest square, in the middle.
export function startCrop(width: number, height: number): Crop {
  const side = Math.min(width, height);
  return { side, x: (width - side) / 2, y: (height - side) / 2 };
}
