import { gridActions, editWordsAction } from "./grid-actions";
import { boxElementKind, elementName } from "./element-kinds";
import { useState, type DragEvent, type ReactNode } from "react";
import { useLiveEdit } from "../copy";
import { fieldDef, type SourceKey } from "../../../shared/fields";
import { boxGapOf, contentBoxKinds, layoutItemGone, recordPages, type BoxGrid, type LayoutBox } from "../../../shared/layout";
import { CanvasTextInput, ContentSettings } from "./content-settings";
import { textSizeActions } from "./inspector-controls";
import { contentTextKind } from "../../components/content-view";
import {
  slotKey,
  slotOf,
  type GridResult,
  type Slot,
  type Target,
} from "../../../shared/page-grid";
import {
  allSlots,
  boxGridDoc,
  type BoxGridDoc,
  emptySlots,
  fromBoxGridDoc,
} from "../../../shared/page-grid-edit";
import { Button } from "../../components/ui/button";
import { BoxContent } from "../../components/layout-boxes";
import { AddFieldMenu, AddTextMenu, addContentBlock, contentPlaceholder, fieldBox, textBox, variantNames } from "./box-editor";
import { DeleteLayoutButton, useDeletion } from "./layout-deletion";
import { styleClass, styleVars } from "./layout-style-view";
import { StylePanel } from "./layout-style";
import { boxSpacing } from "./inspector-controls";
import { usePageLayoutContext } from "./layout-context";
import { GridCanvas, MiniToolbar, type ItemFrame } from "./grid-canvas";
import { ADD_MIME, useEditor, useEditorOwner, type AddWhat, type MiniAction, type OrganizerTools, type Selection } from "./editor-context";
import { InspectorCheck, InspectorPortal, VisibilityPanel } from "./inspector-tabs";
import { LayoutPanel } from "./layout-panel";
import { ConditionalTag, ShowWhenEditor } from "./show-when-editor";

// A card's grid editor (version 5): the page grid's
// editing for the boxes inside a card. Each card row has its own columns and
// height, sized by its guides (drag, arrow keys or an exact percentage); a
// cell can be split into a stack from the Grid panel, which edits this card's
// grid while one of its boxes is selected. Each box sits in one cell, merged
// area or stack row and fills it. Add field and Add text ask for an
// empty cell or "New row at bottom"; "+" in an empty cell adds there. Every
// edit applies at once; Undo takes it back. A selected box's
// inspector: Content (its label, or its words and a Note's doc
// settings), Layout, Style and Visibility. Edit chrome wording isn't wrapped
// in <T>.

type Placing = { kind: "field"; field: string } | { kind: "text"; variant: (typeof contentBoxKinds)[number] };
type Doc = BoxGridDoc;

export default function CardGridEditor({
  label,
  source,
  container,
  onChange,
  row = null,
  addFields = true,
  actions,
  renderField,
  allowedFields,
  adds = true,
  title,
  note,
  directSelect = false,
}: {
  // A line under the title ("Showing while you edit: …").
  note?: ReactNode;
  // A record page's field card: one press on a box selects that
  // box, not the card first (selection-step.ts, DIRECT).
  directSelect?: boolean;
  // False on an organizer drawn on the page canvas, whose Content
  // tab has the one "+ Add" (empty cells keep their own "+").
  adds?: boolean;
  // The organizer's heading above its grid on the canvas.
  title?: string;
  // The card's name for keyboard users ("Fields of Client facts").
  label: string;
  source: SourceKey;
  // Every box, deleted ones included, with the card's grid.
  container: BoxGrid;
  onChange: (next: BoxGrid) => void;
  // The record whose values the field boxes show, or null (a card builder).
  row?: Record<string, unknown> | null;
  // Add field in the toolbar (a card builder picks fields in its Fields list).
  addFields?: boolean;
  // More toolbar buttons (Reset fields).
  actions?: ReactNode;
  renderField?: (field: string) => ReactNode;
  allowedFields?: readonly string[];
}) {
  const doc: Doc = boxGridDoc(container);
  // The organizer's gap (Compact / Fit / Spacious).
  const gap = boxGapOf(container.gap);
  const deletion = useDeletion();
  const editor = useEditor();
  const owner = useEditorOwner();
  const pageKey = usePageLayoutContext()?.pageKey ?? "builder";
  // A box's conditions read the record of a record page.
  const conditionSource = recordPages[pageKey]?.source ?? null;
  const gridKey = `card:${pageKey}:${label}`;
  const [placing, setPlacing] = useState<Placing | null>(null);
  const [message, setMessage] = useState({ text: "", refused: false });

  const name = (id: string) => {
    const box = doc.blocks.find((b) => b.id === id);
    if (!box) return id;
    return box.kind === "field" ? (fieldDef(source, box.field!)?.label ?? box.field!) : variantNames[box.kind];
  };
  const say = (text: string, refused = false) => {
    setMessage({ text, refused });
    editor?.announce(text, refused);
  };
  const commit = (next: Doc) => onChange(fromBoxGridDoc(next));
  const patch = (id: string, values: Partial<LayoutBox>) =>
    commit({ ...doc, blocks: doc.blocks.map((box) => (box.id === id ? { ...box, ...values } : box)) });
  const { asStep } = useLiveEdit();
  const run = (result: GridResult<Doc>) => {
    if (!result.ok) {
      say(result.reason, true);
      return;
    }
    asStep(() => commit(result.doc));
    say(result.outcome.message);
  };

  // ---- Add field and Add text: into an empty cell or a new row at the bottom ----
  const place = (what: Placing, target: Target) => {
    setPlacing(null);
    const box = what.kind === "field" ? fieldBox(doc.blocks, what.field) : textBox(doc.blocks, what.variant);
    const added = what.kind === "field" ? (fieldDef(source, what.field)?.label ?? what.field) : variantNames[what.variant];
    run(addContentBlock(doc, box, target, (id) => (id === box.id ? added : name(id))));
  };
  const startPlacing = (next: Placing) => {
    if (!emptySlots(doc).length) {
      place(next, "bottom");
      return;
    }
    setPlacing(next);
    say("Pick an empty cell, or a new row at the bottom. Esc cancels.");
  };

  const selectionFor = (box: LayoutBox, slot: Slot, crumbs: string[]): Selection => ({
    key: `box:${gridKey}:${box.id}`,
    kind: "box",
    label: elementName(boxElementKind(box), name(box.id)),
    crumbs: [...crumbs, elementName(boxElementKind(box), name(box.id))],
    gridKey,
    slot,
    parent: owner.selection,
  });
  // A field box's Hide: its cell is left empty; Add field brings it back.
  const hide = (box: LayoutBox) => {
    commit({ ...doc, blocks: doc.blocks.filter((b) => b.id !== box.id) });
    editor?.select(owner.selection);
  };
  const remove = (box: LayoutBox) => patch(box.id, { deleted: deletion(name(box.id)) });
  const actionsFor = (box: LayoutBox, boxName: string, frame: ItemFrame): MiniAction[] => {
    const text = contentTextKind(box.kind);
    return [
      ...gridActions({
        name: boxName, frame, locked: Boolean(box.locked),
        edit: box.kind === "field" || box.kind === "divider" ? undefined : editWordsAction(boxName, () => document.querySelector<HTMLTextAreaElement>(`[data-grid-key="${CSS.escape(gridKey)}"] [data-box-id="${box.id}"] textarea`)?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))),
        hide: box.kind === "field" ? () => hide(box) : undefined,
        onLock: () => patch(box.id, { locked: box.locked ? undefined : true }),
      }),
      // S, M and L on a text's toolbar.
      ...(text ? textSizeActions(text, boxName, box.style, (style) => patch(box.id, { style })) : []),
    ];
  };
  const selected = editor?.selection?.gridKey === gridKey && editor.selection.kind === "box"
    ? doc.blocks.find((box) => editor.selection!.key === `box:${gridKey}:${box.id}`)
    : undefined;

  const inspectorFor = (box: LayoutBox) => {
    const boxName = name(box.id);
    const lockedReason = box.locked ? `${boxName} is locked. Unlock it first.` : undefined;
    return (
      <InspectorPortal kind={boxElementKind(box)} context="box"
        name={boxName}
        spacingIn="layout"
        removal={{ name: boxName, onDelete: () => remove(box), disabled: lockedReason }}
        tabs={{
          content:
            box.kind === "field" ? (
              <InspectorCheck
                label="Show the Field's Label"
                checked={!box.labelHidden}
                onChange={(shown) => patch(box.id, { labelHidden: shown ? undefined : true })}
              />
            ) : (
              // Words, a Button's link, a List's markers, the text's size.
              <ContentSettings name={boxName} values={{ ...box, text: box.text ?? "" }} onChange={(change) => patch(box.id, change)} />
            ),
          layout: (
            <LayoutPanel
              doc={doc}
              slot={slotOf(box)}
              run={run}
              fill={box.fill !== false}
              onFill={(fill) => patch(box.id, { fill: fill ? undefined : false })}
              locked={Boolean(box.locked)}
              onLock={(on) => patch(box.id, { locked: on ? true : undefined })}
              spacing={{
                style: box.style,
                onChange: (style) => patch(box.id, { style }),
                defaults: boxSpacing,
                target: () => document.querySelector<HTMLElement>(`[data-grid-key="${CSS.escape(gridKey)}"] [data-box-id="${CSS.escape(box.id)}"] .layout-box`),
              }}
            />
          ),
          style: <StylePanel kind={box.kind === "button" ? "button" : "box"} style={box.style} onChange={(style) => patch(box.id, { style })} spacing={false} />,
          visibility: (
            <VisibilityPanel
              name={boxName}
              note={`${boxName} shows to everyone who can see this card.`}
              onHide={box.kind === "field" ? () => hide(box) : undefined}
              hideDisabled={lockedReason}
              onDelete={() => remove(box)}
              deleteDisabled={lockedReason}
              extra={conditionSource && <ShowWhenEditor source={conditionSource} conditions={box.showWhen} onChange={(showWhen) => patch(box.id, { showWhen })} />}
            />
          ),
        }}
      />
    );
  };

  // ---- the Add panel's content goes into this organizer's grid --------
  const contentKind = (what: AddWhat) => (what.kind === "text" ? what.variant : null);
  const organizer: OrganizerTools | undefined = editor
    ? {
        label,
        ownerKey: owner.selection?.key,
        refusal: (what) => (contentKind(what) ? undefined : "An organizer can't go inside another organizer. Press Esc to add to the page."),
        // A clicked content tile goes at the end of the organizer:
        // its only empty cell when it holds nothing yet, else a new row at the bottom.
        startAdd: (what) => {
          const kind = contentKind(what);
          if (!kind) return;
          const empty = doc.blocks.some((box) => !layoutItemGone(box)) ? undefined : emptySlots(doc)[0];
          place({ kind: "text", variant: kind }, empty ?? "bottom");
        },
        add: (what, target) => {
          const kind = contentKind(what);
          if (kind) place({ kind: "text", variant: kind }, target);
        },
        placing: Boolean(placing),
      }
    : undefined;
  // A Content tile dropped on one of this grid's empty cells goes there;
  // anything else (an organizer tile, a drop beside the cells) is the page's.
  const dropAdd = (event: DragEvent<HTMLDivElement>, drop: boolean) => {
    if (!event.dataTransfer.types.includes(ADD_MIME)) return;
    const cell = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((element) => (element as HTMLElement).closest?.<HTMLElement>("[data-empty-cell]"))
      .find((element) => element?.dataset.gridKey === gridKey);
    const slot = cell ? allSlots(doc.grid).find((candidate) => slotKey(candidate) === cell.dataset.slotKey) : undefined;
    if (!slot) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    if (!drop) return;
    let what: AddWhat;
    try {
      what = JSON.parse(event.dataTransfer.getData(ADD_MIME)) as AddWhat;
    } catch {
      return;
    }
    const kind = contentKind(what);
    if (!kind) return say("An organizer can't go inside another organizer.", true);
    place({ kind: "text", variant: kind }, slot);
  };

  return (
    <div className="layout-card-grid" role="group" aria-label={label}>
      <div className="layout-card-grid-toolbar" role="toolbar" aria-label={`${label}: Layout`}>
        {title && <h2 className="layout-card-grid-title">{title}</h2>}
        {adds && addFields && <AddFieldMenu source={source} boxes={doc.blocks.filter((box) => !layoutItemGone(box))} allowedKeys={allowedFields} onAdd={(field) => startPlacing({ kind: "field", field })} />}
        {adds && <AddTextMenu onAdd={(variant) => startPlacing({ kind: "text", variant })} />}
        {actions}
        {placing && (
          <span className="layout-picker" role="group" aria-label="Where It Goes">
            <span>Pick an empty cell, or</span>
            <Button variant="outline" onClick={() => place(placing, "bottom")}>
              New Row At Bottom
            </Button>
            <Button variant="ghost" data-put-down="" onClick={() => setPlacing(null)}>
              Cancel
            </Button>
          </span>
        )}
        <p className={`layout-grid-message${message.refused ? " is-refused" : ""}`} role="status" aria-live="polite">
          {message.text}
        </p>
      </div>
      {note}
      <div className="layout-card-grid-area">
        <GridCanvas<LayoutBox>
          gridKey={gridKey}
          label={`${label}: Grid`}
          main={false}
          doc={doc}
          commit={commit}
          names={name}
          colGap={gap.col}
          rowGap={gap.row}
          className="layout-boxes layout-card-grid-frame"
          crumbs={owner.crumbs}
          parentSelection={owner.selection}
          placing={Boolean(placing)}
          onPick={(slot) => placing && place(placing, slot)}
          organizer={organizer}
          rootProps={{ onDragOver: (event) => dropAdd(event, false), onDrop: (event) => dropAdd(event, true) }}
          renderAdd={(slot, close) => (
            <>
              {contentBoxKinds.map((variant) => (
                <button key={variant} type="button" role="menuitem" onClick={() => { close(); place({ kind: "text", variant }, slot); }}>
                  {variantNames[variant]}
                </button>
              ))}
            </>
          )}
          selectionFor={selectionFor}
          onMessage={(text, refused) => setMessage({ text, refused })}
          renderItem={(box, item) => {
            const boxName = name(box.id);
            return (
              <div
                key={box.id}
                {...item.frameProps}
                className={`layout-card-box-frame${item.carried ? " is-carried" : ""}`}
                style={item.style}
                data-box-id={box.id}
                data-select-direct={directSelect ? "true" : undefined}
                data-locked={box.locked ? "true" : undefined}
                data-fill={box.fill === false ? "false" : undefined}
              >
                <ConditionalTag source={conditionSource} conditions={box.showWhen} />
                {item.selected && (
                  <MiniToolbar kind={boxElementKind(box)} context="box"
                    name={boxName}
                    actions={actionsFor(box, boxName, item)}
                    extra={
                      box.locked ? (
                        <button type="button" className="layout-delete" aria-label={`Delete ${boxName}`} title={`${boxName} is locked. Unlock it first.`} disabled>
                          Delete
                        </button>
                      ) : (
                        <DeleteLayoutButton name={boxName} onDelete={() => remove(box)} />
                      )
                    }
                  />
                )}
                <div className={`layout-box layout-box--${box.kind} ${styleClass(box.style, contentTextKind(box.kind))}`} style={styleVars(box.style, contentTextKind(box.kind))}>
                  {box.kind === "field" ? (
                    renderField ? renderField(box.field!) : <BoxContent box={box} source={source} row={row} />
                  ) : box.kind === "divider" ? (
                    <hr className="layout-text-divider" />
                  ) : (
                    // A click selects; a double click or typing edits the words.
                    <CanvasTextInput
                      className={`layout-text-input layout-text-input--${box.kind}`}
                      label={`${boxName} Text`}
                      value={box.text ?? ""}
                      placeholder={contentPlaceholder(box.kind)}
                      single={box.kind === "button"}
                      typeToEdit={box.kind !== "note"}
                      onChange={(text) => patch(box.id, { text })}
                    />
                  )}
                </div>
              </div>
            );
          }}
        />
      </div>
      {selected && inspectorFor(selected)}
    </div>
  );
}
