import { elementName } from "./element-kinds";
import { Children, cloneElement, Fragment, isValidElement, lazy, type ReactElement, type ReactNode } from "react";
import { T } from "../copy";
import { layoutItemGone, type LayoutRow as SavedRow } from "../../../shared/layout";
import { Selectable } from "./selectable";
import { shownTo, useViewerRole } from "./viewer-role";
import { usePageLayoutContext, type PageLayout } from "./layout-context";
import { styleClass, styleVars } from "./layout-style-view";
import { useLayoutBlockId } from "./layout-deletion";
import { blockPartKind } from "../../../shared/layout-editability";

// Buttons, toggles and filters in a row as layout items: a page's
// action row, a card heading's actions, a filter bar, a calendar toolbar. In
// live edit the Admin selects one and moves it left or right within
// its row (not out of it), recolors it, hides it, limits it
// to some roles, or deletes it to Deleted items. Hiding or deleting hides the
// control only: permissions and the action itself are unchanged.
//
// An item's id is its <LayoutItem id> or <FilterItem id>, else the first wording key (<T id> or a
// copyId) inside it, so the ids follow the wording key rules. A
// child with neither stays where the code puts it and can't be moved; the
// guard test (tests/settings/layout-row-coverage.test.ts) keeps new ones out.

export function LayoutItem({ children }: { id: string; name?: string; children: ReactNode }) {
  return <>{children}</>;
}


// A filter in a filter bar, so the Admin can move, hide and delete it: `id` is
// saved with the layout and `name` shows in the editor's list. `keys` are the
// values it sets in the bar's FilterState (its id when left out): a filter off
// the bar goes back to its default there. `view`: it switches what the page
// shows (Past or Lost) rather than narrowing it, so on a phone it stays on the
// page, out of the Filters sheet.
export type FilterItemProps = { id: string; name: string; keys?: readonly string[]; view?: boolean; children: ReactNode };
export function FilterItem({ children }: FilterItemProps) {
  return <>{children}</>;
}

type Item = { id: string; name: string };
type RowItemState = NonNullable<SavedRow["items"]>[string];
// Props searched after the children (scripts/layout-row-coverage.mjs reads the same).
const LABEL_PROPS = ["label", "placeholder", "summary", "title"];
const textOf = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number" ? String(node)
  : Array.isArray(node) ? node.map(textOf).join("")
  : isValidElement<{ children?: ReactNode }>(node) ? textOf(node.props.children) : "";

// An item with no words of its own is named by its kind, never by its id:
// the id is a wording key the Admin doesn't read.
const UNNAMED_ITEM = "Button";
// A component whose only id is its copyId (a SearchInput's placeholder key)
// says what it is with a static `partName` ("Search box"); else "Text box".
const UNNAMED_FIELD = "Text Box";

// The id and name of a row's child, or null when it has none.
// `stop`: a child not searched (a card's parts row doesn't look inside a
// Section or row that keeps its own parts).
export function rowItemOf(node: ReactNode, depth = 0, stop?: (node: ReactNode) => boolean): Item | null {
  if (depth > 8 || !isValidElement(node)) {
    if (Array.isArray(node) && depth <= 8) for (const each of node) { const found = rowItemOf(each, depth + 1, stop); if (found) return found; }
    return null;
  }
  if (stop?.(node)) return null;
  const element = node as ReactElement<{ id?: unknown; name?: unknown; copyId?: unknown; children?: ReactNode }>;
  const { props } = element;
  if ((element.type === LayoutItem || (element.type as unknown) === FilterItem) && typeof props.id === "string")
    return { id: props.id, name: typeof props.name === "string" ? props.name : textOf(props.children) || UNNAMED_ITEM };
  if (element.type === T && typeof props.id === "string") return { id: props.id, name: textOf(props.children) || UNNAMED_ITEM };
  if (typeof props.copyId === "string") {
    const partName = typeof element.type === "function" ? (element.type as { partName?: unknown }).partName : undefined;
    return { id: props.copyId, name: typeof partName === "string" ? partName : UNNAMED_FIELD };
  }
  const children = Children.toArray(props.children);
  for (const child of children) {
    const found = rowItemOf(child, depth + 1, stop);
    if (found) return found;
  }
  // A label, placeholder, summary or title given as JSX (a FormField's label).
  for (const name of LABEL_PROPS) {
    const found = rowItemOf((props as Record<string, ReactNode>)[name], depth + 1, stop);
    if (found) return found;
  }
  return null;
}

// The ids in force: the saved order for ids still in the code, then the rest
// in code order.
export function arrangedRow(saved: string[] | undefined, ids: string[]): string[] {
  const kept = (saved ?? []).filter((id) => ids.includes(id));
  return [...kept, ...ids.filter((id) => !kept.includes(id))];
}

// A row's children, those of a fragment as children of their own.
export const flatten = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? flatten(child.props.children) : [child]);

const RowItemChrome = lazy(() => import("./element-chrome").then((module) => ({ default: module.RowItemChrome })));
const FilterBarChrome = lazy(() => import("./element-chrome").then((module) => ({ default: module.FilterBarChrome })));

// The items of a row, in code order (for a filter bar's inspector).
export const rowItemsOf = (children: ReactNode): Item[] =>
  flatten(children).flatMap((child) => {
    const item = rowItemOf(child);
    return item ? [item] : [];
  });

// A filter bar of row items: in live edit it is selected as a
// whole and hidden, ordered and styled from its inspector; each
// filter in it is selected on its own as a row item.
export function FilterRow({ rowKey, children }: { rowKey: string; children: ReactNode }) {
  const layout = usePageLayoutContext();
  if (!layout) return <div className="filter-bar">{children}</div>;
  const row = layout.doc?.rows?.[rowKey];
  if (row?.hidden) return null;
  const look = row?.style;
  const className = `filter-bar ${styleClass(look)}`;
  const body = <LayoutRow rowKey={rowKey}>{children}</LayoutRow>;
  if (!layout.editing) return <div className={className} style={styleVars(look)}>{body}</div>;
  const key = `filters:${layout.pageKey}:${rowKey}`;
  return (
    <Selectable as="div" kind="filters" selectionKey={key} label={elementName("filters")} press="background" className={className} style={styleVars(look)}
      chrome={<FilterBarChrome layout={layout} rowKey={rowKey} items={rowItemsOf(children)} selectionKey={key} />}>
      {body}
    </Selectable>
  );
}

// ---- A built-in card's parts -------------------------------
// What a built-in card does stays in code; each part of it (its hint, a
// button row, a list, a table, a field row) is a row item of the card's parts
// row, `<card heading key>.parts`, moved up or down within the card.
// A Section in a block listed in partBlocks wraps its body in CardParts, and
// so does the block itself for what the page puts straight in it (page-grid);
// a card whose parts sit inside a component of its own wraps them itself. A lone wrapper (the card's <form>) is looked through, so its
// children are the parts. Rows of their own (a LayoutRow or FilterRow inside)
// keep their items and stay where the code puts them.

const PART_NAME_LENGTH = 40;
// A part's name is its words, cut at a word when they run long.
const partName = (name: string) => {
  if (name.length <= PART_NAME_LENGTH) return name;
  const cut = name.slice(0, PART_NAME_LENGTH - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 10 ? cut.slice(0, space) : cut).replace(/[\s,.;:—-]+$/, "")}…`;
};
// A child that keeps parts of its own: a row (LayoutRow, FilterRow), a card
// (a Section, marked ownsParts) or a nested page grid (its pageKey).
const ownRow = (node: ReactNode): boolean => {
  if (!isValidElement<{ pageKey?: unknown }>(node)) return false;
  const { type, props } = node;
  return type === LayoutRow || type === FilterRow || type === CardParts || typeof props.pageKey === "string" ||
    (typeof type === "function" && Boolean((type as { ownsParts?: boolean }).ownsParts));
};

// Whether a part does something when pressed (a button, a link or a submit),
// so deleting it warns that its function goes too.
export function actsOnPress(node: ReactNode, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(node)) return node.some((each) => actsOnPress(each, depth + 1));
  if (!isValidElement<{ onClick?: unknown; type?: unknown; to?: unknown; href?: unknown; children?: ReactNode }>(node)) return false;
  const { props, type } = node;
  if (type === "button" || type === "a" || props.type === "submit" || typeof props.onClick === "function" || props.to !== undefined || props.href !== undefined) return true;
  return Children.toArray(props.children).some((child) => actsOnPress(child, depth + 1));
}

// A lone host wrapper (<form>, <div>) with several children is looked through.
function throughWrapper(children: ReactNode, wrap: (inner: ReactNode) => ReactNode): ReactNode {
  const all = flatten(children).filter((child) => child !== null && child !== undefined && child !== false);
  if (all.length !== 1) return wrap(children);
  const only = all[0];
  if (!isValidElement<{ children?: ReactNode }>(only) || typeof only.type !== "string" || flatten(only.props.children).length < 2) return wrap(children);
  return cloneElement(only, undefined, throughWrapper(only.props.children, wrap));
}

// Whether the surrounding block is a built-in card of parts.
export function useInPartsCard(): boolean {
  const layout = usePageLayoutContext();
  const blockId = useLayoutBlockId();
  return Boolean(layout && blockId && blockPartKind(layout.pageKey, blockId));
}

// The parts row of a built-in card listed in partBlocks; elsewhere its
// children as they are. `lead`: heading buttons moved into the card (inCard),
// its first parts until the Admin moves them.
export function CardParts({ rowKey, lead, children }: { rowKey: string; lead?: ReactNode; children: ReactNode }) {
  const inParts = useInPartsCard();
  if (!inParts) return <>{children}</>;
  if (lead) return <LayoutRow rowKey={rowKey} part>{lead}{children}</LayoutRow>;
  return <>{throughWrapper(children, (inner) => <LayoutRow rowKey={rowKey} part>{inner}</LayoutRow>)}</>;
}

// A card heading's buttons split into the ones that stay in the heading and
// the ones the Admin moved into the card, by the heading row's
// saved items. Outside a card of parts every button stays.
export function splitHeadingActions(action: ReactNode, items: SavedRow["items"] | undefined, inParts: boolean): [ReactNode, ReactNode] {
  if (!inParts || !action || !items || !Object.values(items).some((item) => item.inCard)) return [action, null];
  const heading: ReactNode[] = [];
  const card: ReactNode[] = [];
  for (const child of flatten(action)) {
    const id = rowItemOf(child)?.id;
    (id && items[id]?.inCard ? card : heading).push(child);
  }
  return [heading.length ? heading : null, card.length ? card : null];
}

// Gone from the row: deleted, removed, or hidden (Hidden items brings it back).
export const rowItemOut = (state: RowItemState | undefined) => Boolean(state && (layoutItemGone(state) || state.hidden));

// A row's children with the item each one is, in the row's saved order.
function placedItems(children: ReactNode, row: SavedRow | undefined, part: boolean) {
  // A fragment's children are items of their own (a heading's two buttons).
  const all = flatten(children);
  const seen = new Set<string>();
  const entries = all.map((child) => {
    const found = rowItemOf(child, 0, part ? ownRow : undefined);
    const item = found && part ? { ...found, name: partName(found.name) } : found;
    // A repeated id is left where it is.
    if (!item || seen.has(item.id) || !/^[a-z0-9]+(?:[-_.][a-z0-9]+)*$/.test(item.id)) return { child, item: null };
    seen.add(item.id);
    return { child, item };
  });
  const byId = new Map(entries.flatMap((entry) => (entry.item ? [[entry.item.id, entry] as const] : [])));
  const order = arrangedRow(row?.order, [...byId.keys()]);
  let next = 0;
  const placed = entries.map((entry) => (entry.item ? byId.get(order[next++])! : entry));
  return { placed, order };
}
// What a row shows this person outside live edit, and each item's own look: for
// a filter bar drawn another way (a phone's Filters sheet).
export const shownRowItems = (children: ReactNode, row: SavedRow | undefined, role: string | undefined) =>
  placedItems(children, row, false).placed.flatMap(({ child, item }) => {
    const state = item ? row?.items?.[item.id] : undefined;
    return rowItemOut(state) || !shownTo(state?.visibleTo, role) ? [] : [{ child, look: state?.style }];
  });

// `layout`: the page's, when the row sits outside its PageGrid (a PageHeader);
// else the surrounding grid's. In live edit each item is selected like a
// block: its mini toolbar moves it left or right, hides or deletes
// it, and the inspector sets its words, colors and who sees it.
// `part`: a built-in card's parts row (CardParts): items are blocks, moved up
// or down, with short names, and deleting one that acts warns.
export function LayoutRow({ rowKey, layout: given, part = false, children }: { rowKey: string; layout?: PageLayout | null; part?: boolean; children: ReactNode }): ReactElement | null {
  const context = usePageLayoutContext();
  const layout = given === undefined ? context : given;
  const role = useViewerRole();
  if (!layout) return <>{children}</>;
  const row: SavedRow | undefined = layout.doc?.rows?.[rowKey];
  if (!row && !layout.editing) return <>{children}</>;
  const { placed, order } = placedItems(children, row, part);
  const live = order.filter((id) => !rowItemOut(row?.items?.[id]));
  return (
    <>
      {placed.map(({ child, item }, index) => {
        if (!item) return <Fragment key={`code-${index}`}>{child}</Fragment>;
        const state = row?.items?.[item.id];
        if (rowItemOut(state)) return null;
        const look = state?.style;
        const partClass = part ? " layout-part" : "";
        if (layout.editing) {
          const key = `item:${layout.pageKey}:${rowKey}:${item.id}`;
          return (
            <Selectable
              key={item.id}
              kind="button"
              as={part ? "div" : "span"}
              selectionKey={key}
              label={item.name}
              press="select-first"
              className={`layout-row-item${partClass} is-editing ${styleClass(look, "label")}${state?.visibleTo ? " is-hidden-from" : ""}`}
              style={styleVars(look, "label")}
              data={{ "data-row-item": item.id }}
              chrome={<RowItemChrome layout={layout} rowKey={rowKey} item={item} order={order} live={live} selectionKey={key} part={part ? { acts: actsOnPress(child) } : undefined} />}
            >
              {child}
            </Selectable>
          );
        }
        if (!shownTo(state?.visibleTo, role)) return null;
        if (!look) return <Fragment key={item.id}>{child}</Fragment>;
        const Wrapper = part ? "div" : "span";
        return (
          <Wrapper key={item.id} className={`layout-row-item${partClass} ${styleClass(look, "label")}`} style={styleVars(look, "label")} data-row-item={item.id}>
            {child}
          </Wrapper>
        );
      })}
    </>
  );
}
