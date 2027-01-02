import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { clsx } from "clsx";
import type { JSONContent } from "@tiptap/core";
import { kitchenBeo, placeOf } from "../../../shared/kitchen-beo";
import { restrictionsLine } from "../../../shared/guest-restrictions";
import type { KitchenEventMenu } from "../../../shared/kitchen-overview";
import { T } from "../../app/copy";
import { PrintToolbar } from "../../components/print/PrintLayout";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { useBusinessSettings } from "../../services/settings";
import { GuestRestrictionsBlock } from "../common/guest-restrictions";
import { CourseFacts, CourseName, DishLine, DrinkLine, DrinksTitle, eventFacts, EventValues, FoodReadyLabel, FoodReadyTime, GroupNote, NotesSummary, NotesTitle } from "./kitchen-beo-parts";
import { paperPages, type PaperLayout, type PaperPage, type PaperPart, type PaperSection } from "./kitchen-beo-pages";
import "./kitchen-event-menu.css";
import "./kitchen-beo-print.css";

// The Kitchen BEO on US Letter, from Print and at /print/kitchen/events/:id. A
// browser can't number its pages "1 of 2", repeat a course's heading with
// "Continued" or put the restrictions at the foot of each page by itself, so the
// pages are made here: every part is drawn once out of sight at the paper's
// width, its height is read, and `paperPages` says what stands on which page. Each
// page is then one sheet of paper.

// A sheet is a little lower than the 10in between the paper's margins, and the
// parts keep clear of its end: a line that wraps differently in print still fits.
const SHEET_HEIGHT = 936;
const SPARE = 24;

type Piece = { key: string; row: boolean; node: ReactNode };
type Section = { key: string; label: string; title?: ReactNode; facts?: ReactNode; list?: string; pieces: Piece[] };
type Paper = { data: KitchenEventMenu; company: string; sections: Section[]; ends: Section[] };

// The notes in the parts a page can end after: a paragraph, a heading or one item
// of a list.
export function noteParts(doc: JSONContent | null | undefined): JSONContent[] {
  const LISTS = ["bulletList", "orderedList", "taskList"];
  return (doc?.content ?? []).flatMap((node) => LISTS.includes(node.type ?? "")
    ? (node.content ?? []).map((item, index): JSONContent => ({
        ...node,
        ...(node.type === "orderedList" && { attrs: { ...node.attrs, start: Number(node.attrs?.start ?? 1) + index } }),
        content: [item],
      }))
    : [node]);
}

function paperOf(data: KitchenEventMenu, company: string): Paper {
  const beo = kitchenBeo(data);
  const notes = (from: (typeof beo)["groupNotes"]): Piece[] => from.map((note) => ({ key: `note:${note.group}`, row: false, node: <GroupNote note={note} /> }));
  const sections = beo.courses.map((course): Section => ({
    key: course.key,
    label: course.name || "Menu",
    title: <CourseName course={course} />,
    facts: <CourseFacts course={course} />,
    list: clsx("kitchen-lines", !course.lines.some((line) => line.quantity) && "kitchen-lines--uncounted"),
    pieces: [...course.lines.map((line): Piece => ({ key: line.key, row: true, node: <DishLine line={line} links={false} /> })), ...notes(course.notes)],
  }));
  const ends: Section[] = [];
  if (beo.groupNotes.length) sections.push({ key: "kitchen-notes", label: "Kitchen Notes", pieces: notes(beo.groupNotes) });
  if (beo.drinks.length) ends.push({
    key: "drinks", label: "Non-Alcoholic Drinks", title: <DrinksTitle />, list: "kitchen-drinks",
    pieces: beo.drinks.map((drink) => ({ key: drink.key, row: true, node: <DrinkLine drink={drink} /> })),
  });
  if (beo.notes.doc) ends.push({
    key: "notes", label: "Notes", title: <NotesTitle />, facts: <NotesSummary data={data} notes={beo.notes} />,
    pieces: [
      ...noteParts(beo.notes.doc).map((node, index) => ({
        key: String(index), row: false, node: <div className="kitchen-paper__text"><RichTextView doc={{ type: "doc", content: [node] }} /></div>,
      })),
      ...(beo.notes.event === null ? [] : [{ key: "event", row: false, node: <div className="kitchen-paper__text"><EventValues values={[beo.notes.event]} /></div> }]),
    ],
  });
  return { data, company, sections, ends };
}

function Heading({ section, continued }: { section: Section; continued: boolean }) {
  if (!section.title) return null;
  return (
    <div className="kitchen-paper__heading" data-paper-heading={continued ? "continued" : "first"}>
      <div>
        <h2>{section.title}{continued && <> <T id="kitchen-event-menu.print.continued">(Continued)</T></>}</h2>
        {section.facts}
      </div>
    </div>
  );
}

function Pieces({ section, from = 0, to }: { section: Section; from?: number; to?: number }) {
  const pieces = section.pieces.slice(from, to);
  const rows = pieces.filter((piece) => piece.row);
  return (
    <>
      {rows.length > 0 && <ul className={section.list}>{rows.map((piece) => <Fragment key={piece.key}>{piece.node}</Fragment>)}</ul>}
      {pieces.filter((piece) => !piece.row).map((piece) => <Fragment key={piece.key}>{piece.node}</Fragment>)}
    </>
  );
}

function Head({ paper: { data, company } }: { paper: Paper }) {
  const place = placeOf(data).join(", ");
  return (
    <div className="kitchen-paper__head">
      <header>
        <div>
          <h1>{data.title}</h1>
          {company && <strong>{company}</strong>}
          {place && <p>{place}</p>}
        </div>
        <dl><dt><FoodReadyLabel /></dt><dd><FoodReadyTime data={data} /></dd></dl>
      </header>
      <dl className="kitchen-paper__facts">
        {eventFacts(data).map((fact) => <div key={fact.id} data-kitchen-fact={fact.id}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>
      <GuestRestrictionsBlock value={data.restrictions} band />
    </div>
  );
}

function Foot({ paper, page, pages }: { paper: Paper; page: number; pages: number }) {
  return (
    <footer className="kitchen-paper__foot">
      <div>
        <span>{restrictionsLine(paper.data.restrictions)}</span>
        <span><T id="kitchen-event-menu.print.page" values={{ page, pages }}>{"Page {page} of {pages}"}</T></span>
      </div>
    </footer>
  );
}

function Parts({ sections, parts }: { sections: readonly Section[]; parts: readonly PaperPart[] }) {
  return parts.map((part) => {
    const section = sections[part.section]!;
    return (
      <section key={section.key} data-paper-section={section.key} aria-label={section.label}>
        <Heading section={section} continued={part.continued} />
        <Pieces section={section} from={part.from} to={part.to} />
      </section>
    );
  });
}

const endsClass = (paper: Paper) => clsx("kitchen-paper__ends", paper.ends.length > 1 && "kitchen-paper__ends--two");

// One sheet of paper. A column that goes on beside one that ended keeps its side.
function Sheet({ paper, page, number, pages }: { paper: Paper; page: PaperPage; number: number; pages: number }) {
  return (
    <article className="kitchen-sheet" data-kitchen-sheet={number}>
      <div className="kitchen-paper__page">
        {page.head && <Head paper={paper} />}
        <Parts sections={paper.sections} parts={page.sections} />
        {page.ends.length > 0 && (
          <div className={endsClass(paper)}>
            {paper.ends.map((end, index) => <div key={end.key}><Parts sections={paper.ends} parts={page.ends.filter((part) => part.section === index)} /></div>)}
          </div>
        )}
        <Foot paper={paper} page={number} pages={pages} />
      </div>
    </article>
  );
}

const PIECES = ".kitchen-line, .kitchen-group-note, .kitchen-drink, .kitchen-paper__text";
const heightOf = (element: Element | null) => element?.getBoundingClientRect().height ?? 0;
const sectionsIn = (root: Element, place: string): PaperSection[] =>
  [...root.querySelectorAll(`[data-paper-measure="${place}"]`)].map((section) => ({
    heading: heightOf(section.querySelector('[data-paper-heading="first"]')),
    continued: heightOf(section.querySelector('[data-paper-heading="continued"]')),
    pieces: [...section.querySelectorAll(PIECES)].map(heightOf),
  }));
const layoutIn = (root: Element): PaperLayout => ({
  head: heightOf(root.querySelector(".kitchen-paper__head")),
  sections: sectionsIn(root, "sections"),
  ends: sectionsIn(root, "ends"),
});

// Every part once, out of sight, as wide as it is on paper. It goes as soon as
// its heights are read.
function Measure({ paper, onPages }: { paper: Paper; onPages: (pages: PaperPage[]) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const report = useRef(onPages);
  useLayoutEffect(() => { report.current = onPages; });
  useLayoutEffect(() => {
    let live = true;
    const measure = () => {
      const box = root.current;
      // While the print dialog is open nothing but the printout is laid out.
      if (!live || !box || getComputedStyle(box).display === "none") return;
      report.current(paperPages(layoutIn(box), SHEET_HEIGHT - SPARE - heightOf(box.querySelector(".kitchen-paper__foot"))));
    };
    // Asking for a height starts the fonts the paper needs.
    heightOf(root.current);
    const fonts = document.fonts as FontFaceSet | undefined;
    if (!fonts || fonts.status === "loaded") measure();
    else void fonts.ready.then(measure);
    return () => { live = false; };
  }, [paper]);
  const whole = (section: Section, place: string) => (
    <div key={section.key} data-paper-measure={place}>
      <Heading section={section} continued={false} />
      <Heading section={section} continued />
      <Pieces section={section} />
    </div>
  );
  return createPortal(
    <div ref={root} className="kitchen-paper-measure theme-light" aria-hidden="true">
      <div className="kitchen-paper__page">
        <Head paper={paper} />
        {paper.sections.map((section) => whole(section, "sections"))}
        <div className={endsClass(paper)}>{paper.ends.map((end) => whole(end, "ends"))}</div>
        <Foot paper={paper} page={10} pages={10} />
      </div>
    </div>,
    document.body,
  );
}

// `toolbar` holds the preview's own actions beside its Print button.
export function KitchenBeoPaper({ data, toolbar }: { data: KitchenEventMenu; toolbar?: ReactNode }) {
  const company = useBusinessSettings().company.name;
  const paper = useMemo(() => paperOf(data, company), [data, company]);
  const [made, setMade] = useState<{ paper: Paper; pages: PaperPage[] } | null>(null);
  const waiting = made?.paper !== paper;
  return (
    <div className="print-document theme-light kitchen-paper" aria-busy={waiting}>
      {toolbar && <PrintToolbar>{toolbar}</PrintToolbar>}
      {made?.pages.map((page, index) => <Sheet key={index} paper={made.paper} page={page} number={index + 1} pages={made.pages.length} />)}
      {waiting && <Measure paper={paper} onPages={(pages) => setMade({ paper, pages })} />}
    </div>
  );
}
