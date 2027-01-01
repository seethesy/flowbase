// Which parts of a Kitchen BEO stand on which printed page. The parts are measured
// first (kitchen-beo-print.tsx); every height is in px.

// A heading with what stands under it. `continued` is the heading's height where
// it is repeated on a following page.
export type PaperSection = { heading: number; continued: number; pieces: readonly number[] };
export type PaperLayout = {
  // The event's name, facts and restrictions: the top of the first page.
  head: number;
  // The courses, one under another.
  sections: readonly PaperSection[];
  // The drinks and the notes, side by side at the end.
  ends: readonly PaperSection[];
};
// The pieces [from, to) of a section on one page.
export type PaperPart = { section: number; continued: boolean; from: number; to: number };
export type PaperPage = { head: boolean; sections: PaperPart[]; ends: PaperPart[] };

const sum = (heights: readonly number[]) => heights.reduce((all, height) => all + height, 0);
const headingOf = (section: PaperSection, from: number) => (from ? section.continued : section.heading);
const partHeight = (section: PaperSection, { from, to }: Pick<PaperPart, "from" | "to">) =>
  headingOf(section, from) + sum(section.pieces.slice(from, to));

// `room` is the height of a page without its footer. A piece is never split: what
// doesn't fit starts the next page, where its section's heading is repeated, so a
// heading always has a piece under it. A piece taller than a page has one to
// itself. The drinks and the notes stay together when one page holds both.
export function paperPages(layout: PaperLayout, room: number): PaperPage[] {
  const pages: PaperPage[] = [{ head: true, sections: [], ends: [] }];
  let left = room - layout.head;
  const page = () => pages[pages.length - 1]!;
  const isEmpty = () => !page().head && !page().sections.length && !page().ends.length;
  const turn = () => {
    pages.push({ head: false, sections: [], ends: [] });
    left = room;
  };

  layout.sections.forEach((section, index) => {
    let part: PaperPart | null = null;
    section.pieces.forEach((height, at) => {
      if (!isEmpty() && (part ? height : headingOf(section, at) + height) > left) {
        turn();
        part = null;
      }
      if (!part) {
        part = { section: index, continued: at > 0, from: at, to: at };
        page().sections.push(part);
        left -= headingOf(section, at);
      }
      part.to = at + 1;
      left -= height;
    });
  });

  const ends = layout.ends.map((section, index) => ({ section, index, from: 0 })).filter(({ section }) => section.pieces.length);
  const whole = Math.max(0, ...ends.map(({ section }) => partHeight(section, { from: 0, to: section.pieces.length })));
  if (whole > left && whole <= room && !isEmpty()) turn();
  while (ends.some(({ section, from }) => from < section.pieces.length)) {
    const fresh = isEmpty();
    for (const end of ends) {
      const { section, index, from } = end;
      let to = from;
      while (to < section.pieces.length && (partHeight(section, { from, to: to + 1 }) <= left || (fresh && to === from))) to += 1;
      if (to === from) continue;
      page().ends.push({ section: index, continued: from > 0, from, to });
      end.from = to;
    }
    if (ends.some(({ section, from }) => from < section.pieces.length)) turn();
  }
  return pages;
}
