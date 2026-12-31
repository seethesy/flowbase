import { describe, expect, it } from "vitest";
import type { BeoContent } from "../../shared/beo";
import type { BoxItem, Layout, LayoutItem, TextItem } from "../../shared/doc-layout";
import type { DocImage } from "../../shared/doc-model";
import { renderPdf } from "../../shared/doc-pdf";
import { baseBeoContent, plainBeoContent } from "../../shared/document-template";
import { buildProposalModel, layoutToChange, type RenderInput } from "../../shared/proposal-model";
import { withLines } from "../../shared/section-layout";
import { beoLineKey } from "../../shared/structured-beo";
import { sampleBeo, sampleBeoContent } from "../../src/features/documents/render/sample-beo";
import { colorsIn } from "../fixtures/documents/pdf-colors";
import { grayPicture, picture, pixelsOf } from "../fixtures/documents/pixels";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// A BEO printed in black and white: the color one's pages with no color in them and
// no dark areas.

const ID = "00000000-0000-4000-8000-0000000000be";
const colorful = () => picture(24, 16, (x, y) => [200, (x * 9) % 256, (y * 14) % 256]);
// White words on nothing, as a logo for a dark band is.
const lightLogo = () => picture(20, 10, (x, y) => (x > 4 && x < 15 && y > 2 && y < 7 ? [250, 244, 230] : [0, 0, 0, 0]));

function beoOf({ content = baseBeoContent(), change = () => {}, input = () => {} }: {
  content?: RenderInput["template"]["content"]; change?: (content: BeoContent) => void; input?: (input: RenderInput) => void;
} = {}) {
  const event = sampleBeoContent();
  change(event);
  const made = { ...sampleBeo({ id: ID, templateId: ID, number: 1, content }, event), salesperson: { name: "Sam Sample", title: "Event Designer", phone: "(202) 555-0100", email: "sam@example.com" }, marks: { of: "document" } } as RenderInput;
  const images = made.images!;
  const photos = new Map([...images.photos ?? []].map(([id]) => [id, colorful()] as const));
  made.images = { ...images, logo: lightLogo(), watermark: colorful(), photos, inserts: new Map([...images.inserts ?? []].map(([id]) => [id, colorful()] as const)) };
  input(made);
  return made;
}
const inColor = (input: RenderInput) => renderPdf(buildProposalModel(input), nodeFonts, "Sample CRM");
const inGray = (input: RenderInput) => renderPdf(buildProposalModel(input), nodeFonts, "Sample CRM", "BEO", grayPicture);

const items = (layout: Layout) => layout.pages.flatMap((page) => page.items);
const dark = (hex: string) => parseInt(hex.slice(0, 2), 16);
const texts = (all: readonly LayoutItem[]) => all.filter((one): one is TextItem => one.kind === "text");
const boxes = (all: readonly LayoutItem[]) => all.filter((one): one is BoxItem => one.kind === "box");
const around = (all: readonly LayoutItem[], word: string) => {
  const text = texts(all).find((one) => one.text === word)!;
  return boxes(all).filter((box) => box.x <= text.x && box.x + box.w >= text.x + text.width && box.y < text.y && box.y + box.h > text.y).sort((a, b) => a.w - b.w)[0];
};
const placed = (layout: Layout) => ({ pages: layout.pages.length, sections: layout.sections.map(({ id, page, x, y, h }) => ({ id, page, x, y, h })) });

const crowded = {
  change: (content: BeoContent) => {
    const [shift] = content.staff.shifts;
    shift.slots = Array.from({ length: 20 }, (_, index) => ({ ...shift.slots[0], id: `57000000-0000-4000-8000-${String(index).padStart(12, "0")}`, label: `Server ${index + 1}` }));
  },
  input: ({ document }: RenderInput) => {
    const [row] = document.beo!.timeline;
    document.beo!.timeline = Array.from({ length: 24 }, (_, index) => ({ ...row, id: `71000000-0000-4000-8000-${String(index).padStart(12, "0")}`, what: `Moment ${index + 1}` }));
  },
};
const short = {
  change: (content: BeoContent) => {
    content.foodSetup.courses = content.foodSetup.courses.slice(0, 1);
    content.pullLists = [];
    content.pullTables = [];
  },
  input: ({ document }: RenderInput) => { document.beo!.timeline = document.beo!.timeline.slice(0, 3); },
};
const admins = () => {
  const content = baseBeoContent();
  content.style.colors = { ...content.style.colors!, header: "#5b1f7a", heading: "#0b6e8f", tint: "#ffe28a", highlight: "#ffd1f0" } as NonNullable<typeof content.style.colors>;
  return content;
};
// Dishes someone gave a color and a highlight in Layout.
const styled = () => {
  const input = beoOf();
  const layout = withLines(layoutToChange(input), input.document.catering.menuItems.map(beoLineKey.menu), { color: "#b42318", highlight: "#fff2a8" });
  return { ...input, document: { ...input.document, layout } };
};
const kinds: [string, () => RenderInput][] = [
  ["a short BEO", () => beoOf(short)],
  ["a full BEO", () => beoOf()],
  ["a BEO too full for its first page", () => beoOf(crowded)],
  ["a BEO of the plain template", () => beoOf({ content: plainBeoContent() })],
  ["a BEO in an Admin's own colors", () => beoOf({ content: admins() })],
  ["a BEO with colored and highlighted lines", styled],
];

describe("a BEO in black and white", () => {
  it.each(kinds)("holds no color and no area darker than light gray: %s", async (_, make) => {
    const color = await colorsIn((await inColor(make())).bytes);
    expect(color.operators).toEqual(["RG", "rg"]);
    const { bytes, layout } = await inGray(make());
    const gray = await colorsIn(bytes);
    expect(gray.operators.every((name) => name === "g" || name === "G"), gray.operators.join(" ")).toBe(true);
    expect(gray.colored).toBe(0);
    expect(gray.pictures).toBeGreaterThan(0);
    expect(gray.pictures).toBe(color.pictures);
    expect(color.colored).toBeGreaterThan(0);
    // Every area but a dot, and every word dark enough to read.
    const areas = items(layout).filter((one) => one.kind === "rect" || (one.kind === "box" && !one.dot)).map((one) => dark((one as BoxItem).fill));
    expect(Math.min(...areas)).toBeGreaterThanOrEqual(0xe8);
    expect(Math.max(...texts(items(layout)).map((one) => dark(one.color)))).toBeLessThanOrEqual(0x66);
  });

  it.each(kinds)("has the color BEO's pages, with each section in its place: %s", async (_, make) => {
    const [color, gray] = [(await inColor(make())).layout, (await inGray(make())).layout];
    expect(placed(gray)).toEqual(placed(color));
    const words = (layout: Layout) => layout.pages.map((page) => texts(page.items).map((one) => one.text));
    expect(words(gray)).toEqual(words(color));
  });

  it("tells apart an open place, an allergy, a dietary need and a key moment", async () => {
    const all = items((await inGray(beoOf())).layout);
    const [allergy, dietary, open] = ["Nut Allergy", "Vegan", "OPEN"].map((word) => around(all, word));
    for (const one of [allergy, dietary, open]) expect(one).toMatchObject({ fill: "ffffff" });
    expect(allergy.width).toBeGreaterThan(dietary.width);
    expect(dark(allergy.color)).toBeLessThan(dark(dietary.color));
    expect(open.width).toBeGreaterThan(0);
    // Square corners where a tag's are round.
    expect(open.r).toBeLessThan(allergy.r);
    expect(texts(all).find((one) => one.text === "OPEN")!.face).toBe("body-bold");
    const level = (word: string) => {
      const text = texts(all).find((one) => one.text === word)!;
      return {
        dot: boxes(all).find((box) => box.dot && Math.abs(box.y + box.h / 2 - text.y) < 6)!.fill, bold: text.face === "body-bold",
        band: all.some((one) => one.kind === "rect" && one.fill === "ececec" && one.x === text.x && one.y < text.y && one.y + one.h > text.y),
      };
    };
    const [moment, key] = [level("Guests Arrive"), level("Toast")];
    expect(moment).toEqual({ dot: "ffffff", bold: false, band: false });
    expect(key).toEqual({ dot: "7d7d7d", bold: true, band: true });
  });

  it("puts a thin line under the header and the table heads in place of their fill", async () => {
    const { layout } = await inGray(beoOf());
    for (const page of layout.pages) {
      expect(page.items.some((one) => one.kind === "rect" && one.w === 612)).toBe(false);
      expect(page.items.some((one) => one.kind === "line" && one.y1 === one.y2 && one.y1 < 100 && one.x2 - one.x1 > 500)).toBe(true);
    }
    const [head] = texts(items(layout)).filter((one) => one.text === "POSITION");
    expect(items(layout).some((one) => one.kind === "line" && one.color === "8c8c8c" && one.y1 === one.y2 && one.y1 > head.y && one.y1 < head.y + 8 && one.x1 < head.x)).toBe(true);
  });

  it("keeps a light logo visible on the white header, and every other picture as light as it was", async () => {
    const pictures: { image: DocImage; onBanner: boolean }[] = [];
    await renderPdf(buildProposalModel(beoOf()), nodeFonts, "Sample CRM", "BEO", async (image, onBanner) => {
      const gray = await grayPicture(image, onBanner);
      pictures.push({ image: gray!, onBanner });
      return gray;
    });
    const visible = (image: DocImage) => {
      const pixels = pixelsOf(image)!;
      return Array.from({ length: pixels.length / 4 }, (_, at) => at * 4).filter((at) => pixels[at + 3] > 0).map((at) => pixels[at]);
    };
    const [logo] = pictures.filter((one) => one.onBanner);
    expect(Math.max(...visible(logo.image))).toBeLessThan(0x33);
    // A dark logo, or one with its own background, stays as it is.
    for (const made of [picture(8, 8, (x) => (x > 3 ? [20, 40, 30] : [0, 0, 0, 0])), picture(8, 8, (x) => (x > 5 ? [20, 40, 30] : [255, 255, 255]))]) {
      const before = visible((await grayPicture(made, false))!);
      expect(visible((await grayPicture(made, true))!)).toEqual(before);
    }
    expect(visible((await grayPicture(lightLogo(), false))!)[0]).toBeGreaterThan(0xe0);
  });

  it("leaves the color BEO as it was", async () => {
    const input = beoOf();
    const before = await inColor(input);
    await inGray(input);
    expect(Buffer.from((await inColor(input)).bytes).equals(Buffer.from(before.bytes))).toBe(true);
  });
});
