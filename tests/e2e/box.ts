import { expect, type Locator } from "@playwright/test";

export type Box = { x: number; y: number; width: number; height: number };

// Where an element is on the page. An element has no box while it is redrawn,
// so one measurement can come back empty: this asks again until there is a
// box. `expect.poll` ends at the first error, so inside it measure with this
// and never with `(await locator.boundingBox())!`.
export async function boxOf(locator: Pick<Locator, "boundingBox">): Promise<Box> {
  const found: Box[] = [];
  await expect(async () => {
    const box = await locator.boundingBox();
    expect(box, "the element has a box").not.toBeNull();
    found[0] = box!;
  }).toPass({ timeout: 5_000 });
  return found[0];
}
