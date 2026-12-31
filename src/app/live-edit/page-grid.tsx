import { LayoutBlockContext } from "./layout-deletion";
import { CardParts } from "./layout-row";
import { screenScale } from "../../components/shared/screen-scale";
import { useInPlaceholder } from "../../components/shared/loading";
import { createPortal } from "react-dom";
import {
  Children,
  createContext,
  Fragment,
  isValidElement,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { cardOrganizerKind, organizerTitleBase } from "../../../shared/organizers";
import { builtinCard, cardsSwipeOnPhone, cardTitle, GRID_COLUMNS, isPageInBlock, isToolbarBlock, layoutItemGone, type LayoutBlock, type LayoutDoc } from "../../../shared/layout";
import { allCardsHidden, blockShown, emptyRows, hideHere, isPageCard, lineFolded, sameLine, setHeight, viewGrid, type LineRef, type PageGridSpec } from "../../../shared/page-grid";
import { cardGroups, type CardGroup } from "./carousel/card-groups";
import type { CarouselCard } from "./carousel/card-carousel";
import { PageCards } from "./carousel/page-cards";
import { useSteadyPhone } from "./carousel/steady-phone";
import { liftOffsets, lineKey, type LineBox, type PlacedBox } from "../../../shared/fold-placement";
import { fillStyle, GridLayout } from "./grid-layout";
import { blockFillDefault, useRecordColumns } from "./record-columns";
import { BlockFoldConfigContext, BlockFoldContext } from "../../components/shared/card-fold";
import { CustomCard } from "../../components/custom-card";
import { BlockHeading, blockHeadingKey } from "./block-heading";
import { variantNames } from "./text-variants";
import {
  codeDefault,
  PageLayoutProvider,
  usePageLayout,
  withBuiltins,
  type BuiltinBlock,
  type CodeColumns,
  type PageLayout,
} from "./layout-state";
import { styleClass, styleVars } from "./layout-style-view";
import { usePermissions } from "../permissions";
import { useLiveEdit } from "../copy";
import { blockVisible } from "../../../shared/block-visibility";
import { roleKeyOf, type Actor } from "../../../shared/access";
import { conditionsMet, type Condition } from "../../../shared/show-when";
import { betweenPx, glanceStyle, organizerStyle, pageDefaultsCss, pageTitleCss, type PageDefaults } from "../../../shared/page-defaults";
import { usePageDefaults } from "./app-defaults";
import { EmptyState } from "../../components/shared/empty-state";
import { AllCardsHidden } from "./all-cards-hidden";
import { NothingForRole } from "./nothing-for-role";
import { soleBlockId, SoleCardContext, useSoleCard, type SoleCard } from "./sole-card";

// The entire layout toolbar and editor are loaded only when an Admin edits.
// Loaded with what draws a table's columns in the editor, so opening the editor
// never puts a table's placeholder over rows that are already on screen.
const PageGridEditor = lazy(async () => (await Promise.all([import("./page-grid-editor"), import("../../components/layout-table")]))[0]);
import { LazyPageNote } from "../../features/notes/lazy-page-note";
import { ContentButton, ContentList, contentTextKind } from "../../components/content-view";
import { NotesFold, noteLabel, OrganizerFold } from "./notes-fold";
import { blockPartKind } from "../../../shared/layout-editability";
import { blockOrganizerKind, isGlance } from "./element-kinds";
import type { OrganizerKind } from "../../../shared/organizers";

// A page's arrangeable layout. Each <Block> is one of the page's
// built-in sections. With no saved layout and outside edit mode the page renders
// its children exactly as before, with no wrapper. With a saved layout the
// blocks sit on the page grid (version 5): each row has
// its own columns, shares of the content width, and its own minimum height in
// px, so rows adding up to more than the screen make the page
// scroll. Each block fills its whole cell, merged area or stack row, an
// empty cell beside one keeping its space. In edit mode an Admin edits that
// grid. The edit chrome's wording isn't wrapped in <T>.

// Set inside a page grid's cell: a PageGrid there (an event tab's grid). Its
// rows follow the same rule and the outer cell scrolls; only its
// edit toolbar sits differently.
export const GridNesting = createContext(false);
// The blocks hidden on this page's record, for live edit's
// "Hidden on this event" badge (live edit still shows them).
export const HiddenHere = createContext<ReadonlySet<string>>(new Set());
const noneHidden: ReadonlySet<string> = new Set();
// Gap between tracks, px (matches .page-grid).
export const GRID_GAP = 12;
// The page's blocks that never fold (<Block fold={false}>).
export const UnfoldedBlocks = createContext<ReadonlySet<string>>(new Set());

// The grid's frame: its width is the content width (columns' shares of it).
// Recomputed on resize. The editor draws in the same frame, so edit and view
// agree to the pixel.
export function useGridFrame() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(() => ({ width: 0 }));
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const next = { width: element.clientWidth };
      setSize((current) => (current.width === next.width ? current : next));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, []);
  return { ref, width: size.width };
}

type BlockProps = {
  id: string;
  // The block's name in the edit chrome and the Hidden items tray.
  name: string;
  // Height of its row in the code default grid, relative to the others.
  // w is kept for existing call sites; the code default is one column.
  w?: number;
  h?: number;
  // False: the block never folds, so it has no fold arrow (a page's
  // only table, a row of buttons).
  fold?: false;
  // The card starts with no title; the editor's Show header turns it on. Only
  // on a grid with `columns`, which draws its cards in their blocks before
  // anything is saved.
  titleHidden?: boolean;
  // The block ends right after its content, whatever height its row was given
  // (a list that grows and shrinks with its filter).
  fit?: true;
  // A layout saved before the page had the block gets it in a full-width row at
  // the bottom, not under the right-hand column.
  ownRow?: true;
  children: ReactNode;
};

// A marker: PageGrid reads its props and places its children.
export function Block({ id, children }: BlockProps) {
  return <LayoutBlockContext.Provider value={id}><BlockHeading blockId={id}><CardParts rowKey={`${id}.parts`}>{children}</CardParts></BlockHeading></LayoutBlockContext.Provider>;
}

export const blockName = (block: LayoutBlock, builtins: BuiltinBlock[]) =>
  block.kind === "builtin"
    ? (builtins.find((b) => b.id === block.id)?.name ?? block.id)
    : block.kind === "card"
      ? cardTitle(block.card) || organizerTitleBase[cardOrganizerKind(block.card)]
      : variantNames[block.variant];

// Whether the viewer's role sees none of a page's parts: nothing is
// left to show, and either a part was hidden from the role or the code left
// the page's content out for the role (`withheld`). Parts the code didn't
// render this time (still loading, another tab) don't count as hidden, so a
// page that is only empty for now stays as it is.
export function roleSeesNothing(
  pageKey: string,
  blocks: readonly LayoutBlock[],
  rendered: { has: (id: string) => boolean },
  role: string | undefined,
  withheld = false,
): boolean {
  const visible = (block: LayoutBlock) => blockVisible(pageKey, block, role);
  if (blocks.some((block) => visible(block) && (block.kind !== "builtin" || rendered.has(block.id)))) return false;
  return withheld || blocks.some((block) => !visible(block));
}

// A block's wrapper classes as everyone sees it: "Hide on phone"
// hides it below 900px and its cell stays empty.
// `kind`, the organizer it is, so its preset is drawn for that kind.
export function blockClass(block: LayoutBlock, kind?: OrganizerKind | null, defaults: PageDefaults = noDefaults) {
  return [styleClass(blockLook(block, defaults), blockTextKind(block)), kind && `layout-organizer-${kind}`, block.hidePhone && "layout-hide-phone"].filter(Boolean).join(" ");
}
const noDefaults: PageDefaults = {};
// An organizer's style as the page draws it, its Page defaults filling
// what it leaves unset; a page's loose Divider keeps its own.
// At a glance has no card look, whatever the page's or its own saved style says;
// only a text color and its own margins reach it.
export function blockLook(block: LayoutBlock, defaults: PageDefaults) {
  if (block.kind === "text") return block.style;
  const style = organizerStyle(block.style, defaults);
  return isGlance(block) ? glanceStyle(style) : style;
}
// The blocks drawn as folded lines are: their line drops its set height and
// takes its content's (folded cards, At a glance and the code's `fit` blocks).
export const contentHeightBlocks = (
  blocks: readonly LayoutBlock[], folded: ReadonlySet<string>, builtins: readonly BuiltinBlock[] = [],
): ReadonlySet<string> => {
  const fits = new Set(builtins.filter((builtin) => builtin.fit).map((builtin) => builtin.id));
  return new Set([...folded, ...blocks.filter((block) => isGlance(block) || (block.kind === "builtin" && fits.has(block.id))).map((block) => block.id)]);
};
// The gap between organizers, from the Page defaults.
export const pageGap = (defaults: PageDefaults) => (defaults.between ? betweenPx[defaults.between] : GRID_GAP);
// The CSS a page's text, label and table defaults add, and the
// marker that scopes it to the page's grid.
export function PageDefaultsStyle({ pageKey, defaults }: { pageKey: string; defaults: PageDefaults }) {
  const css = [pageDefaultsCss(pageKey, defaults), pageTitleCss(defaults)].filter(Boolean).join("\n");
  return css ? <style data-page-defaults-for={pageKey}>{css}</style> : null;
}
// A text block's kind of text, for its S/M/L sizes.
export const blockTextKind = (block: LayoutBlock) => (block.kind === "text" ? contentTextKind(block.variant) : undefined);

function TextBlock({ pageKey, block }: { pageKey: string; block: Extract<LayoutBlock, { kind: "text" }> }) {
  if (block.variant === "heading") return <h2 className="layout-text-heading">{block.text}</h2>;
  // A Button opens a Flowbase page or a web link; a List shows its lines.
  if (block.variant === "button") return <ContentButton text={block.text} link={block.link} />;
  if (block.variant === "list") return <ContentList text={block.text} listStyle={block.listStyle} />;
  // A Divider is a line across its cell.
  if (block.variant === "divider") return <hr className="layout-text-divider" />;
  // A Note is a notes doc, read and edited here in normal mode.
  // It folds like a card when the Admin lets people collapse it.
  if (block.variant === "note")
    return (
      <NotesFold label={noteLabel(block.noteTitle, block.text, "Note")} foldKey={`${block.id}.note`}>
        <LazyPageNote pageKey={pageKey} itemId={block.id} fallback={block.text} className="layout-text-note" />
      </NotesFold>
    );
  return <p className="layout-text-body">{block.text}</p>;
}

// What a page's own arrangement draws from (PageGrid's `arrange`): its
// layout (the Admin's, or the code default), whether the Admin saved one, the
// code's blocks and their content, and whom it is shown to.
export type GridParts = {
  doc: LayoutDoc;
  saved: boolean;
  builtins: BuiltinBlock[];
  content: Map<string, ReactNode>;
  record: PageLayout["record"];
  role: string | undefined;
  actor: Actor | null;
  // On a phone: the cards belong in a carousel (carousel/page-cards.tsx).
  swiped: boolean;
};

export function PageGrid({
  pageKey,
  record = null,
  blockIds,
  columns,
  hiddenHere = noneHidden,
  onVisibleIds,
  withheld = false,
  arrange,
  children,
}: {
  // Outside live edit, draws the page's blocks its own way in place of
  // the grid (a person's own Dashboard columns). Live edit still edits and
  // shows the shared layout.
  arrange?: (parts: GridParts) => ReactNode;
  // The code left the page's content out because the viewer's role
  // can't read it. With nothing else shown (no card the Admin added that the
  // role sees), the page says "Nothing here for your role".
  withheld?: boolean;
  // Told the ids of the code's blocks this viewer could see here
  // (role visibility and "Show only when" applied), e.g. for the event's Cards menu.
  onVisibleIds?: (ids: string[]) => void;
  pageKey: string;
  // Block ids hidden on this record. View mode leaves them out (see
  // hideHere); live edit shows them with a badge.
  hiddenHere?: ReadonlySet<string>;
  record?: PageLayout["record"];
  // The code default in columns rather than one column: shown on
  // the grid even before a layout is saved, and where live edit starts.
  columns?: CodeColumns;
  // Every id a <Block> here can have, when the ids aren't literal (built from a
  // list). The key manifest (scripts/live-edit-keys.mjs) reads it.
  blockIds?: readonly string[];
  children: ReactNode;
}) {
  const elements = Children.toArray(children).filter(
    (child): child is ReactElement<BlockProps> => isValidElement(child) && child.type === Block,
  );
  if (import.meta.env.DEV && blockIds)
    for (const element of elements)
      if (!blockIds.includes(element.props.id))
        console.error(`PageGrid ${pageKey}: block "${element.props.id}" is missing from blockIds.`);
  const builtins: BuiltinBlock[] = elements.map((element) => ({
    id: element.props.id,
    name: element.props.name,
    w: element.props.w ?? GRID_COLUMNS,
    h: element.props.h ?? 8,
    ...(element.props.titleHidden && { titleHidden: true }),
    fit: element.props.fit,
    ...(element.props.ownRow && { ownRow: true }),
  }));
  const content = new Map(elements.map((element) => [element.props.id, element.props.children]));
  const unfoldedKey = elements.filter((element) => element.props.fold === false).map((element) => element.props.id).join(",");
  const unfolded = useMemo(() => new Set(unfoldedKey ? unfoldedKey.split(",") : []), [unfoldedKey]);
  const layout = usePageLayout(pageKey, builtins, record, columns);
  const { actor } = usePermissions();
  // "Preview as…" a role: the page as that role sees it.
  const preview = useLiveEdit().previewRole;
  const role = preview ?? (actor ? roleKeyOf(actor) : undefined);
  const visibleKey = onVisibleIds
    ? (layout.doc ? withBuiltins(layout.doc, builtins) : codeDefault(builtins, columns)).blocks
        .filter((block) => block.kind === "builtin" && content.has(block.id) && blockShown(block)
          && recordMeets(layout.record, block.showWhen, actor) && blockVisible(pageKey, block, role))
        .map((block) => block.id)
        .join(",")
    : "";
  useEffect(() => {
    onVisibleIds?.(visibleKey ? visibleKey.split(",") : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids, not the callback, decide.
  }, [visibleKey]);
  const nested = useContext(GridNesting);
  // On a phone the page's cards are swiped one at a time.
  const phone = useSteadyPhone();
  const swiped = phone && !layout.editing && cardsSwipeOnPhone(pageKey) && (!nested || isPageInBlock(pageKey));
  const doc = layout.doc ? withBuiltins(layout.doc, builtins) : codeDefault(builtins, columns);
  const sole = useSoleCard();
  if (sole) {
    // The card may sit on a page inside one of this page's blocks.
    if (sole.pageKey !== pageKey) return <>{[...content].map(([id, node]) => <Fragment key={id}>{node}</Fragment>)}</>;
    // One the page left out this time (nothing to show) says so in its place.
    const id = soleBlockId(sole, [...content.keys()]);
    const block = doc.blocks.find((each) => each.id === id) ?? { kind: "builtin" as const, id, x: 0, y: 0, w: 1, h: 1 };
    return (
      <PageLayoutProvider value={layout}>
        <UnfoldedBlocks.Provider value={unfolded}>
          {blockShown(block) && blockVisible(pageKey, block, role) && (
            <SoleBlock sole={sole} pageKey={pageKey} doc={doc} block={block} builtins={builtins} content={content} record={layout.record} />
          )}
        </UnfoldedBlocks.Provider>
      </PageLayoutProvider>
    );
  }
  // A top-level page with nothing for this role says so (view mode
  // only: live edit shows every part, and "Preview as…" a role edits).
  if (!layout.editing && !nested) {
    const authored = doc.blocks.filter((block) => blockShown(block) && recordMeets(layout.record, block.showWhen, actor)
      && !(block.kind === "builtin" && hiddenHere.has(block.id)));
    if (roleSeesNothing(pageKey, authored, content, role, withheld))
      return <PageLayoutProvider value={layout}><NothingForRole /></PageLayoutProvider>;
  }
  // The layout hides every card this page has: say so rather than draw nothing
  // (live edit lists them in its Deleted panel).
  if (!layout.editing && allCardsHidden(doc.blocks, content))
    return <PageLayoutProvider value={layout}><AllCardsHidden pageKey={pageKey} doc={doc} builtins={builtins} heading={!nested} /></PageLayoutProvider>;
  if (!layout.editing && arrange)
    return (
      <PageLayoutProvider value={layout}>
        {arrange({ doc, saved: Boolean(layout.doc), builtins, content, record: layout.record, role, actor, swiped })}
      </PageLayoutProvider>
    );
  // No saved layout: the page as its code lays it out, minus the cards this role
  // can't read. Likewise a page with no blocks in its code
  // whose saved layout shows none (only header edits, or only cards the code
  // has since removed): its own content, such as "Nothing yet", not an empty grid.
  if (!layout.editing && ((!layout.doc && !columns) || (!elements.length && !doc.blocks.some(blockShown)))) {
    const shown = Children.toArray(children).filter(
      (child) =>
        !isValidElement<BlockProps>(child) ||
        child.type !== Block ||
        (!hiddenHere.has(child.props.id) &&
          blockVisible(pageKey, { kind: "builtin", id: child.props.id, x: 0, y: 0, w: 1, h: 1 }, role)),
    );
    return (
      <PageLayoutProvider value={layout}>
        {swiped ? <BareCards pageKey={pageKey}>{shown}</BareCards> : shown}
      </PageLayoutProvider>
    );
  }
  const Drawn = swiped ? PhoneView : GridView;
  return (
    <PageLayoutProvider value={layout}>
      <UnfoldedBlocks.Provider value={unfolded}>
      {layout.editing ? (
        <HiddenHere.Provider value={hiddenHere}>
          <Suspense fallback={null}><PageGridEditor layout={layout} doc={doc} builtins={builtins} content={content} /></Suspense>
        </HiddenHere.Provider>
      ) : (
        <Drawn pageKey={pageKey} doc={doc} content={content} record={layout.record} role={role} actor={actor} builtins={builtins} hiddenHere={hiddenHere} saved={Boolean(layout.doc)} />
      )}
      </UnfoldedBlocks.Provider>
    </PageLayoutProvider>
  );
}

// The one card of a page drawn away from it, in the slot it was asked into, with
// its own style and the page's defaults.
function SoleBlock({ sole, pageKey, doc, block, builtins, content, record }: {
  sole: SoleCard;
  pageKey: string;
  doc: LayoutDoc;
  block: LayoutBlock;
  builtins: BuiltinBlock[];
  content: Map<string, ReactNode>;
  record: PageLayout["record"];
}) {
  const defaults = usePageDefaults(doc.defaults);
  const { slot, onPlaced } = sole;
  useLayoutEffect(() => {
    if (!slot) return;
    onPlaced(true);
    return () => onPlaced(false);
  }, [slot, onPlaced]);
  if (!slot) return null;
  return createPortal(
    <SoleCardContext.Provider value={null}>
      <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
      <div data-page-defaults={pageKey} className={`page-grid-block ${blockClass(block, blockOrganizerKind(pageKey, block), defaults)}`}
        style={styleVars(blockLook(block, defaults), blockTextKind(block))}>
        <GridNesting.Provider value={true}>
          <BlockFoldConfigContext.Provider value={block.fold ?? null}>
            <BlockContent pageKey={pageKey} block={block} content={content} record={record} builtinName={block.kind === "builtin" ? sole.title : blockName(block, builtins)} />
          </BlockFoldConfigContext.Provider>
        </GridNesting.Provider>
      </div>
    </SoleCardContext.Provider>,
    slot,
  );
}

// View mode: no guides, labels or controls. A block the code didn't
// render this time (another tab, a permission) or that this role can't see is
// absent: a column, row or stack row holding only absent blocks collapses, and
// so does a row that holds no block at all; the others keep their shares and
// heights, and an empty cell beside a card keeps its space.
// Each row is its height in px at least and
// grows to fit its cards; every card fills its cell, so a row that
// grows stretches each card in it, except a record page's card in
// a column, which is sized as RecordColumns says.
type ViewProps = {
  pageKey: string;
  hiddenHere: ReadonlySet<string>;
  doc: LayoutDoc;
  // The Admin saved this layout; else it is the code's own.
  saved: boolean;
  content: Map<string, ReactNode>;
  record: PageLayout["record"];
  role: string | undefined;
  builtins: BuiltinBlock[];
  actor: Actor | null;
};
function visibleGrid({ pageKey, doc, content, record, role, actor, hiddenHere }: ViewProps) {
  // A block whose conditions the record doesn't meet is left out and
  // its cell stays empty, like a hidden block. Re-checked whenever the page's
  // record changes (a status change, an Edit save).
  const authored = doc.blocks.filter((block) => blockShown(block) && recordMeets(record, block.showWhen, actor));
  const { shown, present } = hideHere(
    authored,
    authored.filter((block) => blockVisible(pageKey, block, role) && (block.kind !== "builtin" || content.has(block.id))),
    hiddenHere,
  );
  const view = viewGrid(doc.grid, shown, present, emptyRows(doc.grid, doc.blocks));
  // "Hide on phone" never leaves a phone with no card: it counts only while
  // another card on the page shows there.
  return { view, phoneHides: view.items.some((block) => isPageCard(block) && !block.hidePhone) };
}
function GridView(props: ViewProps) {
  const { pageKey, doc, content, record, builtins } = props;
  const { view, phoneHides } = visibleGrid(props);
  const frame = useGridFrame();
  // A record page's cards in columns keep their own height (its own
  // grid's; a grid inside a card keeps the usual fill).
  const inCard = useContext(GridNesting);
  const columnSizing = useRecordColumns();
  const recordColumns = inCard ? null : columnSizing;
  // A placeholder's cards carry their id as data-placeholder-block.
  const blockIdAttribute = useInPlaceholder() ? "data-placeholder-block" : "data-block-id";
  // The page's own defaults over the app's.
  const defaults = usePageDefaults(doc.defaults);
  // A folded card is only as tall as its header, and a row whose
  // cards are all folded shrinks to them, so the cards below move up.
  const folds = useBlockFolds();
  const short = contentHeightBlocks(view.items, folds.folded, builtins);
  const collapsed = (ref: LineRef) => lineFolded(view.items, ref, short);
  // Each block's height while open, for a folded card's kept space. The
  // observer lives in an effect (StrictMode-safe); every render it watches the
  // grid's blocks and notes the open ones' heights.
  const openHeights = useRef(new Map<string, number>());
  // How far each block moves up into space folded cards free above
  // it (column-based collapse). Recomputed on fold, unfold or resize only, at
  // most once a frame; the grid's one ResizeObserver reports resizes.
  const [lifts, setLifts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const liftsRef = useRef(lifts);
  liftsRef.current = lifts;
  const placeRef = useRef<() => void>(() => {});
  placeRef.current = () => {
    const next = folds.folded.size ? measureLifts(frame.ref.current, view.grid, view.items, folds.folded, liftsRef.current) : new Map<string, number>();
    if (!sameLifts(next, liftsRef.current)) setLifts(next);
  };
  const frameRequest = useRef(0);
  const [observer, setObserver] = useState<ResizeObserver | null>(null);
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver((entries) => {
      for (const entry of entries) note(entry.target as HTMLElement);
      // One placement per resize burst, on the next frame.
      if (!frameRequest.current)
        frameRequest.current = requestAnimationFrame(() => {
          frameRequest.current = 0;
          placeRef.current();
        });
    });
    setObserver(watcher);
    return () => {
      watcher.disconnect();
      cancelAnimationFrame(frameRequest.current);
      frameRequest.current = 0;
    };
  }, []);
  const foldKey = [...folds.folded].sort().join(",");
  useLayoutEffect(() => {
    placeRef.current();
  }, [foldKey]);
  useLayoutEffect(() => {
    const blocks = document.querySelectorAll<HTMLElement>(
      `.page-grid[data-page-layout="${CSS.escape(pageKey)}"] :is(.grid-line, .grid-subrow) > [data-block-id]`,
    );
    for (const element of blocks) {
      note(element);
      observer?.observe(element);
    }
  });
  function note(element: HTMLElement) {
    const id = element.dataset.blockId;
    // In layout px: the live-edit zoom draws the page scaled.
    if (id && !element.dataset.folded) openHeights.current.set(id, element.getBoundingClientRect().height / screenScale(element));
  }
  const reservedHeight = (ref: LineRef) => collapsed(ref) ? 0 : Math.max(0, ...view.items
    .filter((block) => folds.folded.has(block.id) && sameLine(block, ref))
    .map((block) => openHeights.current.get(block.id) ?? 0));
  return (
    <>
    <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
    <GridLayout
      grid={view.grid}
      items={view.items}
      colGap={pageGap(defaults)}
      rowGap={pageGap(defaults)}
      className="page-grid"
      rootRef={frame.ref}
      rootProps={{ "data-page-layout": pageKey, "data-page-defaults": pageKey }}
      collapsed={collapsed}
      reservedHeight={reservedHeight}
      levelStacks={recordColumns === "level"}
      renderItem={(block, place) => {
        const fillDefault = blockFillDefault(pageKey, recordColumns, view.grid, place.slot);
        // A folded card beside an open one shrinks to
        // its header; the line's minimum height keeps the open neighbor's size.
        return (
        <div
          key={block.id}
          className={`page-grid-block ${blockClass(phoneHides ? block : { ...block, hidePhone: undefined }, blockOrganizerKind(pageKey, block), defaults)}`}
          // The card fills its cell; "Fill the whole space" off keeps
          // the older rule (its row's set height at least, then its own
          // content), the default for a record page's card in a column.
          // Folded: just its header.
          style={{ ...place.style, ...fillStyle(block, view.grid, place.slot, short.has(block.id), fillDefault), ...styleVars(blockLook(block, defaults), blockTextKind(block)), ...(lifts.get(block.id) ? { marginTop: -lifts.get(block.id)! } : {}) }}
          {...{ [blockIdAttribute]: block.id }}
          {...(headingDeleted(pageKey, doc, block) && { role: "region", "aria-label": blockName(block, builtins) })}
          data-fill={(block.fill ?? fillDefault) ? undefined : "false"}
          data-folded={folds.folded.has(block.id) ? "true" : undefined}
          data-lifted={lifts.get(block.id) ? "true" : undefined}
        >
          <GridNesting.Provider value={true}>
            <BlockFoldContext.Provider value={folds.reporter(block.id)}>
              <BlockFoldConfigContext.Provider value={block.fold ?? null}>
                <BlockContent pageKey={pageKey} block={block} content={content} record={record} builtinName={blockName(block, builtins)} />
              </BlockFoldConfigContext.Provider>
            </BlockFoldContext.Provider>
          </GridNesting.Provider>
        </div>
        );
      }}
    />
    </>
  );
}

// What is swiped on a phone: a page's cards, and a loose Note. At a glance, a
// heading, a line, a button and the page's own toolbar stay on the page.
const isSwiped = (pageKey: string, block: LayoutBlock) =>
  block.kind === "text" ? block.variant === "note" : !isGlance(block) && !isToolbarBlock(pageKey, block.id);

// The same blocks on a phone: the cards in carousels, a record page's in one for
// each column, and what is never swiped in its place between them. A
// card is as tall as its content, at least the height an Admin set for it.
function PhoneView(props: ViewProps) {
  const { pageKey, doc, saved, content, record, builtins } = props;
  const { view, phoneHides } = visibleGrid(props);
  const items = phoneHides ? view.items.filter((block) => !block.hidePhone) : view.items;
  const defaults = usePageDefaults(doc.defaults);
  const folds = useBlockFolds();
  const short = contentHeightBlocks(items, folds.folded, builtins);
  const byColumn = useRecordColumns() !== null;
  const blockIdAttribute = useInPlaceholder() ? "data-placeholder-block" : "data-block-id";
  const cards = items.map((block): CarouselCard => ({
    id: block.id,
    name: blockName(block, builtins),
    node: (
      <div
        key={block.id}
        className={`page-grid-block ${blockClass({ ...block, hidePhone: undefined }, blockOrganizerKind(pageKey, block), defaults)}`}
        style={{ minHeight: saved && !short.has(block.id) ? setHeight(view.grid, block) : undefined, ...styleVars(blockLook(block, defaults), blockTextKind(block)) }}
        {...{ [blockIdAttribute]: block.id }}
        {...(headingDeleted(pageKey, doc, block) && { role: "region", "aria-label": blockName(block, builtins) })}
        data-folded={folds.folded.has(block.id) ? "true" : undefined}
      >
        <GridNesting.Provider value={true}>
          <BlockFoldContext.Provider value={folds.reporter(block.id)}>
            <BlockFoldConfigContext.Provider value={block.fold ?? null}>
              <BlockContent pageKey={pageKey} block={block} content={content} record={record} builtinName={blockName(block, builtins)} />
            </BlockFoldConfigContext.Provider>
          </BlockFoldContext.Provider>
        </GridNesting.Provider>
      </div>
    ),
  }));
  return (
    <>
      <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
      <PageCards pageKey={pageKey} gap={pageGap(defaults)} cards={cards} groups={cardGroups(view.grid, items, { byColumn, isCard: (block) => isSwiped(pageKey, block) })} />
    </>
  );
}

// The same for a page with nothing saved, which its code draws without a grid:
// its blocks in one carousel, anything else it draws in its place.
function BareCards({ pageKey, children }: { pageKey: string; children: ReactNode[] }) {
  const groups: CardGroup[] = [];
  const cards = children.map((child, index): CarouselCard => {
    const block = isValidElement<BlockProps>(child) && child.type === Block ? child.props : null;
    const id = block?.id ?? `part-${index}`;
    const last = groups.at(-1);
    if (!block || isToolbarBlock(pageKey, id)) groups.push({ kind: "plain", id });
    else if (last?.kind === "cards") last.ids.push(id);
    else groups.push({ kind: "cards", ids: [id] });
    return { id, name: block?.name ?? id, node: block ? <div key={id} className="page-grid-block" data-block-id={id}>{child}</div> : <Fragment key={id}>{child}</Fragment> };
  });
  if (!groups.some((group) => group.kind === "cards" && group.ids.length > 1)) return <>{children}</>;
  return <PageCards pageKey={pageKey} gap={GRID_GAP} cards={cards} groups={groups} />;
}

// Measures the grid's rows, stack rows and blocks (screen px back
// to layout px for the live-edit zoom, and as if no block had moved yet) and
// works out each block's move up (liftOffsets).
function measureLifts(
  root: HTMLElement | null,
  grid: PageGridSpec,
  items: LayoutBlock[],
  folded: ReadonlySet<string>,
  current: ReadonlyMap<string, number>,
): Map<string, number> {
  if (!root) return new Map();
  const scale = screenScale(root) || 1;
  const lines = new Map<string, LineBox>();
  for (const row of root.querySelectorAll<HTMLElement>(":scope > .grid-row")) {
    const rect = row.getBoundingClientRect();
    lines.set(lineKey({ y: Number(row.dataset.row) }), { top: rect.top / scale, bottom: rect.bottom / scale });
  }
  for (const sub of root.querySelectorAll<HTMLElement>(":scope > .grid-row > .grid-stack > .grid-subrow")) {
    const rect = sub.getBoundingClientRect();
    const at = Number(sub.dataset.stack?.split(".")[1]);
    lines.set(lineKey({ y: Number(sub.dataset.row), at, sub: Number(sub.dataset.sub) }), { top: rect.top / scale, bottom: rect.bottom / scale });
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  const boxes: PlacedBox[] = [];
  for (const element of root.querySelectorAll<HTMLElement>(":scope > .grid-row > [data-block-id], :scope > .grid-row > .grid-stack > .grid-subrow > [data-block-id]")) {
    const item = byId.get(element.dataset.blockId ?? "");
    if (!item) continue;
    const rect = element.getBoundingClientRect();
    const lift = current.get(item.id) ?? 0;
    const isFolded = folded.has(item.id);
    boxes.push({
      id: item.id,
      y: item.y,
      at: item.at,
      sub: item.sub,
      left: rect.left / scale,
      right: rect.right / scale,
      top: rect.top / scale + lift,
      // A moved folded card is start-aligned, so its bottom moved with it.
      bottom: rect.bottom / scale + (isFolded ? lift : 0),
      folded: isFolded,
    });
  }
  return liftOffsets(grid, boxes, lines);
}

const sameLifts = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) =>
  a.size === b.size && [...a].every(([id, lift]) => b.get(id) === lift);

// A card whose heading the Admin deleted (its renamed block
// heading, or a title bar hidden in the older form) is a region named after its
// block, so a screen reader still announces it. A custom card without a title
// names its own section (custom-card.tsx).
function headingDeleted(pageKey: string, doc: LayoutDoc, block: LayoutBlock) {
  if (block.style?.titleHidden) return true;
  const text = block.kind === "builtin" ? doc.texts?.[blockHeadingKey(pageKey, block.id)] : undefined;
  return Boolean(text && (text.deleted || text.removed));
}

// Each block's foldable cards report whether they are folded; a
// block is folded when it has some and all of them are.
export function useBlockFolds() {
  const [reports, setReports] = useState(() => new Map<string, Map<string, boolean>>());
  const reporters = useRef(new Map<string, (id: string, folded: boolean | null) => void>());
  const reporter = useCallback((blockId: string) => {
    let report = reporters.current.get(blockId);
    if (!report) {
      report = (id, folded) => setReports((current) => {
        const had = current.get(blockId);
        if (folded === null ? !had?.has(id) : had?.get(id) === folded) return current;
        const cards = new Map(had);
        if (folded === null) cards.delete(id);
        else cards.set(id, folded);
        const next = new Map(current);
        if (cards.size) next.set(blockId, cards);
        else next.delete(blockId);
        return next;
      });
      reporters.current.set(blockId, report);
    }
    return report;
  }, []);
  const folded = useMemo(
    () => new Set([...reports].filter(([, cards]) => [...cards.values()].every(Boolean)).map(([blockId]) => blockId)),
    [reports],
  );
  return { folded, reporter };
}

// Whether the page record meets an element's conditions. With no
// record (not a record page) conditions don't apply.
export function recordMeets(record: PageLayout["record"], conditions: Condition[] | undefined, actor: Actor | null): boolean {
  if (!conditions?.length || !record) return true;
  return conditionsMet(record.source, record.row ?? null, conditions, { actor });
}

// A built-in card the code has nothing to put in right now (no payment
// suggestions): its name and the shared empty look, so the card keeps its
// place open, folded and after a reload. A block meant to stay blank holds an
// empty fragment.
function NothingInCard({ name }: { name: string }) {
  return (
    <section className="panel">
      <div className="section-heading"><h2>{name}</h2></div>
      <EmptyState />
    </section>
  );
}

export function BlockContent({
  pageKey,
  block,
  content,
  record,
  builtinName,
}: {
  pageKey: string;
  block: LayoutBlock;
  // A built-in block's name, the folded label of a Notes block.
  builtinName?: string;
  content: Map<string, ReactNode>;
  record: PageLayout["record"];
}) {
  const unfolded = useContext(UnfoldedBlocks);
  if (block.kind === "builtin") {
    // A built-in card whose values the Admin edited renders through
    // the custom-card path, which asks only for fields the viewer may read.
    const edited = block.data ? builtinCard(pageKey, block.id, block.data) : null;
    if (!edited) {
      // What the page puts straight in a built-in card is its parts.
      const placed = content.get(block.id);
      const body = <LayoutBlockContext.Provider value={block.id}><BlockHeading blockId={block.id}><CardParts rowKey={`${block.id}.parts`}>{Children.toArray(placed).length ? placed : <NothingInCard name={builtinName ?? block.id} />}</CardParts></BlockHeading></LayoutBlockContext.Provider>;
      // A block that never folds: no arrow on it, and none on a card in it.
      if (unfolded.has(block.id) || isGlance(block))
        return <BlockFoldContext.Provider value={null}><BlockFoldConfigContext.Provider value={null}>{body}</BlockFoldConfigContext.Provider></BlockFoldContext.Provider>;
      // Every built-in organizer folds; one
      // with no card of its own that folds folds as a whole.
      const notes = blockPartKind(pageKey, block.id) === "notes";
      return <OrganizerFold label={builtinName ?? (notes ? "Notes" : block.id)} foldKey={`${block.id}.${notes ? "notes" : "block"}`} textSummary={notes}>{body}</OrganizerFold>;
    }
    return <OrganizerFold label={builtinName ?? block.id} foldKey={`${block.id}.block`}><CustomCard card={edited} cardId={block.id} pageKey={pageKey} record={record ? { source: record.source, id: record.id } : null} /></OrganizerFold>;
  }
  if (block.kind === "card") {
    const titleHidden = Boolean(block.style?.titleHidden);
    const card = <CustomCard card={block.card} cardId={block.id} pageKey={pageKey} organizer titleHidden={titleHidden} record={record ? { source: record.source, id: record.id } : null} />;
    if (!titleHidden) return card;
    // A hidden title leaves the card no heading for the
    // arrow, so the organizer folds as a whole, labelled by its title (a
    // Note's by its doc's title or first line).
    const note = block.card.organizer === "note" && block.card.display.type === "boxes"
      ? block.card.display.boxes.find((box) => box.kind === "note" && !layoutItemGone(box)) : undefined;
    const title = block.card.title || organizerTitleBase[cardOrganizerKind(block.card)];
    return (
      <OrganizerFold label={note ? noteLabel(note.noteTitle, note.text ?? "", title) : title} foldKey={`${block.id}.${note ? "note" : "block"}`} textSummary={Boolean(note)}>
        <BlockFoldContext.Provider value={null}>
          <BlockFoldConfigContext.Provider value={null}>{card}</BlockFoldConfigContext.Provider>
        </BlockFoldContext.Provider>
      </OrganizerFold>
    );
  }
  return <TextBlock pageKey={pageKey} block={block} />;
}

