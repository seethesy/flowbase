import { describe, expect, it } from "vitest";
import { paperPages, type PaperLayout, type PaperPage, type PaperSection } from "../../src/features/kitchen/kitchen-beo-pages";

// Which dishes, drinks and notes stand on which printed page. Heights in px.
const section = (pieces: number[], heading = 30, continued = 30): PaperSection => ({ heading, continued, pieces });
const layout = (parts: Partial<PaperLayout> = {}): PaperLayout => ({ head: 100, sections: [], ends: [], ...parts });

// What a page's parts take, and that every piece is on exactly one page.
const heightOf = (page: PaperPage, { head, sections, ends }: PaperLayout) => {
  const part = (from: readonly PaperSection[]) => (piece: PaperPage["sections"][number]) => {
    const { heading, continued, pieces } = from[piece.section]!;
    return (piece.continued ? continued : heading) + pieces.slice(piece.from, piece.to).reduce((all, height) => all + height, 0);
  };
  return (page.head ? head : 0) + page.sections.map(part(sections)).reduce((all, height) => all + height, 0) + Math.max(0, ...page.ends.map(part(ends)));
};
const placed = (pages: PaperPage[], of: "sections" | "ends") =>
  pages.flatMap((page) => page[of].flatMap(({ section: index, from, to }) => Array.from({ length: to - from }, (_, at) => `${index}:${from + at}`))).sort();
const all = (sections: readonly PaperSection[]) => sections.flatMap(({ pieces }, index) => pieces.map((_, at) => `${index}:${at}`)).sort();

describe("the pages of a printed Kitchen BEO", () => {
  it("puts a short menu with its drinks and notes on one page", () => {
    expect(paperPages(layout({ sections: [section([40, 40]), section([40])], ends: [section([20, 20]), section([60])] }), 900)).toEqual([{
      head: true,
      sections: [{ section: 0, continued: false, from: 0, to: 2 }, { section: 1, continued: false, from: 0, to: 1 }],
      ends: [{ section: 0, continued: false, from: 0, to: 2 }, { section: 1, continued: false, from: 0, to: 1 }],
    }]);
  });

  it("starts the next page with a dish that doesn't fit, under its course's repeated heading", () => {
    // 100 + 30 + 4 × 40 = 290; a fifth dish would be 330.
    expect(paperPages(layout({ sections: [section([40, 40, 40, 40, 40, 40])] }), 300)).toEqual([
      { head: true, sections: [{ section: 0, continued: false, from: 0, to: 4 }], ends: [] },
      { head: false, sections: [{ section: 0, continued: true, from: 4, to: 6 }], ends: [] },
    ]);
  });

  it("moves a course whose heading would be the last line of a page, with its first dish", () => {
    // The second heading fits (100 + 70 + 30 + 30 = 230 of 260), its first dish doesn't.
    expect(paperPages(layout({ sections: [section([70]), section([40, 40])] }), 260)).toEqual([
      { head: true, sections: [{ section: 0, continued: false, from: 0, to: 1 }], ends: [] },
      { head: false, sections: [{ section: 1, continued: false, from: 0, to: 2 }], ends: [] },
    ]);
  });

  it("counts a repeated heading that is taller than the first", () => {
    const pages = paperPages(layout({ head: 0, sections: [section([100, 100, 100], 20, 60)] }), 240);
    expect(pages.map((page) => page.sections)).toEqual([
      [{ section: 0, continued: false, from: 0, to: 2 }],
      [{ section: 0, continued: true, from: 2, to: 3 }],
    ]);
  });

  it("gives a dish taller than a page one of its own", () => {
    const pages = paperPages(layout({ sections: [section([40, 500, 40])] }), 300);
    expect(pages.map((page) => page.sections)).toEqual([
      [{ section: 0, continued: false, from: 0, to: 1 }],
      [{ section: 0, continued: true, from: 1, to: 2 }],
      [{ section: 0, continued: true, from: 2, to: 3 }],
    ]);
  });

  it("keeps the drinks and the notes together on the next page when one page holds both", () => {
    const pages = paperPages(layout({ sections: [section([100])], ends: [section([40, 40]), section([20])] }), 300);
    expect(pages[0]!.ends).toEqual([]);
    expect(pages[1]).toEqual({ head: false, sections: [], ends: [{ section: 0, continued: false, from: 0, to: 2 }, { section: 1, continued: false, from: 0, to: 1 }] });
  });

  it("goes on with long notes on the next pages, and not with drinks that ended", () => {
    const pages = paperPages(layout({ ends: [section([20]), section(Array.from({ length: 12 }, () => 50))] }), 300);
    expect(pages.map((page) => page.ends)).toEqual([
      [{ section: 0, continued: false, from: 0, to: 1 }, { section: 1, continued: false, from: 0, to: 3 }],
      [{ section: 1, continued: true, from: 3, to: 8 }],
      [{ section: 1, continued: true, from: 8, to: 12 }],
    ]);
  });

  it("is one page for an event with nothing on its menu", () => {
    expect(paperPages(layout(), 300)).toEqual([{ head: true, sections: [], ends: [] }]);
    expect(paperPages(layout({ head: 900, sections: [section([40])] }), 300)).toHaveLength(2);
  });

  it("never overfills a page, leaves a piece out or repeats one, whatever the heights", () => {
    // A fixed run of heights from 24 to 143.
    let seed = 7;
    const next = () => { seed = (seed * 73 + 41) % 1201; return 24 + (seed % 120); };
    const run = (length: number) => Array.from({ length }, next);
    for (let menu = 0; menu < 60; menu += 1) {
      const made = layout({ head: 150 + next(), sections: [run(menu % 13 + 1), run(30), run(menu % 5 + 1)].map((pieces) => section(pieces, 34, 36)), ends: [run(menu % 9 + 1), run(menu % 31 + 1)].map((pieces) => section(pieces, 34, 36)) });
      const pages = paperPages(made, 860);
      for (const page of pages) expect(heightOf(page, made)).toBeLessThanOrEqual(860);
      expect(placed(pages, "sections")).toEqual(all(made.sections));
      expect(placed(pages, "ends")).toEqual(all(made.ends));
      for (const page of pages.slice(1)) expect(page.sections.length + page.ends.length).toBeGreaterThan(0);
    }
  });
});
