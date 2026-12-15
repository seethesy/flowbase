import { elementName } from "./element-kinds";
import { Suspense, useId, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { EditorOwner, useEditor, useEditorOwner, type Selection, type SelectionKind } from "./editor-context";
import { notePress, pressTarget } from "./selection-step";

// An element inside a page block that live edit can select: a
// heading or static text, a button (a row item), a filter bar or a
// layout-aware table. A press selects it as a block is selected:
// an indigo outline, the breadcrumb under its block ("… › Proposals ›
// Proposals title"), Esc selects the block, and `chrome` (its mini toolbar
// and inspector tabs, loaded only then) shows while it is selected. Tab
// reaches it; Enter selects it.
//
// Nothing inside acts while editing (src/app/live-edit/edit-guard.ts
// intercepts the page's controls once, for the whole page), and a double click
// on its words opens the wording editor. A press selects from the
// outside in (selection-step.ts): inside an organizer that isn't selected the
// organizer takes the press; once it is, the press selects the innermost
// element under the pointer. `press` is kept for callers; every kind selects
// the same way.
// Small and always loaded: the chrome comes from the caller's lazy module.

export type SelectableProps = {
  selectionKey: string;
  kind: Exclude<SelectionKind, "block" | "box" | "row" | "cell">;
  // Its name in the breadcrumb and the inspector ("Proposals title").
  label: string;
  as?: "span" | "div";
  className?: string;
  style?: CSSProperties;
  press?: "pass" | "select-first" | "background";
  // The mini toolbar and inspector, while selected.
  chrome?: ReactNode;
  data?: Record<`data-${string}`, string | undefined>;
  // The elements inside it are its own (a table's columns): their
  // breadcrumb runs through it and Esc steps back to it.
  owns?: boolean;
  children: ReactNode;
};

// The selection of an element inside the block that owns it.
export function useSelectionOf(selectionKey: string, kind: SelectableProps["kind"], label: string) {
  const editor = useEditor();
  const owner = useEditorOwner();
  const instance = useId();
  const name = elementName(kind, label);
  const selection: Selection = { key: selectionKey, kind, label: name, crumbs: [...owner.crumbs, name], parent: owner.selection, instance };
  const current = editor?.selection;
  return { editor, selection, selected: current?.key === selectionKey && (!current.instance || current.instance === instance) };
}

export function Selectable({ selectionKey, kind, label, as = "span", className, style, chrome, data, owns = false, children }: SelectableProps) {
  const { editor, selection, selected } = useSelectionOf(selectionKey, kind, label);
  const inner = owns && editor ? <EditorOwner.Provider value={{ crumbs: selection.crumbs, selection }}>{children}</EditorOwner.Provider> : children;
  const Element = as;
  if (!editor) return <Element className={className} style={style} {...data}>{children}</Element>;
  const mine = (target: EventTarget) => (target as HTMLElement).closest?.("[data-selectable]");
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    // The innermost element decides; the mini toolbar stops its own presses.
    if (mine(event.target) !== event.currentTarget) return;
    notePress();
    // An organizer around it that isn't selected yet takes the press.
    if (pressTarget(event.target as Element) !== event.currentTarget) return;
    if (!selected) editor.select(selection);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    editor.select(selection);
  };
  return (
    <Element
      className={className}
      style={style}
      {...data}
      data-selectable={selectionKey}
      data-selectable-kind={kind}
      data-selected={selected ? "true" : undefined}
      tabIndex={0}
      role="group"
      aria-label={selection.label}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    >
      {inner}
      {selected && chrome && <Suspense fallback={null}>{chrome}</Suspense>}
    </Element>
  );
}
