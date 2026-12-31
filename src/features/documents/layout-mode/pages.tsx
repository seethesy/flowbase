import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as PressEvent, type PointerEvent } from "react";
import { EditorContent } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { X } from "lucide-react";
import { LETTER, type Layout, type Metrics, type TableBox } from "../../../../shared/doc-layout";
import { cursorAt, objectBox, selectionBoxes, type PlaceBox, type Spot } from "../../../../shared/page-places";
import { T } from "../../../app/copy";
import { LayoutSheet, usePictureSources } from "../render/document-preview";
import { previewFontFaces } from "../render/fonts";
import type { PageLine } from "./page-lines";
import type { PageText } from "./use-page-text";

// The document's pages, as they print, with what is chosen on them: the cursor and
// the selection of a typed text, the lines that come from the event, the section, and
// the page breaks and column edges that can be moved.

const part = (value: number, whole: number) => `${(value / whole) * 100}%`;
const at = ({ x, y, w, h }: Omit<PlaceBox, "page">) => ({ left: part(x, LETTER.width), top: part(y, LETTER.height), width: part(w, LETTER.width), height: part(h, LETTER.height) });
// A column is never narrower than this, in points.
const NARROWEST = 20;
const STEP = 6;
// A page break is drawn clear of the last line of its page, in points.
const BELOW = 12;

export type Press = { shift: boolean; clicks: number };
type Props = {
  layout: Layout;
  metrics: Metrics;
  lines: PageLine[][];
  text: PageText;
  editable: boolean;
  chosen: { lines: ReadonlySet<string>; last: string | null; section: string | null };
  nameOf: (line: PageLine) => string;
  onPress: (spot: Spot, press: Press) => void;
  onDrag: (spot: Spot) => void;
  // The list of a page's lines got the keyboard with nothing chosen yet.
  onEnter: (line: string | undefined) => void;
  onLineKey: (event: KeyboardEvent<HTMLElement>) => void;
  onRemoveBreak: (id: string) => void;
  onColumns: (table: string, widths: number[]) => void;
  // Counts up when the lines should have the keyboard.
  wantsLines: number;
};

export function Pages(props: Props) {
  const { layout, metrics, lines, text, editable, chosen, nameOf, onPress, onDrag, onEnter, onLineKey, onRemoveBreak, onColumns, wantsLines } = props;
  const root = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLDivElement>(null);
  const sheets = useRef<(HTMLDivElement | null)[]>([]);
  const lists = useRef<(HTMLDivElement | null)[]>([]);
  const listId = useId();
  const sources = usePictureSources(layout);

  const { selection } = text.editor.state;
  const src = text.active;
  const cursor = src && selection.empty ? cursorAt(layout, metrics, { src, at: selection.head }) : null;
  const object = src && selection instanceof NodeSelection ? objectBox(layout, { src, at: selection.from }) : null;
  const covered = src && !selection.empty && !object ? selection.ranges.flatMap(({ $from, $to }) => selectionBoxes(layout, metrics, src, $from.pos, $to.pos)) : [];
  const here = cursor ?? object ?? covered[0] ?? null;

  // The text editor is where the cursor is, so that what the browser and the phone's
  // keyboard show for it is in its place.
  useLayoutEffect(() => {
    const [box, sheet] = [holder.current, here && sheets.current[here.page]];
    if (!box || !here || !sheet) return;
    // Inside the pages, so it never makes the screen wider.
    box.style.left = `${Math.max(0, Math.min(sheet.offsetLeft + (here.x / LETTER.width) * sheet.offsetWidth, (root.current?.clientWidth ?? 0) - box.offsetWidth))}px`;
    box.style.top = `${sheet.offsetTop + (here.y / LETTER.height) * sheet.offsetHeight}px`;
  });
  const caretKey = here && src ? `${src}|${selection.head}|${here.page}|${Math.round(here.y)}` : "";
  const byMouse = useRef(false);
  useEffect(() => {
    if (caretKey && !byMouse.current) caret.current?.scrollIntoView({ block: "nearest" });
  }, [caretKey]);

  const lastPage = Math.max(0, lines.findIndex((page) => page.some((one) => one.src === chosen.last)));
  const lastIndex = lines[lastPage]?.findIndex((one) => one.src === chosen.last) ?? -1;
  const optionId = (page: number, index: number) => `${listId}-${page}-${index}`;
  useEffect(() => { if (wantsLines) lists.current[lastPage]?.focus({ preventScroll: true }); }, [wantsLines, lastPage]);
  useEffect(() => {
    if (chosen.last && !byMouse.current && lists.current.includes(window.document.activeElement as HTMLDivElement)) window.document.getElementById(optionId(lastPage, lastIndex))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another line is chosen
  }, [chosen.last]);
  // A section chosen in the list comes into view.
  const section = chosen.section ? layout.sections.find(({ id }) => id === chosen.section) : undefined;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (seen.current === chosen.section) return;
    seen.current = chosen.section;
    if (chosen.section && !byMouse.current) root.current?.querySelector(".doc-layout-section")?.scrollIntoView({ block: "nearest" });
  }, [chosen.section, section]);
  // What was pressed is in view; what is chosen next may not be.
  useEffect(() => { byMouse.current = false; });

  const spotOf = (x: number, y: number): Spot | null => {
    const boxes = sheets.current.slice(0, layout.pages.length).map((sheet) => sheet?.getBoundingClientRect());
    let best: { page: number; far: number } | null = null;
    boxes.forEach((box, page) => {
      if (!box) return;
      const far = y < box.top ? box.top - y : y > box.bottom ? y - box.bottom : 0;
      if (!best || far < best.far) best = { page, far };
    });
    if (!best) return null;
    const { page } = best as { page: number };
    const box = boxes[page]!;
    return { page, x: ((x - box.left) / box.width) * LETTER.width, y: ((y - box.top) / box.height) * LETTER.height };
  };
  // A drag goes on over later drawings of the pages, with what is chosen by then.
  const dragNow = useRef(onDrag);
  useLayoutEffect(() => { dragNow.current = onDrag; });
  const press = (event: PressEvent) => {
    if (event.button !== 0 || (event.target as Element).closest("button, [role='separator']")) return;
    const spot = spotOf(event.clientX, event.clientY);
    if (!spot) return;
    // The keyboard goes to what was pressed, not to the page.
    event.preventDefault();
    byMouse.current = true;
    onPress(spot, { shift: event.shiftKey, clicks: event.detail });
    const drag = (moved: MouseEvent) => {
      const to = spotOf(moved.clientX, moved.clientY);
      if (!to || (to.page === spot.page && Math.abs(to.x - spot.x) + Math.abs(to.y - spot.y) < 3)) return;
      byMouse.current = true;
      dragNow.current(to);
    };
    const end = () => { window.removeEventListener("mousemove", drag); window.removeEventListener("mouseup", end); };
    window.addEventListener("mousemove", drag);
    window.addEventListener("mouseup", end);
  };

  return (
    <div className="doc-layout-pages theme-light" ref={root} onMouseDown={press}>
      <style>{previewFontFaces}</style>
      {layout.pages.map((page, index) => (
        <div key={page.number} className="doc-layout-sheet" ref={(element) => { sheets.current[index] = element; }}>
          <LayoutSheet page={page} of={layout.pages.length} fonts={layout.fonts} sources={sources} />
          <div role="listbox" className="doc-layout-lines" aria-label={`Lines of Page ${page.number}`} aria-multiselectable="true" tabIndex={index === lastPage ? 0 : -1}
            aria-activedescendant={index === lastPage && lastIndex >= 0 ? optionId(index, lastIndex) : undefined} ref={(element) => { lists.current[index] = element; }}
            onFocus={() => { if (!chosen.last) onEnter(lines[index]?.[0]?.src); }} onKeyDown={onLineKey}>
            {(lines[index] ?? []).map((line, order) => (
              <div key={line.src} role="option" id={optionId(index, order)} className="doc-layout-line" aria-label={nameOf(line)} aria-selected={chosen.lines.has(line.src) || line.src === src} style={at(line.box)} />
            ))}
          </div>
          {layout.sections.filter((one) => one.page === index && one.id === chosen.section).map((one) => (
            <div key={`${one.id}${one.y}`} className="doc-layout-section" style={at(one)} />
          ))}
          {covered.filter((one) => one.page === index).map((one, order) => <div key={order} className="doc-layout-selection" style={at({ ...one, w: Math.max(one.w, 2) })} />)}
          {object?.page === index && <div className="doc-layout-object" ref={caret} style={at(object)} />}
          {here?.page === index && !object && <div className={cursor ? "doc-layout-cursor" : "doc-layout-cursor is-hidden"} ref={caret} style={at({ ...here, w: 0 })} />}
          {layout.breaks.filter((one) => one.page === index).map((one) => (
            <div key={one.id} className={`doc-layout-break${one.used ? "" : " is-ignored"}`} style={{ left: part(one.x, LETTER.width), top: part(one.y + BELOW, LETTER.height), width: part(one.w, LETTER.width) }}>
              <span className="doc-layout-break-name">
                <T id="layout-mode.break.name">Page Break</T>
                {!one.used && <span className="sr-only"> <T id="layout-mode.break.ignored">Ignored: it would leave an empty page.</T></span>}
                <button type="button" aria-label="Remove Page Break" disabled={!editable} onClick={() => onRemoveBreak(one.id)}><X size={11} aria-hidden /></button>
              </span>
            </div>
          ))}
          {editable && layout.tables.filter((one) => one.page === index && one.id.startsWith("text:")).map((one) => (
            <Edges key={`${one.id}${one.y}`} table={one} active={Boolean(src && one.id.startsWith(`${src}@`))} sheet={() => sheets.current[index]} onChange={(widths) => onColumns(one.id, widths)} />
          ))}
        </div>
      ))}
      <div className="doc-layout-text-holder" ref={holder}><EditorContent editor={text.editor} /></div>
    </div>
  );
}

// The edges between a table's columns: dragged, or moved with Left and Right.
function Edges({ table, active, sheet, onChange }: { table: TableBox; active: boolean; sheet: () => HTMLElement | null; onChange: (widths: number[]) => void }) {
  const { edges } = table;
  const [moved, setMoved] = useState<{ edge: number; x: number } | null>(null);
  const within = (edge: number, x: number) => Math.max(edges[edge - 1] + NARROWEST, Math.min(edges[edge + 1] - NARROWEST, x));
  const widths = (edge: number, x: number) => {
    const next = edges.map((one, index) => (index === edge ? within(edge, x) : one));
    return next.slice(1).map((one, index) => one - next[index]);
  };
  const start = (event: PointerEvent<HTMLDivElement>, edge: number) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setMoved({ edge, x: edges[edge] });
  };
  const drag = (event: PointerEvent<HTMLDivElement>, edge: number) => {
    const box = moved?.edge === edge ? sheet()?.getBoundingClientRect() : null;
    if (box) setMoved({ edge, x: within(edge, ((event.clientX - box.left) / box.width) * LETTER.width) });
  };
  const inner = useMemo(() => edges.slice(1, -1).map((_, index) => index + 1), [edges]);
  return inner.map((edge) => {
    const x = moved?.edge === edge ? moved.x : edges[edge];
    return (
      <div key={edge} role="separator" aria-orientation="vertical" aria-label={`Right Edge of Column ${edge}`} tabIndex={active ? 0 : -1} className={`doc-layout-edge${moved?.edge === edge ? " is-moving" : ""}`}
        aria-valuenow={Math.round(((x - table.x) / table.w) * 100)} aria-valuemin={0} aria-valuemax={100} style={at({ x, y: table.y, w: 0, h: table.h })}
        onPointerDown={(event) => start(event, edge)} onPointerMove={(event) => drag(event, edge)} onPointerCancel={() => setMoved(null)}
        onPointerUp={() => { if (moved && moved.x !== edges[edge]) onChange(widths(edge, moved.x)); setMoved(null); }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          onChange(widths(edge, edges[edge] + (event.key === "ArrowLeft" ? -STEP : STEP)));
        }} />
    );
  });
}
