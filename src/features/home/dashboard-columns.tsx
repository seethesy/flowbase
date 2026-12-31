import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragMoveEvent,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { ArrowDown, ArrowUp, Eye, EyeOff, GripVertical, Plus } from "lucide-react";
import { SegmentedControl, type SegmentedOption } from "../../components/ui/segmented-control";
import {
  dashboardColumnCounts,
  hideCard,
  isLibraryCard,
  moveCard,
  moveNear,
  placeOf,
  showCard,
  stepCard,
  stepInOrder,
  withColumnCount,
  type DashboardLayout,
  type Step,
} from "../../../shared/dashboard-layout";
import type { DashboardCard } from "../../../shared/dashboard-cards";
import { setHeight } from "../../../shared/page-grid";
import type { LayoutBlock } from "../../../shared/layout";
import { T } from "../../app/copy";
import { usePageDefaults } from "../../app/live-edit/app-defaults";
import { blockOrganizerKind } from "../../app/live-edit/element-kinds";
import { styleVars } from "../../app/live-edit/layout-style-view";
import { PageCards } from "../../app/live-edit/carousel/page-cards";
import {
  blockClass,
  BlockContent,
  blockLook,
  blockName,
  blockTextKind,
  GridNesting,
  PageDefaultsStyle,
  pageGap,
  useBlockFolds,
  type GridParts,
} from "../../app/live-edit/page-grid";
import { BlockFoldConfigContext, BlockFoldContext, HostPageFoldsContext } from "../../components/shared/card-fold";
import { Button, ErrorText } from "../../components/shared";
import { AddCardsDialog } from "./add-cards-dialog";
import { LibraryCard, UnknownLibraryCard } from "./library-card";

// A person's own Dashboard: their columns of cards, and Customize, where
// they choose 1 to 3 columns, drag cards within and between columns (or move
// them with the keyboard), and hide or show cards. Only cards their role sees
// are drawn or offered (`layout` holds only those). A card added from another
// page (Add cards) is drawn by its own page (library-card.tsx).

type ColumnChoice = "1" | "2" | "3";
const COLUMN_OPTIONS: readonly SegmentedOption<ColumnChoice>[] = dashboardColumnCounts.map((count) => ({ value: String(count) as ColumnChoice, label: String(count) }));

const columnId = (index: number) => `column:${index}`;
const isColumn = (id: UniqueIdentifier) => String(id).startsWith("column:");

type CardsProps = {
  pageKey: string;
  parts: GridParts;
  layout: DashboardLayout;
  library: Library;
};
// The cards this person can add (null while they load), and what went wrong.
export type Library = { cards: readonly DashboardCard[] | null; error: string | null };
const libraryCard = (library: Library, id: string) => library.cards?.find((card) => card.id === id);

// The Dashboard as the person arranged it: their columns, and on a phone one
// carousel of all the cards, column after column.
export function DashboardColumns({ pageKey, parts, layout, library }: CardsProps) {
  const defaults = usePageDefaults(parts.doc.defaults);
  const folds = useBlockFolds();
  const drawn = (id: string) => {
    if (isLibraryCard(id))
      return (
        <div key={id} className="page-grid-block" data-block-id={id} data-folded={folds.folded.has(id) ? "true" : undefined}>
          <OtherPageCard id={id} library={library} reporter={folds.reporter(id)} />
        </div>
      );
    const block = parts.doc.blocks.find((each) => each.id === id);
    if (!block) return null;
    const height = parts.saved && !folds.folded.has(id) ? setHeight(parts.doc.grid, block) : undefined;
    return (
      <div key={id} className={`page-grid-block ${blockClass(block, blockOrganizerKind(pageKey, block), defaults)}`} data-block-id={id}
        data-folded={folds.folded.has(id) ? "true" : undefined}
        style={{ minHeight: height, ...styleVars(blockLook(block, defaults), blockTextKind(block)) }}>
        <CardBody pageKey={pageKey} parts={parts} block={block} reporter={folds.reporter(id)} />
      </div>
    );
  };
  if (parts.swiped) {
    const cards = layout.columns.flat().flatMap((id) => {
      const node = drawn(id);
      const block = parts.doc.blocks.find((each) => each.id === id);
      return node ? [{ id, name: block ? blockName(block, parts.builtins) : libraryCard(library, id)?.title ?? id, node }] : [];
    });
    return (
      <>
        <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
        <PageCards pageKey={pageKey} gap={pageGap(defaults)} cards={cards} groups={[{ kind: "cards", ids: cards.map((card) => card.id) }]} />
      </>
    );
  }
  return (
    <>
      <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
      <div className="page-grid dashboard-columns" data-page-layout={pageKey} data-page-defaults={pageKey} data-columns={layout.columns.length}
        style={{ ["--dashboard-columns" as string]: layout.columns.length }}>
        {layout.columns.map((ids, index) => (
          <div key={index} className="dashboard-column" data-column={index + 1}>
            {ids.map(drawn)}
          </div>
        ))}
      </div>
    </>
  );
}

type FoldReporter = ((id: string, folded: boolean | null) => void) | null;
function OtherPageCard({ id, library, reporter }: { id: string; library: Library; reporter: FoldReporter }) {
  const card = libraryCard(library, id);
  return (
    <BlockFoldContext.Provider value={reporter}>
      <HostPageFoldsContext.Provider value={true}>
        {card ? <LibraryCard card={card} /> : <UnknownLibraryCard error={library.error} gone={library.cards !== null} />}
      </HostPageFoldsContext.Provider>
    </BlockFoldContext.Provider>
  );
}

function CardBody({ pageKey, parts, block, reporter }: { pageKey: string; parts: GridParts; block: LayoutBlock; reporter: FoldReporter }) {
  return (
    <GridNesting.Provider value={true}>
      <BlockFoldContext.Provider value={reporter}>
        <BlockFoldConfigContext.Provider value={block.fold ?? null}>
          <BlockContent pageKey={pageKey} block={block} content={parts.content} record={parts.record} builtinName={blockName(block, parts.builtins)} />
        </BlockFoldConfigContext.Provider>
      </BlockFoldContext.Provider>
    </GridNesting.Provider>
  );
}

type CustomizeProps = Omit<CardsProps, "layout"> & {
  // Where Customize starts: the person's layout, or the Admin's as columns.
  start: DashboardLayout;
  // Whether the person can use a card of the Dashboard now.
  offered: (id: string) => boolean;
  onDone: (layout: DashboardLayout) => void;
  onCancel: () => void;
  onReset: () => void;
  saving: boolean;
  error: string;
};

// Customize mode.
export function DashboardCustomize({ pageKey, parts, start, library, offered, onDone, onCancel, onReset, saving, error }: CustomizeProps) {
  const defaults = usePageDefaults(parts.doc.defaults);
  const [layout, setLayout] = useState(start);
  const [adding, setAdding] = useState(false);
  const name = (id: string) => {
    if (isLibraryCard(id)) return libraryCard(library, id)?.title ?? id;
    const block = parts.doc.blocks.find((each) => each.id === id);
    return block ? blockName(block, parts.builtins) : id;
  };
  const where = (next: DashboardLayout, id: string) => {
    const place = placeOf(next, id);
    return place ? `${name(id)}, column ${place.column + 1}, position ${place.index + 1} of ${place.count}` : name(id);
  };
  const [announcement, setAnnouncement] = useState("");
  // A card picked up with the keyboard, and the layout to put back on Escape.
  const [lifted, setLifted] = useState<{ id: string; before: DashboardLayout } | null>(null);
  // A card being dragged with the pointer.
  const [dragging, setDragging] = useState<{ id: string; before: DashboardLayout } | null>(null);
  const latest = useRef(layout);
  latest.current = layout;
  const change = (next: DashboardLayout) => {
    if (JSON.stringify(next) !== JSON.stringify(latest.current)) {
      latest.current = next;
      setLayout(next);
    }
  };

  // Escape (or Cancel) leaves without saving, unless it puts back a
  // picked-up card or a dialog has it.
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    const leave = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("[role='dialog'], [role='alertdialog']")) return;
      cancelRef.current();
    };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, []);

  // A card moved with the keyboard keeps focus on its handle.
  useLayoutEffect(() => {
    if (lifted) document.querySelector<HTMLElement>(`[data-drag-handle="${CSS.escape(lifted.id)}"]`)?.focus();
  }, [layout, lifted]);

  const keyboard = (id: string) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const steps: Record<string, Step> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (lifted?.id === id) {
        setLifted(null);
        setAnnouncement(`Dropped ${where(layout, id)}.`);
      } else {
        setLifted({ id, before: layout });
        setAnnouncement(`Picked up ${where(layout, id)}. Use the arrow keys to move it, Space or Enter to drop it, Escape to put it back.`);
      }
    } else if (lifted?.id === id && steps[event.key]) {
      event.preventDefault();
      const next = stepCard(layout, id, steps[event.key]);
      change(next);
      setAnnouncement(where(next, id));
    } else if (lifted?.id === id && event.key === "Escape") {
      event.preventDefault();
      change(lifted.before);
      setLifted(null);
      setAnnouncement(`Put back ${where(lifted.before, id)}.`);
    }
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  // Over a card, that card; in a column's space between or below its
  // cards, the nearest card in it; in an empty column, the column.
  const collide: CollisionDetection = (args) => {
    const hits = pointerWithin(args);
    const card = hits.find((hit) => !isColumn(hit.id));
    if (card) return [card];
    const column = hits.find((hit) => isColumn(hit.id));
    if (!column || !args.pointerCoordinates) return hits.length ? hits : closestCenter(args);
    const index = Number(String(column.id).slice("column:".length));
    const y = args.pointerCoordinates.y;
    let nearest: { id: UniqueIdentifier; distance: number } | null = null;
    for (const container of args.droppableContainers) {
      if (isColumn(container.id) || (container.data.current as { column?: number } | undefined)?.column !== index) continue;
      const rect = args.droppableRects.get(container.id);
      if (!rect) continue;
      const distance = Math.abs(rect.top + rect.height / 2 - y);
      if (!nearest || distance < nearest.distance) nearest = { id: container.id, distance };
    }
    return [nearest ? { id: nearest.id, data: { value: nearest.distance } } : column];
  };
  const move = (event: DragMoveEvent) => {
    const { active, over } = event;
    if (!over || over.id === active.id) return;
    const id = String(active.id);
    if (isColumn(over.id)) {
      const column = Number(String(over.id).slice("column:".length));
      change(moveCard(layout, id, { column, index: layout.columns[column]?.length ?? 0 }));
      return;
    }
    const pointer = event.activatorEvent as PointerEvent;
    const y = pointer.clientY + event.delta.y;
    change(moveNear(layout, id, String(over.id), y > over.rect.top + over.rect.height / 2));
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${where(layout, String(active.id))}.`,
    onDragOver: () => undefined,
    onDragEnd: ({ active }) => `Dropped ${where(latest.current, String(active.id))}.`,
    onDragCancel: ({ active }) => `Put back ${name(String(active.id))}.`,
  };

  const hidden = layout.hidden;
  return (
    <div className="dashboard-customize">
      <div className="dashboard-customize-bar" role="toolbar" aria-label="Customize Dashboard">
        <span className="dashboard-column-count">
          <span aria-hidden="true" className="dashboard-column-count__label"><T id="dashboard.home.customize.columns">Columns</T></span>
          <SegmentedControl label="Columns" value={String(layout.columns.length) as ColumnChoice} options={COLUMN_OPTIONS}
            onChange={(next) => change(withColumnCount(layout, Number(next)))} />
        </span>
        <span className="dashboard-customize-actions">
          <Button variant="outline" onClick={() => setAdding(true)} disabled={saving}><Plus size={16} aria-hidden="true" /><T id="dashboard.home.customize.add-cards">Add Cards</T></Button>
          <Button variant="outline" onClick={onReset} disabled={saving}><T id="dashboard.home.customize.reset">Reset to Default</T></Button>
          <Button variant="outline" onClick={onCancel} disabled={saving}><T id="dashboard.home.customize.cancel">Cancel</T></Button>
          <Button onClick={() => onDone(layout)} disabled={saving}><T id="dashboard.home.customize.done">Done</T></Button>
        </span>
      </div>
      <ErrorText message={error} />
      {adding && <AddCardsDialog cards={library.cards?.filter((card) => isLibraryCard(card.id) || offered(card.id)) ?? null} error={library.error}
        layout={layout} onChange={change} onClose={() => setAdding(false)} />}
      <p className="sr-only" role="status" aria-live="assertive" data-testid="dashboard-move-announcement">{announcement}</p>
      <DndContext sensors={sensors} collisionDetection={collide}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: "Press Space or Enter to pick up the card. Use the arrow keys to move it, Space or Enter to drop it, and Escape to put it back." },
        }}
        onDragStart={({ active }) => setDragging({ id: String(active.id), before: layout })}
        onDragMove={move}
        onDragEnd={({ active }) => { setDragging(null); setAnnouncement(`Dropped ${where(latest.current, String(active.id))}.`); }}
        onDragCancel={() => { if (dragging) change(dragging.before); setDragging(null); }}>
        <PageDefaultsStyle pageKey={pageKey} defaults={defaults} />
        <div className="page-grid dashboard-columns is-customizing" data-page-layout={pageKey} data-page-defaults={pageKey} data-columns={layout.columns.length}
          style={{ ["--dashboard-columns" as string]: layout.columns.length }}>
          {layout.columns.map((ids, index) => (
            <CustomizeColumn key={index} index={index} empty={!ids.length}>
              {ids.map((id) => {
                const block = isLibraryCard(id) ? null : parts.doc.blocks.find((each) => each.id === id);
                if (block === undefined) return null;
                return (
                  <CustomizeCard key={id} id={id} column={index} name={name(id)} lifted={lifted?.id === id} placeholder={dragging?.id === id}
                    className={block ? blockClass(block, blockOrganizerKind(pageKey, block), defaults) : ""}
                    style={block ? styleVars(blockLook(block, defaults), blockTextKind(block)) : undefined}
                    onKeyDown={keyboard(id)}
                    onHide={() => { change(hideCard(layout, id)); setAnnouncement(`${name(id)} hidden.`); }}
                    onStep={(step) => { const next = stepInOrder(layout, id, step); change(next); setAnnouncement(where(next, id)); }}>
                    {block ? <CardBody pageKey={pageKey} parts={parts} block={block} reporter={null} /> : <OtherPageCard id={id} library={library} reporter={null} />}
                  </CustomizeCard>
                );
              })}
            </CustomizeColumn>
          ))}
        </div>
        <DragOverlay>{dragging ? <div className="dashboard-drag-ghost"><GripVertical size={16} aria-hidden="true" />{name(dragging.id)}</div> : null}</DragOverlay>
      </DndContext>
      <section className="dashboard-hidden-cards panel" aria-labelledby="dashboard-hidden-cards-title">
        <h2 id="dashboard-hidden-cards-title"><T id="dashboard.home.customize.hidden-cards">Hidden Cards</T></h2>
        {hidden.length ? (
          <ul>
            {hidden.map((id) => (
              <li key={id}>
                <span>{name(id)}</span>
                <Button variant="outline" aria-label={`Show ${name(id)}`} onClick={() => { const next = showCard(layout, id); change(next); setAnnouncement(`${name(id)} shown, ${where(next, id)}.`); }}>
                  <Eye size={16} aria-hidden="true" /><T id="dashboard.home.customize.show">Show</T>
                </Button>
              </li>
            ))}
          </ul>
        ) : <p className="muted"><T id="dashboard.home.customize.no-hidden-cards">No hidden cards.</T></p>}
      </section>
    </div>
  );
}

function CustomizeColumn({ index, empty, children }: { index: number; empty: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: columnId(index) });
  return (
    <div ref={setNodeRef} className={`dashboard-column${isOver ? " is-over" : ""}`} data-column={index + 1} role="group" aria-label={`Column ${index + 1}`}>
      {children}
      {empty && <p className="dashboard-column-empty"><T id="dashboard.home.customize.empty-column">Drag a card here.</T></p>}
    </div>
  );
}

function CustomizeCard({ id, column, name, lifted, placeholder, className, style, onKeyDown, onHide, onStep, children }: {
  id: string;
  column: number;
  name: string;
  lifted: boolean;
  placeholder: boolean;
  className: string;
  style: CSSProperties | undefined;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onHide: () => void;
  onStep: (step: "up" | "down") => void;
  children: ReactNode;
}) {
  const drag = useDraggable({ id });
  const drop = useDroppable({ id, data: { column } });
  const ref = (element: HTMLDivElement | null) => {
    drag.setNodeRef(element);
    drop.setNodeRef(element);
  };
  return (
    <div ref={ref} className={`page-grid-block dashboard-customize-card ${className}${lifted ? " is-lifted" : ""}${placeholder ? " is-placeholder" : ""}`}
      data-block-id={id} style={style} role="group" aria-label={name}>
      <div className="dashboard-card-tools">
        <button type="button" className="dashboard-drag-handle tap-target" data-drag-handle={id} {...drag.attributes} {...drag.listeners}
          ref={drag.setActivatorNodeRef} aria-label={`Move ${name}`} aria-pressed={lifted} onKeyDown={onKeyDown}>
          <GripVertical size={16} aria-hidden="true" />
        </button>
        <span className="dashboard-card-tools__name">{name}</span>
        <span className="dashboard-card-tools__phone">
          <Button variant="ghost" size="icon" aria-label={`Move ${name} Up`} onClick={() => onStep("up")}><ArrowUp size={16} aria-hidden="true" /></Button>
          <Button variant="ghost" size="icon" aria-label={`Move ${name} Down`} onClick={() => onStep("down")}><ArrowDown size={16} aria-hidden="true" /></Button>
        </span>
        <Button variant="outline" aria-label={`Hide ${name}`} onClick={onHide}><EyeOff size={16} aria-hidden="true" /><T id="dashboard.home.customize.hide">Hide</T></Button>
      </div>
      <div className="dashboard-customize-card__content" inert>{children}</div>
    </div>
  );
}
