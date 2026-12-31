/* eslint complexity: ["error", 80] -- the editor's keyboard handler checks every shortcut in one list. */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { useInRouterContext } from "react-router-dom";
import { ChevronDown, Minus, PanelLeftClose, Plus, Redo2, Undo2 } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dropdown } from "../../components/ui/Dropdown";
import { confirmDialog } from "../../components/shared/dialog";
import { mayGiveRole, roles } from "../../../shared/access";
import { recordPages } from "../../../shared/layout";
import { useQueryClient } from "@tanstack/react-query";
import type { SavedLayout } from "../../../shared/layout";
import { formatBusinessDateTime } from "../../../shared/time";
import { roleLabel } from "../../services/users";
import { appendOnOpen, draftKey, EDIT_PAGE_SCOPE, layoutQueryKey, layoutStyleProblems, layoutTitleProblems, pendingCount, pendingProblems, useLiveEdit } from "../copy";
import { EDIT_CHROME } from "./edit-guard";
import { ELEMENT, ORGANIZER, organizerOf, selectByKeyboard, stepChildren } from "./selection-step";
import { usePermissions } from "../permissions";
import { useEditorSave } from "../shortcut-press";
import { useShortcutTitle } from "../shortcuts";
import { changesText, draftChanges, navBase, readDraft, writeDraft, type DraftBases, type LiveEditDraft } from "./edit-draft";
import {
  clampDock,
  clampZoom,
  DOCK_MAX,
  DOCK_MIN,
  inspectable,
  panelTabs,
  useEditor,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  type PanelName,
} from "./editor-context";
import { setPageZoom } from "../../components/shared/screen-scale";
import { EditActions } from "./edit-actions";
import { AddPanel, DeletedPanel, useAddToPage } from "./editor-panels";
import { printable } from "./content-settings";
import { changedPageCount, trackChangedPages, type ChangedPages } from "./edit-navigation";
import { PageMenu } from "./page-menu";
import { useEditorFits } from "./editor-width";
import { PageDefaultsMenu } from "./page-defaults-menu";
// Edit-mode only, so out of the first-load chunk (scripts/check-bundle-size.mjs).
const GridTab = lazy(() => import("./grid-map").then((module) => ({ default: module.GridTab })));
import { measureGrid } from "./grid-canvas";
import { GRID_GAP } from "./page-grid";
import { equalAllColumns, fitAllRows } from "../../../shared/page-grid-edit";

// The Workspace Builder's editor shell: while an Admin edits, the
// app's header becomes the editor's top bar. Its left group reads
// Undo, Redo, the Page dropdown (showing the page being edited) and Preview
// as; the center is left for the page's quick buttons; zoom, Hide panels,
// Cancel and Save changes ▾ sit on the right. There is no breadcrumb and no
// status line (the editor's announcements reach screen readers only).
//
// One editor panel holds every tool, in four tabs (Inspector, Add,
// Grid, Deleted), docked on the left (360 px, 320–480 px from its inner edge);
// its Float button floats the whole panel and Dock puts it back. Selecting
// something on the page opens the Inspector tab; the other tabs keep their
// state while hidden. The Grid tab edits a grid's rows; Add puts
// elements on the page; Deleted brings back hidden and deleted
// elements and resets the page's wording. Ctrl/Cmd+\ (or Hide
// panels) hides the panel. The page is laid out at the width
// staff see and scales it to fit beside the panel (Fit width, 100%, − and +).
// The Quick Actions button floats over the bottom of the page (edit-actions.tsx).
// Each session opens in this default view. Edit chrome uses indigo;
// its wording isn't wrapped in <T>.

// The record a record page's layout applies to ("Applies to every event").
const recordNouns: Record<string, string> = {
  events: "event", clients: "client", venues: "venue", vendors: "vendor", staff: "staff member", inventory: "inventory item", proposals: "proposal",
};

const editable = (target: EventTarget | null) =>
  target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='plaintext-only']"));
// The selected element on the page (an organizer or an element inside one).
const selectedElement = () => document.querySelector<HTMLElement>(`${EDIT_PAGE_SCOPE} :is(${ORGANIZER}, ${ELEMENT})[data-selected='true']`);
// A key pressed on the page (or with nothing focused), not in the editor's panel or top bar.
const onPage = (target: EventTarget | null) =>
  target === document.body || (target instanceof Element && Boolean(target.closest("#main-content")));
// The words of the selected element: its own wording, or its
// canvas text (a text block or box), not those of an element inside it.
function selectedWords(): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(".page-zoom [data-selected='true']")) {
    const words = [...element.querySelectorAll<HTMLElement>("[data-copy-id], textarea[data-edit-input]")].find(
      (candidate) => candidate.closest("[data-selected='true']") === element,
    );
    if (words) return words;
  }
  return null;
}

const dropsChanges = () =>
  confirmDialog({ title: "Discard your unsaved changes?", confirmLabel: "Discard", cancelLabel: "Keep Editing", tone: "danger" });

export default function EditorShell({ pageName }: { pageName: string }) {
  const live = useLiveEdit();
  const { actor } = usePermissions();
  const fits = useEditorFits();
  const editor = useEditor();
  const addToPage = useAddToPage();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMenu, setSaveMenu] = useState(false);
  const main = editor?.grids.find((grid) => grid.main);
  const pageKey = main?.key.replace(/^page:/, "");
  const record = pageKey ? recordPages[pageKey] : undefined;
  const count = pendingCount(live);
  // Changes stay staged while the Admin moves between pages.
  const pages = useChangedPages(live.staged, pageKey ?? pageName);
  const inRouter = useInRouterContext();
  const invalid = pendingProblems(live.pending).length > 0 || layoutStyleProblems(live.layoutPending).length > 0 || layoutTitleProblems(live.layoutPending).length > 0;
  const prefs = editor?.prefs;
  // The inspector frame's body is where the selected element's tabs draw.
  const setInspectorHost = editor?.setInspectorHost;
  const inspectorHost = useCallback((element: HTMLDivElement | null) => setInspectorHost?.(element), [setInspectorHost]);

  // Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes, outside text
  // fields (they keep their own undo). Esc steps out of the selection; what it
  // finds nothing to do for here leaves the editor (cancel-editing.ts).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      // Ctrl/Cmd+\ hides or shows the dock and floating panels.
      if (mod && (event.key === "\\" || event.code === "Backslash")) {
        event.preventDefault();
        editor?.setPanelsHidden(!editor.panelsHidden);
        return;
      }
      // Ctrl/Cmd+0 returns the page to Fit.
      if (mod && !event.shiftKey && !event.altKey && (event.key === "0" || event.code === "Digit0" || event.code === "Numpad0")) {
        event.preventDefault();
        editor?.setPrefs({ zoom: "fit" });
        return;
      }
      if (mod && !editable(event.target) && (event.key === "z" || event.key === "Z" || event.key === "y")) {
        event.preventDefault();
        if (event.key === "y" || event.shiftKey) stepInPlace(live.redo);
        else stepInPlace(live.undo);
        return;
      }
      // Ctrl/Cmd+A selects every element of the selection's grid (the page's own with nothing selected).
      if (mod && (event.key === "a" || event.key === "A") && !event.shiftKey && !editable(event.target) && editor) {
        const grid = editor.grids.find((each) => each.key === editor.selection?.gridKey) ?? (editor.selection ? undefined : editor.grids.find((each) => each.main));
        if (grid?.selectAll) {
          event.preventDefault();
          grid.selectAll();
        }
        return;
      }
      // Typing on a selected text opens its words with the key
      // added at the end; a stray key never replaces them.
      // A key the page already used (Space picking an organizer up) isn't typing.
      if (printable(event) && !event.defaultPrevented && editor?.selection && !editable(event.target) && !document.querySelector("[role='dialog'][data-state='open'], .live-copy-editor")) {
        const words = selectedWords();
        if (words) {
          event.preventDefault();
          const open = new MouseEvent("dblclick", { bubbles: true });
          appendOnOpen.set(open, event.key);
          words.dispatchEvent(open);
          return;
        }
      }
      const busy = editable(event.target) || Boolean(document.querySelector("[role='dialog'][data-state='open'], .live-copy-editor"));
      // Tab and Shift+Tab move between the elements of the selected
      // element's organizer; past the first or last, focus moves on as usual.
      if (event.key === "Tab" && !mod && !event.altKey && editor?.selection && !busy && onPage(event.target)) {
        const current = selectedElement();
        const organizer = current ? organizerOf(current) : null;
        if (current && organizer) {
          const list = stepChildren(organizer);
          const next = list[list.indexOf(current) + (event.shiftKey ? -1 : 1)];
          if (next) {
            event.preventDefault();
            selectByKeyboard(next);
          }
        }
        return;
      }
      // A press something else took (a menu, a list, a drag) does that only, and
      // an open Page Defaults closes itself.
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(".editor-page-defaults > [aria-expanded='true']")) return;
      if (saveMenu) {
        event.preventDefault();
        setSaveMenu(false);
        return;
      }
      // Esc puts down a piece that is waiting for its place.
      const putDown = busy ? null : document.querySelector<HTMLButtonElement>(".layout-picker [data-put-down]");
      if (putDown) {
        event.preventDefault();
        putDown.click();
        return;
      }
      // Esc in a field of the panel goes back to the element it is about.
      if (editor?.selection && editable(event.target) && !onPage(event.target)) {
        const element = selectedElement();
        if (element) {
          event.preventDefault();
          element.focus({ preventScroll: true });
          return;
        }
      }
      // Esc clears picked cells: those of an organizer's grid first, with the
      // organizer still selected.
      if (editor?.pick && !busy && editor.pick.gridKey !== editor.selection?.gridKey) {
        event.preventDefault();
        editor.setPick(null);
        return;
      }
      if (editor?.selection && !busy) {
        event.preventDefault();
        // Esc clears a multi-selection. On an element it
        // steps back out to its organizer; on an organizer (whose parent is
        // its row) it clears the selection.
        const parent = editor.group.length ? null : (editor.selection.parent ?? null);
        const out = parent && parent.kind !== "row" && parent.kind !== "cell" ? parent : null;
        editor.select(out);
        if (!out) editor.setPick(null);
        // The keyboard goes on from the organizer, so Enter steps in again.
        if (out) window.requestAnimationFrame(() => selectedElement()?.focus({ preventScroll: true }));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [live, editor, saveMenu]);
  // A press on empty page space (between rows, beside the grid)
  // clears the selection, closing the mini toolbar and the row's quick actions.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!editor || !target?.closest("#main-content") || target.closest(`${ORGANIZER}, ${ELEMENT}, [data-empty-cell], ${EDIT_CHROME}`)) return;
      if (editor.selection || editor.group.length) editor.select(null);
      if (editor.pick) editor.setPick(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [editor]);
  // The one panel, docked on the left or floating; hidden while
  // previewing a role and by Hide panels.
  const previewing = Boolean(live.previewRole);
  const hidden = Boolean(editor?.panelsHidden);
  const inspecting = inspectable(editor?.selection?.kind);
  const panelShown = Boolean(prefs) && !previewing && !hidden;
  const docked = panelShown && prefs?.panelMode === "docked";
  const [dockDraft, setDockDraft] = useState<number | null>(null);
  const dockWidth = dockDraft ?? prefs?.dockWidth ?? DOCK_MIN;
  const topBar = useRef<HTMLElement>(null);
  const topRow = useRef<HTMLDivElement>(null);
  useTopRowSplit(topRow);
  useEffect(() => {
    document.body.classList.add("workspace-editing");
    document.body.classList.toggle("workspace-dock", docked);
    document.documentElement.style.setProperty("--editor-dock", `${dockWidth}px`);
    return () => {
      document.body.classList.remove("workspace-editing", "workspace-dock");
      document.documentElement.style.removeProperty("--editor-dock");
    };
  }, [docked, dockWidth]);
  // The docked panel starts under the top bar, however tall it draws.
  useLayoutEffect(() => {
    const bar = topBar.current;
    if (!bar) return;
    const root = document.documentElement.style;
    const read = () => root.setProperty("--editor-top", `${Math.round(bar.getBoundingClientRect().height)}px`);
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.removeProperty("--editor-top");
    };
  }, []);
  // The panel sits on the left, inside the page's margin: the page's right edge
  // needs no extra room to scroll out from under it.
  const zoom = usePageZoom(prefs?.zoom ?? "fit", 0, `${docked}:${dockWidth}:${previewing}`);
  const zoomBy = useCallback(
    (direction: 1 | -1) => {
      const at = zoom.percent;
      const next = direction > 0 ? Math.floor(at / ZOOM_STEP) * ZOOM_STEP + ZOOM_STEP : Math.ceil(at / ZOOM_STEP) * ZOOM_STEP - ZOOM_STEP;
      editor?.setPrefs({ zoom: clampZoom(next) });
    },
    [zoom.percent, editor],
  );
  // Ctrl/Cmd+scroll zooms the page, a step per notch.
  const wheel = useRef({ zoomBy, sum: 0 });
  wheel.current.zoomBy = zoomBy;
  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      wheel.current.sum += event.deltaY;
      if (Math.abs(wheel.current.sum) < 40) return;
      const direction = wheel.current.sum < 0 ? 1 : -1;
      wheel.current.sum = 0;
      wheel.current.zoomBy(direction);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => window.removeEventListener("wheel", onWheel);
  }, []);

  const draft = useEditDraft(pageName);

  const save = async (exit: boolean) => {
    setSaveMenu(false);
    setError("");
    setSaving(true);
    try {
      await live.save();
      if (exit) live.setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  useEditorSave(count > 0 && !invalid && !saving && !previewing ? () => void save(false) : null);
  const saveTitle = useShortcutTitle("save");
  // Cancel, and Escape with it: changes waiting to be saved are asked about, and
  // so are those of an earlier session that are still on offer.
  const cancel = async () => {
    if ((count > 0 || draft.offer) && !(await dropsChanges())) return;
    setError("");
    live.cancel();
  };

  return (
    <>
      <header ref={topBar} className="editor-top-bar" role="toolbar" aria-label="Page Editor">
        <div ref={topRow} className="editor-top-row">
          <div className="editor-top-left">
            <button type="button" className="editor-icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!live.canUndo} onClick={() => stepInPlace(live.undo)}>
              <Undo2 size={16} aria-hidden="true" />
            </button>
            <button type="button" className="editor-icon-button" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!live.canRedo} onClick={() => stepInPlace(live.redo)}>
              <Redo2 size={16} aria-hidden="true" />
            </button>
            {inRouter ? (
              <PageMenu fallback={pageName} onRefused={(text) => editor?.announce(text, true)} />
            ) : (
              <span className="editor-page-button is-static" title={pageName}>
                <span className="editor-page-current">{pageName}</span>
              </span>
            )}
            <label className="editor-preview">
              <span>Preview As</span>
              <Dropdown aria-label="Preview As" value={live.previewRole ?? ""} onChange={(event) => live.setPreviewRole(event.target.value || null)}>
                <option value="">Editing (You)</option>
                {/* Only a Software Engineer sees what theirs is like. */}
                {roles.filter((role) => mayGiveRole(actor?.role, role)).map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role)}
                  </option>
                ))}
              </Dropdown>
            </label>
            {live.previewRole && (
              <Button variant="outline" onClick={() => live.setPreviewRole(null)}>
                Back to Editing
              </Button>
            )}
            {record && <span className="editor-scope">{`Applies to every ${recordNouns[record.source] ?? "record"}`}</span>}
          </div>
          {/* the page's quick buttons. */}
          <PageQuickButtons />
          <div className="editor-top-right">
            {count > 0 && <span className="editor-unsaved">{pages > 1 ? `${pages} pages changed` : changesText(count)}</span>}
            {error && (
              <span role="alert" className="error-message">
                {error}
              </span>
            )}
            {prefs && (
              <div className="editor-zoom" role="group" aria-label="Zoom">
                <button type="button" className="editor-zoom-button" aria-pressed={prefs.zoom === "fit"} title="Fit the page to the width beside the panel (Ctrl+0)" onClick={() => editor?.setPrefs({ zoom: "fit" })}>
                  Fit Width
                </button>
                <button type="button" className="editor-zoom-button" aria-pressed={prefs.zoom === 100} title="Actual Size" onClick={() => editor?.setPrefs({ zoom: 100 })}>
                  100%
                </button>
                <button type="button" className="editor-icon-button" aria-label="Zoom Out" title="Zoom Out (Ctrl+Scroll)" disabled={zoom.percent <= ZOOM_MIN} onClick={() => zoomBy(-1)}>
                  <Minus size={14} aria-hidden="true" />
                </button>
                <span className="editor-zoom-level" aria-label="Zoom Level">{`${zoom.percent}%`}</span>
                <button type="button" className="editor-icon-button" aria-label="Zoom in" title="Zoom in (Ctrl+Scroll)" disabled={zoom.percent >= ZOOM_MAX} onClick={() => zoomBy(1)}>
                  <Plus size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            {!previewing && (
              <button
                type="button"
                className="editor-icon-button"
                aria-label="Hide Panels"
                aria-pressed={hidden}
                title={hidden ? "Show Panels (Ctrl+\\)" : "Hide Panels (Ctrl+\\)"}
                onClick={() => editor?.setPanelsHidden(!hidden)}
              >
                <PanelLeftClose size={16} aria-hidden="true" />
              </button>
            )}
            <Button variant="outline" shortcut="cancel-editing" onClick={() => void cancel()}>
              Cancel
            </Button>
            <div className="editor-save">
              <Button
                aria-haspopup="menu"
                aria-expanded={saveMenu}
                disabled={!count || invalid || saving}
                onClick={() => setSaveMenu(!saveMenu)}
              >
                {saving ? "Saving…" : "Save Changes"}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
              {saveMenu && (
                <div className="editor-save-menu" role="menu" aria-label="Save Changes">
                  <button type="button" role="menuitem" title={saveTitle} onClick={() => void save(false)}>
                    Save and Keep Editing
                  </button>
                  <button type="button" role="menuitem" onClick={() => void save(true)}>
                    Save and Exit
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {/* no status line is drawn; refusals and other announcements reach screen readers. */}
        <p className="sr-only" role="status" aria-live="polite">
          {editor?.message.text}
        </p>
        {draft.offer && (
          <div className="editor-draft" role="region" aria-label="Unsaved Changes">
            <p>
              {`You have ${changesText(pendingCount(draft.offer.draft.staged))} from ${formatBusinessDateTime(new Date(draft.offer.draft.savedAt))}.`}
              {draft.offer.changes === null
                ? " Checking what changed since…"
                : draft.offer.changes.length > 0 && ` Saved by someone else since then: ${draft.offer.changes.join(", ")}. Picked up, ${draft.offer.changes.length > 1 ? "they are" : "it is"} marked "Check before saving".`}
            </p>
            <Button onClick={draft.pickUp}>Pick Up Where I Left Off</Button>
            <Button variant="outline" onClick={draft.throwAway}>
              Throw Them Away
            </Button>
          </div>
        )}
        {/* Narrowed below the editor's width while editing: nothing is lost
            or saved silently; Save and Cancel above still work. */}
        {!fits && (
          <p className="editor-check editor-narrow" role="alert">
            Editing needs a wider window. Widen the window, or Save or Cancel.
          </p>
        )}
        {draft.check.length > 0 && (
          <p className="editor-check" role="note">
            {`Check before saving: ${draft.check.join(", ")} changed since your unsaved edits were made.`}
          </p>
        )}
      </header>
      {!previewing && <EditActions />}
      {panelShown && prefs && (
        <EditorPanel
          tab={prefs.panel}
          onTab={(panel) => editor?.setPrefs({ panel })}
          mode={prefs.panelMode}
          onMode={(panelMode) => editor?.setPrefs({ panelMode })}
          at={prefs.panelAt}
          onMove={(panelAt) => editor?.setPrefs({ panelAt })}
          width={dockWidth}
          onWidthDraft={setDockDraft}
          onWidth={(width) => {
            setDockDraft(null);
            editor?.setPrefs({ dockWidth: width });
          }}
          bodies={{
            inspector: (
              <>
                <p className="editor-inspector-title">{editor?.group.length ? `${editor.group.length} selected` : inspecting ? editor!.selection!.label : "Nothing selected"}</p>
                {!inspecting && <p className="muted editor-inspector-empty">Select a card, a box, a heading, a button, a filter bar or a table to see its settings.</p>}
                <div ref={inspectorHost} />
              </>
            ),
            add: <AddPanel pageName={pageName} toPage={addToPage} />,
            grid: <GridPanel />,
            deleted: <DeletedPanel />,
          }}
        />
      )}
    </>
  );
}

// How many pages the staged changes were made on.
function useChangedPages(staged: Parameters<typeof trackChangedPages>[1], page: string) {
  const [pages, setPages] = useState<ChangedPages>({});
  useEffect(() => setPages((previous) => trackChangedPages(previous, staged, page)), [staged, page]);
  return changedPageCount(pages);
}

// The docked panel's inner (right) edge: drag it, or focus it and
// press the arrow keys, to resize the panel within DOCK_MIN–DOCK_MAX px.
function DockResize({ width, onDraft, onDone }: { width: number; onDraft: (width: number | null) => void; onDone: (width: number) => void }) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const widthAt = (clientX: number) => clampDock(start.current!.width + (clientX - start.current!.x));
  return (
    <div
      className="editor-dock-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Editor Panel"
      aria-valuemin={DOCK_MIN}
      aria-valuemax={DOCK_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        start.current = { x: event.clientX, width };
      }}
      onPointerMove={(event) => {
        if (start.current) onDraft(widthAt(event.clientX));
      }}
      onPointerUp={(event) => {
        if (!start.current) return;
        const next = widthAt(event.clientX);
        start.current = null;
        onDone(next);
      }}
      onPointerCancel={() => {
        start.current = null;
        onDraft(null);
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 48 : 16;
        const change = event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0;
        if (!change) return;
        event.preventDefault();
        onDone(clampDock(width + change));
      }}
    />
  );
}

// While editing, the page's content (`.page-zoom`, AppShell.tsx) is
// laid out at its reference width, the width it has outside live edit on this
// screen (the viewport less the Admin's normal sidebar), and scaled to the
// chosen zoom; Fit scales it to the space beside the rail and dock. Rows are
// layout px, scaled with the rest. The page's flow height and
// the sideways scroll at a zoom wider than the space follow the scale.
const SIDEBAR_OPEN = 240;
const SIDEBAR_FOLDED = 68;
const PHONE = 768;
function usePageZoom(choice: "fit" | number, dock: number, layoutKey: string) {
  const [space, setSpace] = useState({ reference: 0, available: 0 });
  useLayoutEffect(() => {
    const main = document.getElementById("main-content");
    if (!main) return;
    const read = () => {
      const style = getComputedStyle(main);
      const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const viewport = document.documentElement.clientWidth;
      const normal = document.querySelector<HTMLElement>(".app-shell")?.dataset.sidebar === "collapsed" ? SIDEBAR_FOLDED : SIDEBAR_OPEN;
      // The page's own cap (max-width) applies outside live edit too.
      const cap = parseFloat(style.maxWidth);
      const outside = viewport - (viewport < PHONE ? 0 : normal);
      const reference = Math.max(0, (Number.isFinite(cap) ? Math.min(cap, outside) : outside) - padding);
      const available = Math.max(0, main.clientWidth - padding);
      setSpace((current) => (current.reference === reference && current.available === available ? current : { reference, available }));
    };
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    observer?.observe(main);
    window.addEventListener("resize", read);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [layoutKey]);
  // Fit stays between 50% (a phone-width editor scrolls sideways rather than
  // shrinking the page to nothing) and 100%.
  const fit = space.reference && space.available ? Math.max(ZOOM_MIN / 100, Math.min(1, space.available / space.reference)) : 1;
  const scale = choice === "fit" ? fit : choice / 100;
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    setPageZoom(scale);
    root.setProperty("--page-zoom", String(scale));
    if (space.reference) root.setProperty("--page-ref-width", `${space.reference}px`);
    // Wider than the space: room to scroll the page's right edge out from under the dock.
    const drawn = space.reference * scale;
    root.setProperty("--page-spill", drawn > space.available + 1 ? `${Math.ceil(drawn + dock)}px` : "0px");
    // The page keeps its unscaled height in the flow; the margin takes up the difference.
    const zoomed = document.querySelector<HTMLElement>(".page-zoom");
    const height = () => root.setProperty("--page-zoom-height", `${zoomed?.offsetHeight ?? 0}px`);
    height();
    const observer = zoomed && typeof ResizeObserver !== "undefined" ? new ResizeObserver(height) : null;
    if (zoomed) observer?.observe(zoomed);
    return () => observer?.disconnect();
  }, [scale, space, dock]);
  useEffect(
    () => () => {
      setPageZoom(1);
      for (const name of ["--page-zoom", "--page-ref-width", "--page-spill", "--page-zoom-height"]) document.documentElement.style.removeProperty(name);
    },
    [],
  );
  return { scale, percent: Math.round(scale * 100) };
}

// The editor panel: its head holds the tabs and the one Float (or
// Dock) button; floating, the head drags it. Every tab's body stays mounted, so
// a tab keeps its state (a search, a scroll) while another is shown.
function EditorPanel({
  tab,
  onTab,
  mode,
  onMode,
  at,
  onMove,
  width,
  onWidthDraft,
  onWidth,
  bodies,
}: {
  tab: PanelName;
  onTab: (tab: PanelName) => void;
  mode: "docked" | "floating";
  onMode: (mode: "docked" | "floating") => void;
  at: { x: number; y: number };
  onMove: (at: { x: number; y: number }) => void;
  width: number;
  onWidthDraft: (width: number | null) => void;
  onWidth: (width: number) => void;
  bodies: Record<PanelName, ReactNode>;
}) {
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const place = draft ?? at;
  const floating = mode === "floating";
  const onDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: at };
  };
  const onMovePointer = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const x = Math.max(0, Math.min(window.innerWidth - 120, drag.current.from.x + event.clientX - drag.current.x));
    const y = Math.max(0, Math.min(window.innerHeight - 60, drag.current.from.y + event.clientY - drag.current.y));
    setDraft({ x, y });
  };
  const onUp = () => {
    if (drag.current && draft) onMove(draft);
    drag.current = null;
    setDraft(null);
  };
  // Arrow keys move between the tabs, as in any tab list.
  const onTabKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = panelTabs[(index + step + panelTabs.length) % panelTabs.length];
    onTab(next.name);
    event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#editor-tab-${next.name}`)?.focus();
  };
  return (
    <aside
      className={`editor-panel is-${mode}`}
      aria-label="Editor Panel"
      data-mode={mode}
      style={floating ? { left: place.x, top: place.y, width } : undefined}
    >
      {!floating && <DockResize width={width} onDraft={onWidthDraft} onDone={onWidth} />}
      <div className="editor-panel-head" onPointerDown={onDown} onPointerMove={onMovePointer} onPointerUp={onUp}>
        <div className="editor-panel-tabs" role="tablist" aria-label="Editor Panel Tabs">
          {panelTabs.map((each, index) => (
            <button
              key={each.name}
              id={`editor-tab-${each.name}`}
              type="button"
              role="tab"
              className="editor-panel-tab"
              aria-selected={tab === each.name}
              aria-controls={`editor-tabpanel-${each.name}`}
              tabIndex={tab === each.name ? 0 : -1}
              onClick={() => onTab(each.name)}
              onKeyDown={(event) => onTabKey(event, index)}
            >
              {each.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="editor-icon-button editor-panel-float"
          aria-label={floating ? "Dock Editor Panel" : "Float Editor Panel"}
          title={floating ? "Dock on the Left" : "Float"}
          onClick={() => onMode(floating ? "docked" : "floating")}
        >
          {floating ? "Dock" : "Float"}
        </button>
      </div>
      {panelTabs.map((each) => (
        <section
          key={each.name}
          id={`editor-tabpanel-${each.name}`}
          role="tabpanel"
          aria-label={each.name === "inspector" ? "Inspector" : `${each.label} Panel`}
          className={`editor-panel-body editor-panel-${each.name}`}
          hidden={tab !== each.name}
        >
          {bodies[each.name]}
        </section>
      ))}
    </aside>
  );
}

// The top bar's middle group (Fit content, Equal columns, Page
// defaults) gets a line of its own, centred under the first, when the three
// groups don't fit on one line; the left and right groups stay on the first.
// Measured from each control's own width, so it never squeezes or overlaps.
const TOP_ROW_GAP = 8;
function naturalWidth(group: Element | null, gap: number) {
  const parts = group ? ([...group.children] as HTMLElement[]).filter((part) => part.offsetParent !== null && getComputedStyle(part).position !== "absolute") : [];
  return parts.reduce((total, part) => total + part.getBoundingClientRect().width, 0) + Math.max(0, parts.length - 1) * gap;
}
export function topRowFits(row: HTMLElement): boolean {
  const left = row.querySelector(":scope > .editor-top-left");
  const center = row.querySelector(":scope > .editor-top-center");
  const right = row.querySelector(":scope > .editor-top-right");
  const gapOf = (group: Element | null, fallback: number) => (group ? Number.parseFloat(getComputedStyle(group).columnGap) || fallback : fallback);
  const groups = [left, center, right].filter(Boolean).length;
  const needed = naturalWidth(left, gapOf(left, 6)) + naturalWidth(center, gapOf(center, 4)) + naturalWidth(right, gapOf(right, 6)) + Math.max(0, groups - 1) * TOP_ROW_GAP;
  return needed <= row.clientWidth;
}
function useTopRowSplit(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row) return;
    let queued = 0;
    const check = () => {
      queued = 0;
      row.classList.toggle("is-split", !topRowFits(row));
    };
    const queue = () => {
      if (!queued) queued = window.requestAnimationFrame(check);
    };
    check();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(queue);
    observer?.observe(row);
    for (const group of row.children) observer?.observe(group);
    // A control coming or going (the unsaved count, an error, Back to editing).
    const changed = typeof MutationObserver === "undefined" ? null : new MutationObserver(queue);
    changed?.observe(row, { childList: true, subtree: true, characterData: true });
    window.addEventListener("resize", queue);
    return () => {
      if (queued) window.cancelAnimationFrame(queued);
      observer?.disconnect();
      changed?.disconnect();
      window.removeEventListener("resize", queue);
    };
  }, [ref]);
}

// Undo and Redo leave the canvas where it is; they scroll only to
// bring the selected element back on screen when it ends up off it.
const HOLD_FRAMES = 3;
export function stepInPlace(step: () => void) {
  const x = window.scrollX;
  const y = window.scrollY;
  step();
  let frames = 0;
  const hold = () => {
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
    frames += 1;
    if (frames < HOLD_FRAMES) {
      window.requestAnimationFrame(hold);
      return;
    }
    const selected = document.querySelector<HTMLElement>("[data-selected='true']");
    const box = selected?.getBoundingClientRect();
    const top = document.querySelector(".editor-top-bar")?.getBoundingClientRect().bottom ?? 0;
    if (selected && box && (box.bottom < top || box.top > window.innerHeight)) selected.scrollIntoView({ block: "nearest" });
  };
  window.requestAnimationFrame(hold);
}

// ---- The top bar's center -------------------------------------------

// Fit content and Equal columns for the whole page being edited (its own grid,
// not an organizer's or an Event tab's), each one edit, so one undo step; and
// the Page defaults menu.
function PageQuickButtons() {
  const editor = useEditor();
  const grid = editor?.grids.find((each) => each.main && each.page);
  return (
    <div className="editor-top-center" role="group" aria-label="Whole Page">
      <button
        type="button"
        className="editor-top-button"
        disabled={!grid}
        title="Every row as tall as its tallest organizer"
        onClick={() => {
          if (!grid) return;
          const measured = measureGrid(grid.key);
          grid.run(fitAllRows(grid.doc, measured.content, measured.spanning, GRID_GAP));
        }}
      >
        Fit Content
      </button>
      <button type="button" className="editor-top-button" disabled={!grid} title="Every row splits its width evenly between its cells" onClick={() => grid && grid.run(equalAllColumns(grid.doc))}>
        Equal Columns
      </button>
      <PageDefaultsMenu grid={grid} />
    </div>
  );
}

// ---- The Grid tab ---------------------------------------------------

// The selection's grid, under its name: a selected organizer's own grid (or the
// grid one of its boxes sits on), an Event tab's nested grid, else the page's
// own. An organizer's inner grid also has a Grid tab in its inspector.
function GridPanel() {
  const editor = useEditor();
  const grids = editor?.grids ?? [];
  const grid = editor?.activeGrid ?? grids.find((each) => each.main && each.page) ?? grids.find((each) => each.page);
  if (!editor || !grid) return <p className="muted">Nothing on this page has a grid to edit.</p>;
  return (
    <Suspense fallback={null}>
      <GridTab grid={grid} prefs />
    </Suspense>
  );
}

// Keeps this session's unsaved changes in the device's storage
// (1 s after the last change) and, when Edit page starts with a recovered
// draft and nothing staged, offers it: Pick up applies it as pending edits
// (pages another Admin saved since are marked "Check before saving"), Throw
// them away clears it. Save and Cancel clear it too (copy.tsx).
type Offer = { draft: LiveEditDraft; changes: string[] | null };
function useEditDraft(pageName: string) {
  const live = useLiveEdit();
  const client = useQueryClient();
  const userId = usePermissions().actor?.userId ?? null;
  const [offer, setOffer] = useState<Offer | null>(null);
  const [checked, setChecked] = useState(false);
  const [check, setCheck] = useState<string[]>([]);
  const bases = useRef<DraftBases>({ layouts: {}, copy: {}, nav: "" });
  const names = useRef<Record<string, string>>({});
  const savedAt = (pageKey: string) => client.getQueryData<SavedLayout>(layoutQueryKey(pageKey))?.updatedAt ?? null;

  // On Edit page: a draft from an earlier session, when nothing is staged yet.
  useEffect(() => {
    bases.current.nav = navBase();
    const found = userId && !pendingCount(live.staged) ? readDraft(userId) : null;
    setChecked(true);
    if (!found) return;
    setOffer({ draft: found, changes: null });
    let gone = false;
    void (async () => {
      const layouts: Record<string, string | null> = {};
      try {
        const { layoutApi } = await import("../../services/layout");
        for (const pageKey of Object.keys(found.staged.layoutPending)) layouts[pageKey] = (await layoutApi.get(pageKey))?.updatedAt ?? null;
      } catch {
        // Offline or refused: the pages can't be checked; the draft still applies.
      }
      const changes = draftChanges(found, { layouts, copy: live.overrides, nav: navBase() });
      if (!gone) setOffer((current) => (current?.draft === found ? { ...current, changes } : current));
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Once per session.
  }, []);

  // Keep the session's changes, 1 s after the last one.
  const count = pendingCount(live.staged);
  useEffect(() => {
    if (!checked || offer || !userId) return;
    const timer = window.setTimeout(() => {
      if (!count) {
        // Nothing left to keep (all undone, or saved).
        writeDraftGone(userId);
        return;
      }
      const staged = live.staged;
      for (const pageKey of Object.keys(staged.layoutPending)) {
        if (!(pageKey in bases.current.layouts)) bases.current.layouts[pageKey] = savedAt(pageKey);
        names.current[pageKey] ??= pageName;
      }
      for (const key of Object.keys(staged.pending)) if (!(key in bases.current.copy)) bases.current.copy[key] = live.overrides[key] ?? null;
      const keep = <V,>(record: Record<string, V>, keys: string[]) => Object.fromEntries(keys.filter((key) => key in record).map((key) => [key, record[key]]));
      writeDraft(userId, {
        version: 1,
        savedAt: Date.now(),
        staged,
        bases: {
          layouts: keep(bases.current.layouts, Object.keys(staged.layoutPending)),
          copy: keep(bases.current.copy, Object.keys(staged.pending)),
          nav: bases.current.nav,
        },
        names: keep(names.current, Object.keys(staged.layoutPending)),
      });
    }, 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- live.staged stands for every staged change.
  }, [live.staged, checked, offer, userId]);
  // "Check before saving" lasts until the changes are saved or dropped.
  useEffect(() => {
    if (!count && check.length) setCheck([]);
  }, [count, check.length]);

  return {
    offer,
    check,
    pickUp: () => {
      if (!offer) return;
      bases.current = { ...offer.draft.bases, layouts: { ...offer.draft.bases.layouts }, copy: { ...offer.draft.bases.copy } };
      names.current = { ...offer.draft.names };
      live.restore(offer.draft.staged);
      setCheck(offer.changes ?? []);
      setOffer(null);
    },
    throwAway: () => {
      if (userId) writeDraftGone(userId);
      setOffer(null);
    },
  };
}
const writeDraftGone = (userId: string) => {
  try {
    window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Blocked storage: nothing was kept.
  }
};
