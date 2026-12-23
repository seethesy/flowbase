// @vitest-environment node
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { createImagePdf, rgbOf } from "../../src/features/documents/export/image-pdf";

// The PDF of page pictures, read back with pdf.js.

const paper = { width: 612, height: 792 };
// Rows of one colour, as a canvas gives them.
const band = (width: number, rows: number, [red, green, blue]: number[]) =>
  Uint8ClampedArray.from({ length: width * rows * 4 }, (_, at) => [red, green, blue, 255][at % 4]);

const read = async (parts: Uint8Array<ArrayBuffer>[]) =>
  getDocument({ data: new Uint8Array(await new Blob(parts).arrayBuffer()), isOffscreenCanvasSupported: false }).promise;

describe("a PDF of page pictures", () => {
  it("keeps the bands in order, a picture to a page at its size", async () => {
    const pdf = createImagePdf();
    pdf.startPage({ pixels: { width: 4, height: 6 }, paper, drawn: { width: 612, height: 700.5 } });
    pdf.addBand(band(4, 4, [200, 10, 10]));
    pdf.addBand(band(4, 2, [10, 10, 200]));
    await pdf.endPage();
    pdf.startPage({ pixels: { width: 2, height: 2 }, paper, drawn: paper });
    pdf.addBand(band(2, 2, [255, 255, 255]));
    await pdf.endPage();

    const document = await read(pdf.file());
    expect(document.numPages).toBe(2);
    const page = await document.getPage(1);
    expect(page.view).toEqual([0, 0, 612, 792]);
    const { fnArray, argsArray } = await page.getOperatorList();
    expect(argsArray[fnArray.indexOf(OPS.transform)]).toEqual([612, 0, 0, 700.5, 0, 91.5]);
    const name = argsArray[fnArray.indexOf(OPS.paintImageXObject)][0] as string;
    const picture = await new Promise<{ width: number; height: number; data: Uint8Array }>((resolve) => page.objs.get(name, resolve));
    expect([picture.width, picture.height]).toEqual([4, 6]);
    const channels = picture.data.length / 24;
    const pixel = (row: number) => [...picture.data.slice(row * 4 * channels, row * 4 * channels + 3)];
    expect([0, 3, 4, 5].map(pixel)).toEqual([[200, 10, 10], [200, 10, 10], [10, 10, 200], [10, 10, 200]]);
    await document.destroy();
  });

  it("refuses a page whose picture isn't whole", async () => {
    const pdf = createImagePdf();
    pdf.startPage({ pixels: { width: 4, height: 6 }, paper, drawn: paper });
    pdf.addBand(band(4, 2, [0, 0, 0]));
    await expect(pdf.endPage()).rejects.toThrow("isn't whole");
  });

  it("drops only what the pixels see through", () => {
    expect([...rgbOf(Uint8ClampedArray.from([1, 2, 3, 255, 4, 5, 6, 255]))]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
