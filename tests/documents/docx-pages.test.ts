import { renderAsync } from "docx-preview";
import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LONG_PROPOSAL_LAST_LINE, LONG_PROPOSAL_PAGES, syntheticLongProposal, syntheticProposalTemplate } from "../fixtures/proposals/synthetic-proposal-template";
import { nextTabStop, withDocxPages } from "../../src/features/documents/export/docx-pages";
import { createImagePdf } from "../../src/features/documents/export/image-pdf";
import { docxToPdf } from "../../src/features/documents/export/html-pdf";
import { pictureAddress, pictureOf } from "../../src/features/documents/export/page-picture";
import { inSteps } from "../../src/features/documents/export/steps";

// A Word file drawn page by page. jsdom has no layout and draws nothing: places are
// given by hand, and what is checked is which pages are made and what they say.
// proposal-loading.spec.ts draws the same file in a browser.

const file = (bytes: Uint8Array) => new Blob([bytes as BlobPart]);
const said = (node: Node) => (node.textContent ?? "").replace(/\s+/g, " ").trim();

// The pages as docx-preview alone makes them.
async function plainly(bytes: Uint8Array) {
  const host = document.createElement("div");
  await renderAsync(file(bytes), host, host, { inWrapper: false, breakPages: true, renderHeaders: true, renderFooters: true, useBase64URL: true });
  return [...host.querySelectorAll("section.docx")].map(said);
}
const drawing = (address: string) => {
  const [type, markup] = [address.slice(0, address.indexOf(",")), address.slice(address.indexOf(",") + 1)];
  expect(type).toBe("data:image/svg+xml;charset=utf-8");
  return new DOMParser().parseFromString(decodeURIComponent(markup), "image/svg+xml");
};
const sayingOf = (picture: Document) => said(picture.querySelector("foreignObject")!);

// jsdom loads no pictures, so none is ever complete.
Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
Range.prototype.getBoundingClientRect = () => new DOMRect();
// Nor does it know what stands before an element: the numbers of the numbered list,
// which count one up each.
const styleOf = window.getComputedStyle.bind(window);
window.getComputedStyle = (element, which) => {
  if (!which) return styleOf(element);
  const list = which === "::before" && [...element.classList].find((name) => /-num-2-0$/.test(name));
  const values: Record<string, string> = list ? { display: "inline", content: `counter(${list}, decimal) "."`, "counter-increment": `${list} 1` } : { content: "none" };
  return { getPropertyValue: (name: string) => values[name] ?? "" } as CSSStyleDeclaration;
};
const place = (element: Element, top: number, height: number) => {
  element.getBoundingClientRect = () => ({ top, left: 0, width: 816, height, right: 816, bottom: top + height, x: 0, y: top, toJSON: () => ({}) });
};

describe("a Word file laid out", () => {
  it.each([["the template", syntheticProposalTemplate()], ["three full pages", syntheticLongProposal()]])("has the pages and the text docx-preview gives it: %s", async (_name, bytes) => {
    const pages = await withDocxPages(file(bytes), undefined, async (docx) => docx.pages.map(said));
    // A tab is one space wide until it is set.
    expect(pages).toEqual(await plainly(bytes));
  });

  // The picture of a page has only the fonts of the device, so a web font would be
  // measured here and another one drawn.
  it("lays text with no font of its own out in Word's, not in the app's web font", async () => {
    const font = await withDocxPages(file(syntheticLongProposal()), undefined, async ({ pages }) => pages[0].parentElement!.style.fontFamily);
    expect(font).toContain("Times New Roman");
  });

  it("leaves nothing on the page afterwards", async () => {
    await withDocxPages(file(syntheticProposalTemplate()), undefined, async ({ pages }) => {
      expect(pages[0].isConnected).toBe(true);
    });
    expect(document.body.children).toHaveLength(0);
  });

  it("stops when the page is left", async () => {
    const stop = new AbortController();
    const run = vi.fn();
    const made = withDocxPages(file(syntheticProposalTemplate()), stop.signal, run);
    stop.abort();
    await expect(made).rejects.toMatchObject({ name: "AbortError" });
    expect(run).not.toHaveBeenCalled();
    expect(document.body.children).toHaveLength(0);
  });

  it("says so when the file isn't a Word file", async () => {
    await expect(withDocxPages(new Blob(["not a Word file"]), undefined, async () => 1)).rejects.toThrow("This Word file can't be read.");
  });

  it("keeps two files laid out at once apart", async () => {
    const names = await Promise.all([1, 2].map(() => withDocxPages(file(syntheticLongProposal()), undefined, async ({ pages, counters }) => [pages[0].className, counters])));
    expect(new Set(names.map(([name]) => name)).size).toBe(2);
    for (const [name, counters] of names) expect(counters).toEqual(new Map([[`${name}-num-2-0`, 0]]));
  });
});

describe("a tab", () => {
  const at = (position: string, style = "left", leader = "none") => ({ position, style, leader });
  it("goes to the paragraph's next stop, then to the default ones", () => {
    expect(nextTabStop([at("300pt", "right", "dot"), at("100pt")], "36pt", 450, 120)).toMatchObject({ pos: 300, style: "right", leader: "dot" });
    expect(nextTabStop([at("100pt")], "36pt", 450, 120)).toMatchObject({ pos: 136, style: "left" });
    expect(nextTabStop(undefined, "36pt", 450, 40)).toMatchObject({ pos: 72 });
  });
  it("passes a cleared stop and stays where nothing follows", () => {
    expect(nextTabStop([at("200pt", "clear"), at("250pt")], "36pt", 450, 120)).toMatchObject({ pos: 250 });
    expect(nextTabStop([at("100pt")], undefined, 450, 120)).toBeNull();
  });
});

describe("the picture of a page", () => {
  it("says what the page says", async () => {
    await withDocxPages(file(syntheticLongProposal()), undefined, async ({ pages, counters }) => {
      for (const page of pages) {
        for (const element of page.querySelectorAll("*")) place(element, 0, 20);
        place(page, 0, 1056);
        const picture = drawing(pictureAddress(await inSteps(pictureOf(page, counters, new Map())), 0, 1056));
        expect(picture.querySelector("parsererror")).toBeNull();
        expect(sayingOf(picture)).toBe(said(page));
        // Tables, their cells and the logo come along.
        expect(picture.querySelectorAll("table")).toHaveLength(1);
        expect(picture.querySelectorAll("td")).toHaveLength(12);
        expect(picture.querySelector("img")?.getAttribute("src")).toMatch(/^data:/);
      }
    });
  }, 20_000);

  it("holds only the blocks that reach into its part of a long page, and counts on from the ones before", async () => {
    await withDocxPages(file(syntheticLongProposal()), undefined, async ({ pages: [page], counters }) => {
      const blocks = [...page.querySelector("article")!.children];
      for (const element of page.querySelectorAll("*")) place(element, 0, 0);
      blocks.forEach((block, index) => place(block, index * 100, 100));
      place(page, 0, blocks.length * 100);
      const picture = await inSteps(pictureOf(page, counters, new Map()));
      const list = blocks.findIndex((block) => said(block) === "Return part 1");
      const whole = drawing(pictureAddress(picture, 0, blocks.length * 100));
      const part = drawing(pictureAddress(picture, list * 100, list * 100 + 150));
      expect(sayingOf(whole)).toBe(said(page.querySelector("article")!));
      expect(sayingOf(part)).toBe(blocks.slice(list, list + 2).map(said).join(""));
      // "Confirm part 1", left out, was number 1.
      const numbers = (picture: Document) => picture.querySelector("foreignObject > div")!.getAttribute("style");
      const [[counter]] = [...page.innerHTML.matchAll(/docx-\d+-num-2-0/g)];
      expect(numbers(whole)).toContain(`counter-reset:${counter} 0`);
      expect(numbers(part)).toContain(`counter-reset:${counter} 1`);
      expect(part.querySelector("style")!.textContent).toContain(`content:counter(${counter}, decimal) "."`);
    });
  });

  it("keeps a box placed from the page where it is, though its paragraph is drawn on its own", async () => {
    const page = document.createElement("section");
    page.style.position = "relative";
    page.innerHTML = '<article><p>First</p><p>Second<span style="position:absolute;left:400px;top:130px">Box<b style="position:absolute;left:5px;top:6px">inside</b></span></p></article>';
    document.body.append(page);
    // jsdom leaves the usual position unsaid.
    for (const element of page.querySelectorAll<HTMLElement>("article, p")) element.style.position = "static";
    place(page, 0, 1056);
    for (const element of page.querySelectorAll("*")) place(element, 0, 50);
    place(page.querySelectorAll("p")[1], 100, 50);
    const picture = drawing(pictureAddress(await inSteps(pictureOf(page, new Map(), new Map())), 0, 1056));
    page.remove();
    // From its own paragraph, 100 pixels down the page.
    expect(picture.querySelector("span")!.getAttribute("style")).toContain("left:400px;top:30px;right:auto;bottom:auto");
    expect(picture.querySelector("b")!.getAttribute("style") ?? "").not.toContain("top:");
  });

  // Text drawn smaller than it is laid out would pull the prices at a tab stop to the left.
  it("draws text as big as it is laid out, to a fraction of a pixel", async () => {
    const page = document.createElement("section");
    page.innerHTML = '<article><p style="font-size:14.667px">Mock crostini</p></article>';
    document.body.append(page);
    for (const element of [page, ...page.querySelectorAll("*")]) place(element, 0, 50);
    const picture = drawing(pictureAddress(await inSteps(pictureOf(page, new Map(), new Map())), 0, 50));
    page.remove();
    const name = picture.querySelector("p")!.getAttribute("class");
    const size = Number(new RegExp(`\\.${name}\\{[^}]*font-size:([\\d.]+)px`).exec(picture.querySelector("style")!.textContent!)?.[1]);
    expect(size).toBeLessThan(14.667);
    expect(size).toBeGreaterThan(14.6);
  });

  it("escapes what the document says, and leaves out what a picture can't hold", async () => {
    const page = document.createElement("section");
    page.innerHTML = '<article><p id="x" onclick="1">Fish &amp; chips &lt;b&gt; <a href="https://example.com">here</a>\u0007</p></article>';
    document.body.append(page);
    for (const element of [page, ...page.querySelectorAll("*")]) place(element, 0, 50);
    const picture = drawing(pictureAddress(await inSteps(pictureOf(page, new Map(), new Map())), 0, 50));
    page.remove();
    expect(sayingOf(picture)).toBe("Fish & chips <b> here");
    expect(picture.querySelector("[id], [onclick], [href]")).toBeNull();
  });
});

vi.mock("../../src/features/documents/export/image-pdf-writer", () => ({
  startImagePdf: () => {
    const pdf = createImagePdf();
    return { ...pdf, file: async () => new Blob(pdf.file() as BlobPart[], { type: "application/pdf" }), close: () => undefined };
  },
}));

describe("a Word file as a PDF", () => {
  const drawn: string[] = [];
  const numbered: string[] = [];
  beforeEach(() => {
    drawn.length = 0;
    numbered.length = 0;
    vi.stubGlobal("Image", class {
      onload: (() => void) | null = null;
      decode = async () => undefined;
      set src(address: string) {
        const picture = drawing(address);
        drawn.push(sayingOf(picture));
        numbered.push(/counter-reset:\S+ (\d+)/.exec(picture.querySelector("foreignObject > div")!.getAttribute("style")!)![1]);
        queueMicrotask(() => this.onload?.());
      }
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
      fillRect: () => undefined, drawImage: () => undefined,
      getImageData: (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    })) as never);
    // Every page of the file is a Letter page.
    Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, get: () => 816 });
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 1056 });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 0, left: 0, width: 816, height: 1056, right: 816, bottom: 1056, x: 0, y: 0, toJSON: () => ({}) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
  });
  const bytesOf = (blob: Blob) => new Promise<ArrayBuffer>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(blob);
  });

  it("has a Letter page for each page of the file, with its text", async () => {
    const bytes = syntheticLongProposal();
    const pdf = await PDFDocument.load(await bytesOf(await docxToPdf(file(bytes))));
    expect(pdf.getPages().map((page) => page.getSize())).toEqual(Array.from({ length: LONG_PROPOSAL_PAGES }, () => ({ width: 612, height: 792 })));
    expect(drawn).toEqual(await plainly(bytes));
    // The list goes on from page to page, two items on each.
    expect(numbered).toEqual(["0", "2", "4"]);
    expect(drawn[LONG_PROPOSAL_PAGES - 1]).toContain(LONG_PROPOSAL_LAST_LINE);
  }, 20_000);
});
