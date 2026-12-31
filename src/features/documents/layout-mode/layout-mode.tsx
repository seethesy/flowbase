import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import type { Layout, Metrics } from "../../../../shared/doc-layout";
import { objectAt, placeNear, type Spot } from "../../../../shared/page-places";
import { restrictionsInFood } from "../../../../shared/beo-document";
import type { TemplateBlock } from "../../../../shared/document-template";
import { BASE_SIZE, buildProposalModel, documentSections, layoutOf, layoutToChange, renderValues, type DocumentSection, type PageMarks } from "../../../../shared/proposal-model";
import { highlightsOf, textColorsOf } from "../../../../shared/rich-text";
import { insertKey } from "../../../../shared/section-flow";
import {
  besideOf, emptyLayout, inOrder, inPairsOf, linesAfter, movedTo, placeOf, placesSections, withBreak, withLines, withOrder, withoutBreak, withoutPlaces, withoutStyles, withPlace,
  type DocumentLayout, type LineStyle, type SectionPlace,
} from "../../../../shared/section-layout";
import { PICTURE_WIDTH } from "../../../../shared/tiptap-doc";
import { useBackState } from "../../../app/back-state";
import { T, useCopy } from "../../../app/copy";
import { ErrorText, LoadingSkeleton } from "../../../components/shared";
import { usePhone } from "../../../components/shared/use-phone";
import { Dropdown } from "../../../components/ui/Dropdown";
import { SegmentedControl } from "../../../components/ui/segmented-control";
import { useLiveLayout } from "../render/document-preview";
import { FormatBar, ObjectBar, RemoveSection, ResetLayout, SectionBar, TableBar, type FormatActions, type ImageSize } from "./bars";
import { ImagePicker, TableSize, type AddedPicture } from "./dialogs";
import { typedTexts, withoutBreaks, type LayoutHost } from "./host";
import { linesOfSections, pageLines, runsByLine, stateOfLines, type LineState, type PageLine } from "./page-lines";
import { Pages, type Press } from "./pages";
import { SectionList } from "./section-list";
import {
  breakBefore, chosenObject, clearFormatting, insertDivider, insertImage, insertTable, inTable, lineAt, objectAtPlace, removeBreak, removeColumn, removeRow, setAlign, setColumns, setIndent, setLook,
  sizeImage, tableState, toggleHeader, wordAt, type Mark, type TableState,
} from "./text-editing";
import { textState } from "./text-state";
import { usePageText } from "./use-page-text";
import "./layout-mode.css";

// Layout mode: the document's pages with the controls for how they look. What
// someone typed is changed on the page itself; a line that comes from the event is
// chosen whole, and its words still follow the event.

export type EditorMode = "content" | "layout";
// The view an editor is in, which a reload, Back and editing the page's words keep.
export const useEditorMode = () => useBackState<EditorMode>("document-editor.view", "content");
export function ModeSwitch({ mode, onChange }: { mode: EditorMode; onChange: (mode: EditorMode) => void }) {
  return <SegmentedControl label="Editor View" quiet value={mode} onChange={onChange} options={[{ value: "content", label: "Content" }, { value: "layout", label: "Layout" }]} />;
}

const isTyped = (src: string) => src.startsWith("text:");
const insertIdOf = (src: string) => (src.startsWith(insertKey("")) ? src.slice(insertKey("").length) : null);
const name = () => crypto.randomUUID();
const same = <Value,>(values: Value[]): Value | undefined => (values.every((one) => one === values[0]) ? values[0] : undefined);
// How wide a picture is, in pixels.
const SMALL = 160;
const sizeOf = (width: number, full: number): ImageSize => (width >= full * 0.95 ? "full" : width <= SMALL * 1.3 ? "small" : "medium");
const widthOf = (size: ImageSize, full: number) => (size === "full" ? full : size === "small" ? SMALL : Math.min(full, PICTURE_WIDTH));

type ChosenLines = { keys: string[]; from: string; last: string };
type ListedSection = DocumentSection & { page: number | null };

// What a section goes past in one step: the next one, or both of two side by side
// that it isn't one of.
function nextOver(sections: ListedSection[], base: DocumentLayout, index: number, by: -1 | 1) {
  const next = sections[index + by];
  const beside = besideOf(sections.filter((one) => one.page !== null), base, next.id);
  const far = beside && beside.id !== sections[index].id ? sections.findIndex(({ id }) => id === beside.id) : -1;
  return far === index + by * 2 ? sections[far] : next;
}

// Where the chosen section stands: its place, and the one it shares the width with.
function standing(chosen: ListedSection | null, printed: ListedSection[], base: DocumentLayout) {
  if (!chosen) return { place: null, beside: null, pair: null };
  const beside = besideOf(printed, base, chosen.id);
  return { place: placeOf(base, chosen.id), beside, pair: beside ? inPairsOf(printed, base).find(({ left, right }) => left.id === chosen.id || right?.id === chosen.id)! : null };
}

// The empty line the cursor is in, which has nothing on the page to show it.
function emptyLineAt({ state: { selection } }: Editor) {
  const line = selection.$from.parent;
  return selection.empty && line.isTextblock && !line.content.size ? selection.from : null;
}

const objectOf = (typed: ReturnType<typeof chosenObject> | null, insert: DocumentLayout["inserts"][number] | undefined) =>
  typed ?? (!insert ? null : insert.kind === "divider" ? { kind: "divider" as const } : { kind: "image" as const, width: insert.width });

// How chosen lines look together: what they share.
const lookOf = (keys: string[], own: DocumentLayout, runs: ReturnType<typeof runsByLine>): LineState => ({
  ...stateOfLines(keys.flatMap((key) => runs.get(key) ?? []), BASE_SIZE),
  look: same(keys.map((key) => own.lines[key]?.look ?? (key.startsWith("heading:") ? "heading" as const : "body" as const))) ?? "body",
});

// The Sections list stays in view under the bars, whatever rows they have.
function tellHeight(bars: HTMLDivElement | null) {
  if (!bars || typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(() => bars.parentElement?.style.setProperty("--doc-layout-bars", `${bars.offsetHeight}px`));
  observer.observe(bars);
  return () => observer.disconnect();
}

function SectionName({ sections, chosen, onChoose }: { sections: ListedSection[]; chosen: ListedSection | null; onChoose: (id: string | null) => void }) {
  const untitled = useCopy("layout-mode.section.untitled", "Untitled Section");
  if (!usePhone()) return <strong className="doc-layout-bar-name">{chosen ? chosen.name || untitled : <T id="layout-mode.section.none">No Section</T>}</strong>;
  return <Dropdown aria-label="Section" className="doc-layout-section-menu" value={chosen?.id ?? ""} onChange={(event) => onChoose(event.target.value || null)}
    options={[{ value: "", label: "Choose a Section" }, ...sections.map((one) => ({ value: one.id, label: one.name || untitled }))]} />;
}

// The table, picture or divider that is chosen.
function ChosenBars({ table, object, full, disabled, change, onSize, onRemove }: {
  table: TableState | null; object: ReturnType<typeof objectOf>; full: number; disabled: boolean;
  change: (change: (editor: Editor) => unknown) => void; onSize: (size: ImageSize) => void; onRemove: () => void;
}) {
  const row = (one: (editor: Editor) => unknown) => () => change(one);
  return <>
    {table && (
      <TableBar table={table} disabled={disabled} actions={{
        addRow: row((one) => one.commands.addRowAfter()), addColumn: row((one) => one.commands.addColumnAfter()), removeRow: row(removeRow), removeColumn: row(removeColumn),
        header: row(toggleHeader), remove: row((one) => one.commands.deleteTable()),
      }} />
    )}
    {object && <ObjectBar object={object.kind === "image" ? { kind: "image", size: sizeOf(object.width || PICTURE_WIDTH, full) } : object} disabled={disabled} onSize={onSize} onRemove={onRemove} />}
  </>;
}

// What to know about what is chosen.
function Note({ fixed, longer, fromEvent, empty, nothing }: { fixed: boolean; longer: boolean; fromEvent: boolean; empty: boolean; nothing: boolean }) {
  return (
    <p className="doc-layout-note muted" role="status">
      {fixed ? <T id="layout-mode.note.fixed">What the client signs stays where the template has it.</T>
        : longer ? <T id="layout-mode.note.longer">This section is longer than a page, so it goes on to the next one.</T>
          : fromEvent ? <T id="layout-mode.note.from-event">This line comes from each event, so a template can&apos;t style it.</T>
            : empty ? <T id="layout-mode.note.empty">This section prints once there is something in it. Fill it in under Content.</T>
              : nothing ? <T id="layout-mode.note.start">Choose text or a section on the page to change how it looks.</T> : null}
    </p>
  );
}

// For a section that can go.
function Removal({ host, chosen, onRemoved }: { host: LayoutHost; chosen: ListedSection | null; onRemoved: () => void }) {
  const { removal } = host;
  return host.editable && chosen && removal?.can(chosen) ? <RemoveSection onRemove={() => { onRemoved(); removal.remove(chosen.id); }} /> : null;
}
const footerOf = (host: LayoutHost, section: string | null, choose: (id: string) => void) => (typeof host.footer === "function" ? host.footer({ section, choose }) : host.footer);
const printsNothing = (chosen: ListedSection | null, of: PageMarks["of"]) => of === "document" && chosen !== null && chosen.page === null;

export function LayoutMode({ host }: { host: LayoutHost }) {
  const { input, of, editable, onChange, history } = host;
  const phone = usePhone();
  const [section, setSection] = useState<string | null>(null);
  const [lines, setLines] = useState<ChosenLines | null>(null);
  const [dialog, setDialog] = useState<"table" | "image" | null>(null);
  const [stuck, setStuck] = useState(false);
  const [wantsLines, setWantsLines] = useState(0);

  const { style, blocks } = input.template.content;
  const colors = useMemo(() => ({ text: textColorsOf(style), highlight: highlightsOf(style) }), [style]);
  const texts = useMemo(() => typedTexts(input, of), [input, of]);
  const pages = useRef<{ layout: Layout | null; metrics: Metrics | null }>({ layout: null, metrics: null });
  const byKey = useRef<{ leave: () => void }>({ leave: () => undefined });
  const text = usePageText({
    texts, pages, colors,
    onText: (src, doc, step) => onChange({ texts: { [src]: doc } }, step),
    onLeave: () => byKey.current.leave(),
    onUndo: (by) => history[by](),
  });
  const { editor, active } = text;
  const emptyAt = active ? emptyLineAt(editor) : null;

  const marked = useMemo(() => {
    const marks: PageMarks = { of, chosen: section, emptyLine: active && emptyAt !== null ? { src: active, at: emptyAt } : null };
    return { ...input, marks };
  }, [input, of, section, active, emptyAt]);
  const model = useMemo(() => buildProposalModel(marked), [marked]);
  const { layout, metrics, error } = useLiveLayout(model);
  pages.current = { layout, metrics };
  const onPages = useMemo(() => (layout ? pageLines(layout) : []), [layout]);
  const order = useMemo(() => [...new Map(onPages.flat().map((one) => [one.src, one])).values()], [onPages]);
  const linesOf = useMemo(() => linesOfSections(model), [model]);
  const runs = useMemo(() => runsByLine(model), [model]);

  // The layout as it prints, to change a section in, and to change lines in.
  const base = useMemo(() => layoutToChange(marked), [marked]);
  const own = layoutOf(input) ?? emptyLayout();
  const sections = useMemo(() => {
    const pageOf = new Map([...(layout?.sections ?? [])].reverse().map((one) => [one.id, one.page + 1]));
    const inFood = Boolean(style.colors) && restrictionsInFood(blocks as TemplateBlock[], input.document, renderValues(input));
    return inOrder(documentSections(marked).filter((one) => !one.pageBreak && !one.header && !(inFood && one.entry?.key === "restrictions")), base.order).map((one) => ({ ...one, page: pageOf.get(one.id) ?? null }));
  }, [marked, base, layout, style, blocks, input]);
  const printed = sections.filter((one) => one.page !== null);
  const chosen = sections.find(({ id }) => id === section) ?? null;

  const keys = (lines?.keys ?? []).filter((key) => order.some((one) => one.src === key));
  const linesOn = keys.filter((key) => !isTyped(key) && insertIdOf(key) === null);
  // In a template, only a heading and a field are the same in every document.
  const lasting = (key: string) => of === "document" || /^(heading|field):/.test(key);
  const canType = editable && Boolean(active);
  const canLines = editable && linesOn.length > 0 && linesOn.length === keys.length && linesOn.every(lasting);
  const sectionOf = (src: string) => [...linesOf].find(([, own]) => own.includes(src))?.[0] ?? layout?.sections.find((box) => {
    const line = order.find((one) => one.src === src)?.box;
    return line && line.page === box.page && line.x >= box.x - 1 && line.x <= box.x + box.w && line.y >= box.y - 1 && line.y <= box.y + box.h;
  })?.id ?? null;

  // --- Choosing ---
  const chooseLines = (last: string, from = last) => {
    const [a, b] = [order.findIndex((one) => one.src === from), order.findIndex((one) => one.src === last)];
    const between = order.slice(Math.min(a, b), Math.max(a, b) + 1).map((one) => one.src);
    setLines({ keys: from === last ? [last] : between.filter((one) => !isTyped(one) && insertIdOf(one) === null), from, last });
    setSection(sectionOf(last));
    setStuck(false);
    text.leave();
  };
  const chooseSection = (id: string | null) => {
    text.leave();
    setLines(null);
    setSection(id);
    setStuck(false);
  };
  const openText = (src: string, select?: Parameters<typeof text.show>[1]) => {
    if (!text.show(src, select)) return false;
    setLines(null);
    setStuck(false);
    return true;
  };
  byKey.current.leave = () => {
    if (active) chooseLines(active);
    setWantsLines((count) => count + 1);
  };
  const near = (spot: Spot, src: string) => onPages[spot.page]?.some(({ src: one, box }) => one === src && spot.x >= box.x - 12 && spot.x <= box.x + box.w + 12 && spot.y >= box.y - 8 && spot.y <= box.y + box.h + 8);
  const press = (spot: Spot, { shift, clicks }: Press) => {
    if (!layout || !metrics) return;
    const inside = layout.sections.find((box) => box.page === spot.page && spot.x >= box.x && spot.x <= box.x + box.w && spot.y >= box.y && spot.y <= box.y + box.h)?.id ?? null;
    const object = objectAt(layout, spot);
    if (object && isTyped(object.src) && editable) {
      openText(object.src, (doc) => objectAtPlace(doc, object.at));
      setSection(inside);
      return text.focus();
    }
    const within = inside ? new Set(linesOf.get(inside)) : null;
    const place = object ?? placeNear(layout, metrics, spot, (src) => (within ? within.has(src) : true));
    if (!place || (!inside && !object && !near(spot, place.src))) return chooseSection(inside);
    if (isTyped(place.src)) {
      if (!editable) return chooseSection(inside);
      if (shift && active === place.src) text.select(text.anchor(), place.at);
      else openText(place.src, (doc) => (clicks === 2 ? wordAt(doc, place.at) : clicks > 2 ? lineAt(doc, place.at) : TextSelection.near(doc.resolve(Math.min(place.at, doc.content.size)))));
      setSection(inside);
      return text.focus();
    }
    chooseLines(place.src, shift && lines && !isTyped(lines.from) ? lines.from : place.src);
    setWantsLines((count) => count + 1);
  };
  const drag = (spot: Spot) => {
    if (!layout || !metrics) return;
    if (active) {
      const place = placeNear(layout, metrics, spot, (src) => src === active);
      if (place) text.select(text.anchor(), place.at);
    } else if (lines && linesOn.length) {
      const place = placeNear(layout, metrics, spot, (src) => !isTyped(src));
      if (place && place.src !== lines.last) chooseLines(place.src, lines.from);
    }
  };

  // --- The look of the text ---
  const setLineStyle = (change: LineStyle) => { if (canLines) onChange({ layout: withLines(own, linesOn, change) }); };
  const state = active ? textState(editor, runs.get(active) ?? [], BASE_SIZE) : linesOn.length ? lookOf(linesOn, own, runs) : null;
  // The words of a proposal's header have the size of the header.
  const inHeader = active !== null && !style.colors && documentSections(marked).some((one) => one.header && active === `text:${one.id}`);
  // After a menu the keys go to the text again.
  const back = () => { if (active) requestAnimationFrame(text.focus); };
  const toggle = (mark: Mark) => {
    if (active) text.change((one) => one.commands.toggleMark(mark));
    else setLineStyle({ [mark]: !state?.[mark] });
  };
  const insertAfter = (kind: "divider" | "image", picture?: AddedPicture) => {
    const after = order.findLast((one) => linesOn.includes(one.src))?.src;
    if (!after) return;
    const id = name();
    onChange({ layout: { ...own, inserts: [...own.inserts, { id, after, then: linesAfter(linesOf.get(sectionOf(after) ?? "") ?? [], after), kind, attachmentId: picture?.id ?? null, width: PICTURE_WIDTH }] } });
    setLines({ keys: [insertKey(id)], from: insertKey(id), last: insertKey(id) });
  };
  const format: FormatActions = {
    look: (look) => { if (active) text.change((one) => setLook(one, look)); else setLineStyle({ look, size: undefined }); back(); },
    size: (size) => { if (active) text.change((one) => one.commands.setFontSize(`${size}pt`)); else setLineStyle({ size }); back(); },
    mark: toggle,
    color: (hex) => { if (active) text.change((one) => (hex ? one.commands.setColor(hex) : one.commands.unsetColor())); else setLineStyle({ color: hex ?? undefined }); back(); },
    highlight: (hex) => { if (active) text.change((one) => (hex ? one.commands.setBackgroundColor(hex) : one.commands.unsetBackgroundColor())); else setLineStyle({ highlight: hex ?? undefined }); back(); },
    align: (align) => { if (active) text.change((one) => setAlign(one, align)); else setLineStyle({ align }); },
    list: (kind) => { if (active) text.change((one) => (kind === "bullet" ? one.commands.toggleBulletList() : one.commands.toggleOrderedList())); else setLineStyle({ list: state?.list === kind ? "none" : kind }); },
    indent: (by) => { if (active) text.change((one) => setIndent(one, by)); else if (canLines) onChange({ layout: linesOn.reduce((next, key) => withLines(next, [key], { indent: Math.max(0, Math.min(8, (own.lines[key]?.indent ?? 0) + by)) || undefined }), own) }); },
    clear: () => { if (active) text.change(clearFormatting); else if (canLines) onChange({ layout: withoutStyles(own, linesOn) }); },
    table: () => setDialog("table"),
    divider: () => { if (active) text.change(insertDivider); else insertAfter("divider"); },
    image: () => setDialog("image"),
    field: of === "template" ? (token) => { if (active) text.change((one) => one.commands.insertContent(token)); back(); } : null,
  };

  // --- The place of the section ---
  const { place, beside, pair } = standing(chosen, printed, base);
  const relay = (next: DocumentLayout) => onChange({ layout: next });
  const setPlace = (change: Partial<SectionPlace>, ...ids: string[]) => { if (chosen) relay((ids.length ? ids : [chosen.id]).reduce((next, id) => withPlace(next, id, change), base)); };
  const reorder = (ids: string[]) => {
    // What the document can't move keeps its place, and nothing goes past it.
    if (sections.some((one, index) => one.fixed && ids[index] !== one.id)) return setStuck(true);
    setStuck(false);
    relay(withOrder(base, ids, new Set(printed.map(({ id }) => id))));
  };
  const index = chosen ? sections.indexOf(chosen) : -1;
  const canGo = (by: -1 | 1) => Boolean(editable && chosen && !chosen.fixed && sections[index + by] && !sections[index + by].fixed);
  const startsPage = Boolean(chosen && [chosen, beside].some((one) => one && placeOf(base, one.id).newPage !== "off"));
  const breakLine = active ? null : canLines ? order.find((one) => linesOn.includes(one.src))?.src ?? null : null;
  const breakHere = () => {
    if (active) text.change((one) => breakBefore(one, name()));
    else if (breakLine) relay(withBreak(own, name(), linesOf.get(sectionOf(breakLine) ?? "") ?? [breakLine], breakLine));
  };
  const dropBreak = (id: string) => {
    const cut = id.search(/[#@]/);
    if (isTyped(id) && cut > 0) { if (openText(id.slice(0, cut))) text.change((one) => removeBreak(one, id.slice(cut))); return; }
    if (!id.startsWith("page:")) return relay(withoutBreak(own, id));
    const first = id.slice("page:".length);
    const other = besideOf(printed, base, first);
    relay([first, ...(other ? [other.id] : [])].reduce((next, one) => withPlace(next, one, { newPage: "off" }), base));
  };
  const template = input.template.content.layout;
  const reset = () => {
    onChange({ layout: withoutPlaces(input.document.layout, template), texts: Object.fromEntries(texts.map(({ src, doc }) => [src, withoutBreaks(doc)])) });
  };
  const canReset = editable && (placesSections(input.document.layout) || texts.some(({ doc }) => withoutBreaks(doc) !== doc));

  // --- A table, a picture or a divider ---
  const full = Math.round(((layout?.sections.find(({ id }) => id === section)?.w ?? 468) * 4) / 3);
  const table = canType ? tableState(editor) : null;
  const insert = keys.length === 1 ? own.inserts.find((one) => one.id === insertIdOf(keys[0])) : undefined;
  const object = objectOf(active ? chosenObject(editor) : null, insert);
  const removeObject = () => {
    if (active) text.change((one) => one.commands.deleteSelection());
    else if (insert) { setLines(null); onChange({ layout: { ...own, inserts: own.inserts.filter((one) => one !== insert) } }); }
  };
  const resize = (size: ImageSize) => {
    const width = widthOf(size, full);
    if (active) text.change((one) => sizeImage(one, width));
    else if (insert) onChange({ layout: { ...own, inserts: own.inserts.map((one) => (one === insert ? { ...one, width: Math.min(1200, width) } : one)) } });
  };

  // --- The keyboard ---
  const onLineKey = (event: KeyboardEvent<HTMLElement>) => {
    const last = lines?.last;
    const at = order.findIndex((one) => one.src === last);
    const go = (to: PageLine | undefined) => { event.preventDefault(); if (to) chooseLines(to.src, event.shiftKey && lines && !isTyped(lines.from) && !isTyped(to.src) ? lines.from : to.src); };
    if (event.ctrlKey || event.metaKey) {
      const mark = ({ b: "bold", i: "italic", u: "underline" } as const)[event.key.toLowerCase() as "b" | "i" | "u"];
      if (mark && canLines) { event.preventDefault(); toggle(mark); }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") return go(order[Math.max(0, Math.min(order.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]);
    if (event.key === "Home" || event.key === "End") return go(event.key === "Home" ? order[0] : order.at(-1));
    if (event.key === "Escape" && (lines || section)) { event.preventDefault(); return chooseSection(null); }
    if ((event.key === "Delete" || event.key === "Backspace") && insert && editable) { event.preventDefault(); return removeObject(); }
    if ((event.key === "Enter" || event.key === " ") && last) {
      event.preventDefault();
      if (isTyped(last) && editable && openText(last, (doc) => TextSelection.atStart(doc))) requestAnimationFrame(text.focus);
    }
  };
  const onKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || (event.target as Element).closest("input, [role='dialog']")) return;
    const key = event.key.toLowerCase();
    const by = key === "z" ? (event.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null;
    if (!by) return;
    event.preventDefault();
    if (editable) history[by]();
  };

  if (error) return <ErrorText message={error} />;
  if (!layout || !metrics) return <LoadingSkeleton />;
  const footer = footerOf(host, section, chooseSection);
  const nameOf = (line: PageLine) => (isTyped(line.src) ? texts.find(({ src }) => src === line.src)?.label ?? "Text" : line.kind === "image" ? "Image" : line.kind === "divider" ? "Divider" : line.words.replace(/\s+/g, " ").trim().slice(0, 200));

  return (
    <div className="doc-layout-mode" onKeyDown={onKey}>
      <div className="doc-layout-bars" ref={tellHeight}>
        <FormatBar state={state} can={canType || canLines} sized={!inHeader} colors={colors.text} highlights={colors.highlight} actions={format}
          inserts={{ table: canType && !inTable(editor), divider: canType ? !inTable(editor) : canLines, image: canType || canLines, field: canType }}
          history={{ ...history, canUndo: editable && history.canUndo, canRedo: editable && history.canRedo }} />
        <SectionBar name={<SectionName sections={sections} chosen={chosen} onChoose={chooseSection} />} place={place} share={pair ? placeOf(base, pair.left.id).share : null} can={editable && Boolean(chosen) && !chosen?.fixed} canMove={{ up: canGo(-1), down: canGo(1) }}
          canBreak={canType || Boolean(breakLine)} startsPage={startsPage}
          actions={{
            place: setPlace, share: (share) => { if (pair) setPlace({ share }, pair.left.id); },
            newPage: (on) => (on ? setPlace({ newPage: "on" }) : setPlace({ newPage: "off" }, chosen!.id, ...(beside ? [beside.id] : []))),
            breakHere, move: (by) => { if (chosen && canGo(by)) reorder(movedTo(sections.map(({ id }) => id), chosen.id, nextOver(sections, base, index, by).id)); },
          }} />
        {/* Always there, so the pages stay where they are when it changes. */}
        <div className="doc-layout-bar">
          <ChosenBars table={table} object={object} full={full} disabled={!editable} change={text.change} onSize={resize} onRemove={removeObject} />
          <Note fixed={stuck || Boolean(chosen?.fixed)} longer={Boolean(place && !place.split) && new Set(layout.sections.filter(({ id }) => id === section).map((one) => one.page)).size > 1} fromEvent={linesOn.length > 0 && !linesOn.every(lasting)} empty={printsNothing(chosen, of)} nothing={!section && !active && !keys.length} />
          <Removal host={host} chosen={chosen} onRemoved={() => chooseSection(null)} />
          {of === "document" && <ResetLayout disabled={!canReset} onReset={reset} />}
        </div>
      </div>
      <div className="doc-layout-body">
        {!phone && <SectionList sections={sections} chosen={section} editable={editable} onChoose={chooseSection} onOrder={reorder} footer={footer} />}
        <Pages layout={layout} metrics={metrics} lines={onPages} text={text} editable={editable} nameOf={nameOf} wantsLines={wantsLines}
          chosen={{ lines: new Set(keys), last: lines?.last ?? null, section }} onPress={press} onDrag={drag} onEnter={(line) => { if (line) chooseLines(line); }} onLineKey={onLineKey}
          onRemoveBreak={dropBreak} onColumns={(id, widths) => { const cut = id.lastIndexOf("@"); if (openText(id.slice(0, cut))) text.change((one) => setColumns(one, Number(id.slice(cut + 1)), widths)); }} />
      </div>
      {phone && footer}
      {dialog === "table" && <TableSize onClose={() => setDialog(null)} onInsert={(columns, rows) => { setDialog(null); text.change((one) => insertTable(one, columns, rows)); back(); }} />}
      {dialog === "image" && (
        <ImagePicker eventId={host.eventId} upload={host.upload} onClose={() => setDialog(null)} onPick={(picture) => {
          setDialog(null);
          if (picture.url) host.onPictures({ [picture.id]: picture.url });
          if (active) text.change((one) => insertImage(one, picture.id, Math.min(full, PICTURE_WIDTH)));
          else insertAfter("image", picture);
          back();
        }} />
      )}
    </div>
  );
}
