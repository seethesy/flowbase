import { describe, expect, it } from "vitest";
import { layoutDocument, type Metrics } from "../../shared/doc-layout";
import { paragraph, text, type DocBlock, type DocModel, type DocRow, type DocSection } from "../../shared/doc-model";
import { forWord, renderPdf } from "../../shared/doc-pdf";
import { flowSections, type DrawnSection } from "../../shared/section-flow";
import { documentLayoutSchema, moveRow, moveRowTo, withoutSection, type DocumentLayoutInput } from "../../shared/section-layout";
import { readDocx } from "../../src/features/documents/export/docx-reader";
import { writeDocxBytes } from "../../src/features/documents/export/docx-writer";
import { drawnLines, find, overlap, type DrawnLine } from "../fixtures/documents/drawn-lines";
import { nodeFonts } from "../fixtures/proposals/structured-sample";

// Sections side by side: which ones leave a page that is too full, and where the
// ones that stay and the ones that leave then stand.

const metrics: Metrics = { width: (value, _face, size) => value.length * size * 0.5, ascent: 0.8 };
const page: DocModel["page"] = { margins: { top: 40, right: 40, bottom: 40, left: 40 }, font: "Helvetica", fontSize: 10 };
const section = (id: string, lines: number, more: Partial<DocSection> = {}): DocSection => ({
  kind: "section", id, ...more,
  blocks: [paragraph([text(`Part ${id}`, { bold: true })], { heading: 2 }), ...Array.from({ length: lines }, (_, at) => paragraph(`${id} line ${at + 1}`))],
});
type Counts = { a: number; b: number; c: number; d: number };
const share = 0.58;
const rowsOf = ({ a, b, c, d }: Counts): DocRow[] => [{ left: section("a", a), right: section("b", b), share }, { left: section("c", c), right: section("d", d), share }];
const modelOf = (counts: Counts, after: DocBlock[] = [section("e", 4)]): DocModel => ({ header: [], footer: [], page, body: [{ kind: "rows", gap: 16, leaving: ["d", "b"], rows: rowsOf(counts) }, ...after] });
const said = ({ a, b, c, d }: Counts, e = 4) => Object.entries({ a, b, c, d, e }).flatMap(([id, count]) => [`Part ${id}`, ...Array.from({ length: count }, (_, at) => `${id} line ${at + 1}`)]).sort();
const at = (lines: readonly DrawnLine[], id: string) => { const { page: on, x, y } = find(lines, `Part ${id}`); return { on, x, y }; };

const step = { fits: { a: 9, b: 14, c: 12, d: 9 }, one: { a: 12, b: 24, c: 20, d: 10 }, both: { a: 20, b: 30, c: 28, d: 12 } };

describe("two rows of sections side by side", () => {
  it("stay as they are when they fit, their right-hand columns in line", () => {
    const lines = drawnLines(layoutDocument(modelOf(step.fits), metrics));
    const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((id) => at(lines, id));
    expect(new Set([a, b, c, d, e].map((one) => one.on))).toEqual(new Set([1]));
    expect([b.y, d.y]).toEqual([a.y, c.y]);
    expect(b.x).toBe(d.x);
    expect(b.x).toBeGreaterThan(a.x);
    // The second row starts under the longer side of the first.
    expect(c.y).toBeGreaterThan(find(lines, `b line ${step.fits.b}`).y);
  });

  it("let the first section to leave go when they don't, and the other runs beside both that stay", () => {
    const lines = drawnLines(layoutDocument(modelOf(step.one), metrics));
    const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((id) => at(lines, id));
    expect([a.on, b.on, c.on]).toEqual([1, 1, 1]);
    expect(b.y).toBe(a.y);
    expect(c.x).toBe(a.x);
    // The second left section follows the first; it doesn't wait for the right one.
    expect(c.y).toBeLessThan(find(lines, `b line ${step.one.b}`).y);
    expect(d.on).toBe(2);
    expect(e.on).toBe(2);
    expect(e.y).toBeGreaterThan(find(lines, `d line ${step.one.d}`).y);
  });

  it("let both go when that isn't enough: side by side on the next page, and a column each for the two that stay", () => {
    const lines = drawnLines(layoutDocument(modelOf(step.both), metrics));
    const [a, b, c, d, e] = ["a", "b", "c", "d", "e"].map((id) => at(lines, id));
    expect([a.on, c.on, b.on, d.on, e.on]).toEqual([1, 1, 2, 2, 2]);
    expect(c.y).toBe(a.y);
    expect(c.x).toBeGreaterThan(a.x);
    expect(d.y).toBe(b.y);
    expect(d.x).toBeGreaterThan(b.x);
    // What comes after the rows starts under them on the same page.
    expect(e.y).toBeGreaterThan(find(lines, `b line ${step.both.b}`).y);
  });

  it.each(Object.entries(step))("say everything once, no line over another, in the PDF and the Word file: %s", async (_name, counts) => {
    const model = modelOf(counts);
    const { layout } = await renderPdf(model, nodeFonts, "Example CRM");
    const lines = drawnLines(layout);
    expect(lines.map((line) => line.text).sort()).toEqual(said(counts));
    expect(overlap(lines)).toBeNull();
    // Word gets the sections as the pages have them, with the same ones on page 2.
    const word = await forWord(model, nodeFonts);
    const { model: read } = await readDocx(await writeDocxBytes(word));
    const words = JSON.stringify(read.body);
    for (const line of said(counts)) expect(words.split(`"${line}"`)).toHaveLength(2);
    const firstPage = JSON.stringify(word.body.slice(0, word.body.findIndex((block) => block.kind === "pageBreak") >>> 0));
    for (const id of ["a", "b", "c", "d"]) expect(firstPage.includes(`"Part ${id}"`)).toBe(at(lines, id).on === 1);
  });

  it("go on over the page, column by column, when none may leave", () => {
    const model = modelOf(step.both);
    model.body[0] = { kind: "rows", gap: 16, rows: rowsOf({ a: 50, b: 60, c: 5, d: 5 }) };
    const lines = drawnLines(layoutDocument(model, metrics));
    expect(find(lines, "a line 50")).toMatchObject({ page: 2, x: at(lines, "a").x });
    expect(find(lines, "b line 60")).toMatchObject({ page: 2, x: at(lines, "b").x });
    expect(at(lines, "c").y).toBeGreaterThan(find(lines, "b line 60").y);
    expect(overlap(lines)).toBeNull();
  });
});

describe("any document", () => {
  // Rows and sections of every length: the same numbers each run.
  let seed = 11;
  const pick = (from: number, to: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return from + (seed % (to - from + 1)); };
  const all = Array.from({ length: 60 }, () => ({ counts: { a: pick(0, 30), b: pick(0, 40), c: pick(0, 30), d: pick(0, 30) }, after: pick(0, 60), whole: pick(0, 1) === 1, columns: pick(0, 1) === 1 }));

  it("never ends a page or a column with a section's name", () => {
    for (const { counts, after, whole, columns } of all) {
      const lines = drawnLines(layoutDocument(modelOf(counts, [section("e", after, { ...(whole && { whole }), ...(columns && { columns: 2 }) }), section("f", 3)]), metrics));
      expect(overlap(lines)).toBeNull();
      for (const name of lines.filter((line) => line.text.startsWith("Part"))) {
        const id = name.text.slice(5);
        const count = { ...counts, e: after, f: 3 }[id]!;
        if (!count) continue;
        const first = find(lines, `${id} line 1`);
        expect({ id, page: first.page, under: first.y > name.y && first.y - name.y < 40 }).toEqual({ id, page: name.page, under: true });
      }
    }
  });
});

describe("a section's place", () => {
  const drawn = (id: string, lines = 3): DrawnSection => ({ id, draw: () => section(id, lines).blocks });
  const lay = (sections: DrawnSection[], layout: DocumentLayoutInput) => drawnLines(layoutDocument({
    header: [], footer: [], page,
    body: flowSections({
      sections, layout: documentLayoutSchema.parse(layout), width: 532, gap: 16, opening: [paragraph("Title")], dropsBreaks: true, named: false,
      look: { base: 10, heading: 14, subheading: 12, small: 8, indent: 18, quiet: "666666", picture: () => null },
    }),
  }, metrics));

  it("puts two halves next to each other beside one another, and one that is alone keeps its half", () => {
    const lines = lay([drawn("a"), drawn("b"), drawn("c"), drawn("d")], { sections: { a: { width: "half" }, b: { width: "half" }, c: { width: "half" } } });
    expect(at(lines, "b").y).toBe(at(lines, "a").y);
    expect(at(lines, "c").x).toBe(at(lines, "a").x);
    expect(at(lines, "d").y).toBeGreaterThan(at(lines, "c").y);
  });

  it("gives a section the whole width when the one beside it prints nothing", () => {
    let width = 0;
    lay([{ id: "a", draw: (wide) => { width = wide; return section("a", 1).blocks; } }, { id: "b", draw: () => [] }], { sections: { a: { width: "half" }, b: { width: "half" } } });
    expect(width).toBe(532);
  });

  it("starts no page for a section that prints nothing", () => {
    const layout = lay([drawn("a"), { id: "b", draw: () => [] }, drawn("c")], { sections: { b: { newPage: "on" } } });
    expect(at(layout, "c").on).toBe(1);
  });

  it("starts a page always, or only when a full page hasn't just moved sections to one", () => {
    expect(at(lay([drawn("a"), drawn("b")], { sections: { b: { newPage: "on" } } }), "b").on).toBe(2);
    const soft: DocumentLayoutInput = { sections: { a: { width: "half" }, b: { width: "half" }, c: { newPage: "soft" } }, leaving: ["b"] };
    expect(at(lay([drawn("a"), drawn("b"), drawn("c")], soft), "c").on).toBe(2);
    // The right-hand section left the page, so the next one goes under it.
    const full = lay([drawn("z", 20), drawn("a", 10), drawn("b", 30), drawn("c")], soft);
    expect([at(full, "b").on, at(full, "c").on]).toEqual([2, 2]);
    expect(at(full, "c").y).toBeGreaterThan(find(full, "b line 30").y);
  });

  it("keeps a section that may not split whole on the next page, and repeats a name when asked", () => {
    const whole = lay([drawn("a", 35), drawn("b", 12)], { sections: { b: { split: false } } });
    expect([at(whole, "b").on, find(whole, "b line 12").page]).toEqual([2, 2]);
    const split = lay([drawn("a", 35), drawn("b", 12)], { continued: true });
    expect(at(split, "b").on).toBe(1);
    expect(find(split, "Part b (Continued)").page).toBe(2);
  });

  it("fills two columns evenly", () => {
    const lines = lay([drawn("a", 20)], { sections: { a: { columns: 2 } } });
    expect(find(lines, "a line 11").x).toBeGreaterThan(find(lines, "a line 10").x);
    expect(find(lines, "a line 11").y).toBe(find(lines, "a line 1").y);
  });
});

describe("moving sections in a list", () => {
  const list = ["a", "b", "c", "d"].map((id) => ({ id }));
  const layout = documentLayoutSchema.parse({ sections: { b: { width: "half" }, c: { width: "half" } } });
  const ids = (sections: { id: string }[]) => sections.map((one) => one.id).join("");

  it("moves the two of a row together, past one section or a row at a time", () => {
    expect(ids(moveRow(list, layout, "b", -1))).toBe("bcad");
    expect(ids(moveRow(list, layout, "c", 1))).toBe("adbc");
    expect(ids(moveRow(list, layout, "a", 1))).toBe("bcad");
    expect(ids(moveRowTo(list, layout, "c", "a"))).toBe("bcad");
    expect(ids(moveRowTo(list, layout, "d", "c"))).toBe("adbc");
  });

  it("gives the other one the whole width when one of a row is removed", () => {
    expect(withoutSection(list, layout, "b").sections.c?.width ?? "full").toBe("full");
  });
});
