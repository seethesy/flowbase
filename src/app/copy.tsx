import {
  createContext,
  Fragment,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  copyOverridesSchema,
  copySlug,
  placeholderError,
  placeholderNames,
  placeholdersMatch,
  splitPlaceholders,
  trimLineBreaks,
  type CopyOverrides,
} from "../../shared/copy";
import { request } from "../services/core";
import { z } from "zod";
import { orphansSchema, type OrphanAction } from "../../shared/live-edit-orphans";
import type { LayoutDoc } from "../../shared/layout";
import type { PageDefaults } from "../../shared/page-defaults";
import { usePageLayoutContext } from "./live-edit/layout-context";
import { styleContrastOk } from "../../shared/contrast";
import type { NavHidden } from "../../shared/nav-visibility";
import type { NavLayoutDoc } from "../../shared/navigation-layout";
import { setNavLayoutPreview, setNavShowingEverything } from "./navigation";
import { endStep, record, redo as redoStep, resetHistory, startHistory, undo as undoStep, type History } from "./live-edit/edit-history";
import { editorFitsWindow } from "./live-edit/editor-width";
import { wordingLoaded } from "./entrance";
import { currentCrmName, useCrmName } from "./crm-name";
import { showSaved } from "./saved-value";
import { CRM_NAME_PLACEHOLDER, withCrmName } from "../../shared/crm-name";
import { FactText, gluedDots, hasDot } from "../components/shared/facts";

// Admin live text editing. Every built-in string on a screen is a
// <T id="area.screen.element">Default text</T> (or useCopy for an input
// placeholder). The admin's saved wording comes from GET /api/copy; with none,
// or before it loads, or outside the providers (unit tests), the default shows.
// Key convention: docs/live-text-editing.md.

export const COPY_QUERY_KEY = ["ui-copy"] as const;
// A page's saved layout.
export const layoutQueryKey = (pageKey: string) => ["ui-layout", pageKey] as const;
const COPY_STALE_MS = 30 * 60_000;

export const COPY_ORPHANS_QUERY_KEY = ["ui-copy-orphans"] as const;

export const copyApi = {
  list: () => request(copyOverridesSchema, "/api/copy"),
  // Saved edits that no longer match a screen.
  orphans: () => request(orphansSchema, "/api/copy/orphans"),
  resolveOrphan: (action: OrphanAction) => request(z.null(), "/api/copy/orphans", "POST", action),
  save: (edits: { key: string; text: string; placeholders: string[] }[]) =>
    request(copyOverridesSchema, "/api/copy", "PUT", edits),
  reset: (key: string) =>
    request(copyOverridesSchema.nullable(), `/api/copy/${encodeURIComponent(key)}`, "DELETE"),
};

// A pending edit: new text, or null to reset to the default on Save.
export type PendingEdit = { text: string | null; defaultText: string; placeholders: string[] };
// A plural's two keys: the editor shows both forms side by side.
export type PluralForms = { one: { id: string; defaultText: string }; other: { id: string; defaultText: string } };
export type EditorTarget = {
  id: string;
  defaultText: string;
  placeholders: string[];
  anchor: HTMLElement;
  plural?: PluralForms;
  // Deletes this wording from the current page (static text on a
  // page grid, not a control's words); the editor offers "Delete text".
  remove?: (deleted: { at: string; by: string; name: string }) => void;
  // A key typed on the selected text, added at the end.
  append?: string;
};

// Inside the page, a double click on words opens the wording editor
// (a single click selects); outside it (the sidebar, section tabs, a drawer)
// a single click still does. The page is the live-edit zoom's content, and the
// selection bar a table on it floats above it.
export const EDIT_PAGE_SCOPE = ":is(.page-zoom, .selection-bar-host)";
const inPage = (element: Element) => Boolean(element.closest(EDIT_PAGE_SCOPE)) && !element.closest("[role='dialog']");
// A double click sent by the editor (Edit words, typing on a selected text)
// may carry a key to add at the end of the words.
export const appendOnOpen = new WeakMap<Event, string>();

type LiveEdit = {
  overrides: CopyOverrides;
  // What {crmName} shows in any wording, built in or saved.
  crmName: string;
  canEdit: boolean;
  // Admin live layout editing shares the session: one pencil, one
  // Save and Cancel, one leave-page guard.
  canEditLayout: boolean;
  // Unsaved page layouts by page key; null resets the page to its code default.
  layoutPending: Record<string, LayoutDoc | null>;
  stageLayout: (pageKey: string, layout: LayoutDoc | null | undefined) => void;
  // Which roles see each sidebar heading and tab, changed from the
  // "Who sees this" popovers; null when unchanged. Saved with the same Save.
  navPending: NavHidden | null;
  stageNav: (hidden: NavHidden | null) => void;
  // The arrangement of headings and tabs, changed in live edit;
  // null when unchanged. Saved with the same Save.
  navLayoutPending: NavLayoutDoc | null;
  stageNavLayout: (doc: NavLayoutDoc | null) => void;
  // The Admin's saved colors, changed from any color control; null
  // when unchanged. Saved with the same Save.
  palettePending: string[] | null;
  stagePalette: (colors: string[] | null) => void;
  // The app defaults every page's Page defaults start from, kept
  // with the saved colors; null when unchanged. Saved with the same Save.
  appDefaultsPending: PageDefaults | null;
  stageAppDefaults: (defaults: PageDefaults | null) => void;
  editing: boolean;
  pending: Record<string, PendingEdit>;
  target: EditorTarget | null;
  setEditing: (on: boolean) => void;
  open: (target: EditorTarget) => void;
  close: () => void;
  stage: (id: string, text: string | null, defaultText: string, placeholders: string[]) => void;
  save: () => Promise<void>;
  cancel: () => void;
  // Every staged change above can be undone and redone until Save.
  undo: () => void;
  redo: () => void;
  // Makes the change `commit` stages one undo step of its own, however soon it
  // follows another.
  asStep: (commit: () => void) => void;
  canUndo: boolean;
  canRedo: boolean;
  // "Preview as…": the pages as this role sees them, edit chrome
  // off, until the Admin goes back to editing. Null while editing.
  previewRole: string | null;
  setPreviewRole: (role: string | null) => void;
  // Everything staged now, and picking up a recovered draft.
  staged: Staged;
  restore: (staged: Staged) => void;
};

const inert: LiveEdit = {
  overrides: {},
  get crmName() {
    return currentCrmName();
  },
  canEdit: false,
  canEditLayout: false,
  layoutPending: {},
  stageLayout: () => {},
  navPending: null,
  stageNav: () => {},
  navLayoutPending: null,
  stageNavLayout: () => {},
  palettePending: null,
  stagePalette: () => {},
  appDefaultsPending: null,
  stageAppDefaults: () => {},
  editing: false,
  pending: {},
  target: null,
  setEditing: () => {},
  open: () => {},
  close: () => {},
  stage: () => {},
  save: async () => {},
  cancel: () => {},
  undo: () => {},
  redo: () => {},
  asStep: (commit) => commit(),
  canUndo: false,
  canRedo: false,
  previewRole: null,
  setPreviewRole: () => {},
  staged: { pending: {}, layoutPending: {}, navPending: null, navLayoutPending: null, palettePending: null },
  restore: () => {},
};
const LiveEditContext = createContext<LiveEdit>(inert);
export const useLiveEdit = () => useContext(LiveEditContext);

// Whether a pending batch can be saved: something to save, every placeholder kept.
export function pendingProblems(pending: Record<string, PendingEdit>) {
  return Object.entries(pending).flatMap(([id, edit]) => {
    const error = edit.text === null ? null : placeholderError(edit.placeholders, edit.text);
    return error ? [{ id, error }] : [];
  });
}

// Pages with an organizer that has no title: the server refuses them.
export function layoutTitleProblems(layouts: Record<string, LayoutDoc | null>) {
  return Object.entries(layouts).flatMap(([pageKey, doc]) =>
    doc?.blocks.some((block) => block.kind === "card" && !block.card.title.trim()) ? [{ pageKey }] : [],
  );
}

// Blocks and boxes whose text and background colors are too close.
export function layoutStyleProblems(layouts: Record<string, LayoutDoc | null>) {
  return Object.entries(layouts).flatMap(([pageKey, doc]) => {
    if (!doc) return [];
    const styles = [
      ...doc.blocks.map((block) => block.style),
      ...doc.blocks.flatMap((block) =>
        block.kind === "card" && block.card.display.type === "boxes" ? block.card.display.boxes.map((box) => box.style) : [],
      ),
      ...Object.values(doc.fieldBoxes).flatMap((card) => card.boxes.map((box) => box.style)),
      // Headings and row items (buttons) too: the server refuses them.
      ...Object.values(doc.headers ?? {}).map((header) => header.style),
      ...Object.values(doc.rows ?? {}).flatMap((row) => [row.style, ...Object.values(row.items ?? {}).map((item) => item.style)]),
    ];
    return styles.some((style) => !styleContrastOk(style)) ? [{ pageKey }] : [];
  });
}

// Everything the session would save: wording edits, page layouts, who sees
// each sidebar heading and tab, the arrangement and the saved colors.
export const pendingCount = (
  live: Pick<LiveEdit, "pending" | "layoutPending"> & {
    navPending?: NavHidden | null;
    navLayoutPending?: NavLayoutDoc | null;
    palettePending?: string[] | null;
    appDefaultsPending?: PageDefaults | null;
  },
) =>
  Object.keys(live.pending).length +
  Object.keys(live.layoutPending).length +
  (live.navPending ? 1 : 0) +
  (live.navLayoutPending ? 1 : 0) +
  (live.palettePending ? 1 : 0) +
  (live.appDefaultsPending ? 1 : 0);

// Everything staged in a live-edit session (Undo and Redo walk it).
export type Staged = {
  pending: Record<string, PendingEdit>;
  layoutPending: Record<string, LayoutDoc | null>;
  navPending: NavHidden | null;
  navLayoutPending: NavLayoutDoc | null;
  palettePending: string[] | null;
  // Page defaults (absent in older drafts).
  appDefaultsPending?: PageDefaults | null;
};
const noEdits: Staged = { pending: {}, layoutPending: {}, navPending: null, navLayoutPending: null, palettePending: null };

// Where this device keeps an Admin's unsaved live edits
// (live-edit/edit-draft.ts). Save and Cancel clear it.
export const draftKey = (userId: string) => `flowbase.live-edit-draft.${userId}`;
const clearDraft = (userId: string | null | undefined) => {
  try {
    if (userId) window.localStorage.removeItem(draftKey(userId));
  } catch {
    // Blocked storage: nothing was kept.
  }
};

export function CopyProvider({
  canEdit,
  canEditLayout = false,
  userId,
  children,
}: {
  canEdit: boolean;
  canEditLayout?: boolean;
  userId?: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: COPY_QUERY_KEY,
    queryFn: copyApi.list,
    staleTime: COPY_STALE_MS,
    refetchOnWindowFocus: true,
  });
  const overrides = useMemo(() => query.data ?? {}, [query.data]);
  const crmName = useCrmName();
  // The first-load entrance waits for the saved wording (or its failure).
  useEffect(() => {
    if (!query.isPending) wordingLoaded();
  }, [query.isPending]);
  const [editing, setEditingState] = useState(false);
  const [target, setTarget] = useState<EditorTarget | null>(null);
  const [previewRole, setPreviewRole] = useState<string | null>(null);
  // Everything staged in this session, with its undo history.
  const [history, setHistory] = useState<History<Staged>>(() => startHistory(noEdits));
  const { pending, layoutPending, navPending, navLayoutPending, palettePending } = history.present;
  const appDefaultsPending = history.present.appDefaultsPending ?? null;
  const change = useCallback(
    (key: string, apply: (staged: Staged) => Staged) =>
      setHistory((current) => record(current, apply(current.present), key, Date.now())),
    [],
  );
  const stageLayout = useCallback((pageKey: string, layout: LayoutDoc | null | undefined) =>
    change(`layout:${pageKey}`, (staged) => {
      if (layout === undefined ? !(pageKey in staged.layoutPending) : staged.layoutPending[pageKey] === layout) return staged;
      const next = { ...staged.layoutPending };
      if (layout === undefined) delete next[pageKey];
      else next[pageKey] = layout;
      return { ...staged, layoutPending: next };
    }), [change]);
  const stageNav = useCallback((hidden: NavHidden | null) =>
    change("nav", (staged) => (staged.navPending === hidden ? staged : { ...staged, navPending: hidden })), [change]);
  const stageNavLayout = useCallback((doc: NavLayoutDoc | null) =>
    change("nav-layout", (staged) => (staged.navLayoutPending === doc ? staged : { ...staged, navLayoutPending: doc })), [change]);
  const stagePalette = useCallback((colors: string[] | null) =>
    change("palette", (staged) => (staged.palettePending === colors ? staged : { ...staged, palettePending: colors })), [change]);
  const stageAppDefaults = useCallback((defaults: PageDefaults | null) =>
    change("app-defaults", (staged) => ((staged.appDefaultsPending ?? null) === defaults ? staged : { ...staged, appDefaultsPending: defaults })), [change]);
  // The sidebar and tabs preview a staged arrangement; live edit
  // shows every heading and tab, hidden ones dimmed.
  const showing = editing && canEdit && !previewRole;
  useEffect(() => setNavLayoutPreview(navLayoutPending ?? undefined), [navLayoutPending]);
  useEffect(() => setNavShowingEverything(showing), [showing]);
  const setEditing = useCallback(
    (on: boolean) => {
      // The page editor opens only in a wide enough window, whichever
      // button or link asks (editor-width.ts); closing always works.
      if (on && !editorFitsWindow()) return;
      setEditingState(on && canEdit);
      if (!on) {
        setTarget(null);
        setPreviewRole(null);
      }
    },
    [canEdit],
  );
  const stage = useCallback(
    (id: string, text: string | null, defaultText: string, placeholders: string[]) =>
      change(`copy:${id}`, (staged) => {
        const next = { ...staged.pending };
        const saved = overrides[id];
        // Back to what is already saved: nothing to do on Save.
        if ((text === null && saved === undefined) || (text !== null && text === (saved ?? defaultText))) {
          if (!(id in next)) return staged;
          delete next[id];
        } else next[id] = { text, defaultText, placeholders };
        return { ...staged, pending: next };
      }),
    [overrides, change],
  );
  const save = useCallback(async () => {
    const entries = Object.entries(pending);
    const layouts = Object.entries(layoutPending);
    if ((!entries.length && !layouts.length && !navPending && !navLayoutPending && !palettePending && !appDefaultsPending) || pendingProblems(pending).length || layoutStyleProblems(layoutPending).length)
      return;
    const edits = entries.flatMap(([key, edit]) =>
      edit.text === null ? [] : [{ key, text: trimLineBreaks(edit.text), placeholders: edit.placeholders }],
    );
    // The PUT answers with every override: show them at once, then refetch.
    if (edits.length) showSaved(COPY_QUERY_KEY, await copyApi.save(edits), { client, loadsAgain: true });
    for (const [key, edit] of entries) if (edit.text === null) await copyApi.reset(key);
    if (entries.length) await client.invalidateQueries({ queryKey: COPY_QUERY_KEY });
    // The layout API loads with the layout schemas, only when there is a layout to save.
    if (layouts.length) {
      const { layoutApi } = await import("../services/layout");
      for (const [pageKey, layout] of layouts) {
        if (layout) showSaved(layoutQueryKey(pageKey), await layoutApi.save(pageKey, layout), { client });
        else {
          await layoutApi.reset(pageKey);
          showSaved(layoutQueryKey(pageKey), null, { client });
        }
      }
    }
    // The arrangement first, so new custom tabs exist before who sees them.
    if (navLayoutPending) await (await import("./live-edit/nav-editor")).saveNavLayout(navLayoutPending);
    if (navPending) await (await import("./live-edit/nav-visibility-editor")).saveNavHidden(navPending);
    if (palettePending || appDefaultsPending) await (await import("./live-edit/color-palette")).savePalette(client, palettePending, appDefaultsPending);
    setHistory(resetHistory(noEdits));
    setTarget(null);
    clearDraft(userId);
  }, [client, pending, layoutPending, navPending, navLayoutPending, palettePending, appDefaultsPending, userId]);
  const cancel = useCallback(() => {
    clearDraft(userId);
    setHistory(resetHistory(noEdits));
    setTarget(null);
    setPreviewRole(null);
    setEditingState(false);
  }, [userId]);
  const undo = useCallback(() => setHistory(undoStep), []);
  // Picking up a recovered draft is one step Undo takes back.
  const restore = useCallback((staged: Staged) => change("draft", () => staged), [change]);
  const redo = useCallback(() => setHistory(redoStep), []);
  const asStep = useCallback((commit: () => void) => {
    setHistory(endStep);
    commit();
    setHistory(endStep);
  }, []);
  const value = useMemo<LiveEdit>(
    () => ({
      overrides,
      crmName,
      canEdit,
      canEditLayout: canEditLayout && canEdit,
      layoutPending,
      stageLayout,
      navPending,
      stageNav,
      navLayoutPending,
      stageNavLayout,
      palettePending,
      stagePalette,
      appDefaultsPending,
      stageAppDefaults,
      editing: editing && canEdit,
      pending,
      target,
      setEditing,
      open: setTarget,
      close: () => setTarget(null),
      stage,
      save,
      cancel,
      undo,
      redo,
      asStep,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      previewRole,
      setPreviewRole,
      staged: history.present,
      restore,
    }),
    [overrides, crmName, canEdit, canEditLayout, layoutPending, stageLayout, navPending, stageNav, navLayoutPending, stageNavLayout, palettePending, stagePalette, appDefaultsPending, stageAppDefaults, editing, pending, target,
      setEditing, stage, save, cancel, undo, redo, asStep, history.past.length, history.future.length, previewRole, history.present, restore],
  );
  return <LiveEditContext.Provider value={value}>{children}</LiveEditContext.Provider>;
}

// A saved override written for an older default whose {placeholders} have
// since changed: it would show "{oldname}" or leave a value out, so
// the default shows until the Admin updates it.
export function staleOverride(overrides: CopyOverrides, id: string, defaultText: string): boolean {
  const saved = overrides[id];
  return saved !== undefined && !placeholdersMatch(defaultText, saved);
}

// The text a key has now: a pending edit, else the saved override (when it
// still fits the default's placeholders), else the default. Its {placeholders}
// are still in it; shownCopy fills in the CRM's name.
export function copyText(live: LiveEdit, id: string, defaultText: string) {
  const edit = live.pending[id];
  if (edit) return edit.text ?? defaultText;
  if (staleOverride(live.overrides, id, defaultText)) return defaultText;
  return live.overrides[id] ?? defaultText;
}

// The same with the CRM's name filled in, for wording read as plain text.
export const shownCopy = (live: LiveEdit, id: string, defaultText: string) =>
  withCrmName(copyText(live, id, defaultText), live.crmName);

// The words a heading shows now, for comparing two headings (a page
// name and its title): a <T> as currently worded, other nodes as their text.
export function shownText(live: LiveEdit, node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((part) => shownText(live, part)).join("");
  if (!isValidElement<{ id?: string; children?: ReactNode }>(node)) return "";
  if (node.type === T && typeof node.props.id === "string" && typeof node.props.children === "string")
    return shownCopy(live, node.props.id, node.props.children);
  return shownText(live, node.props.children);
}

function interpolate(text: string, crmName: string, values?: Record<string, ReactNode>): ReactNode {
  if (hasDot(text)) return <FactText>{filled(text, crmName, values)}</FactText>;
  return filled(text, crmName, values);
}

function filled(text: string, crmName: string, values?: Record<string, ReactNode>): ReactNode {
  if (!values) return gluedDots(withCrmName(text, crmName));
  const all: Record<string, ReactNode> = { ...values, [CRM_NAME_PLACEHOLDER]: crmName };
  return splitPlaceholders(text).map((part, index) =>
    "text" in part ? (
      <Fragment key={index}>{gluedDots(part.text)}</Fragment>
    ) : (
      <Fragment key={index}>{part.name in all ? all[part.name] : `{${part.name}}`}</Fragment>
    ),
  );
}

// Words that keep their own rules: a control's words (buttons,
// links, tabs, inputs and their labels), a status pill, a table's header row
// (hidden from the table's inspector) and a heading with its own Delete heading.
const NOT_DELETABLE =
  "button, a, input, select, textarea, label, th, summary, [role='button'], [role='tab'], [role='menuitem'], [role='option'], [role='switch'], .status-pill, .badge, .layout-header, .layout-subtitle, .layout-row-item, .fixed-page-header";

// One built-in string. `children` is the default wording; `{name}` placeholders
// are filled from `values` (text or elements), and {crmName} always with what the
// CRM calls itself. Overrides render as text only.
export function T({
  id,
  values,
  children,
  plural,
}: {
  id: string;
  values?: Record<string, ReactNode>;
  children: string;
  // Set by <Plural>: the editor shows both forms.
  plural?: PluralForms;
}) {
  const live = useLiveEdit();
  const layout = usePageLayoutContext();
  const text = copyText(live, id, children);
  // Wording the Admin deleted from this page shows nothing here.
  const gone = layout?.doc?.texts?.[id];
  if (gone && (gone.deleted || gone.removed)) return null;
  const content = interpolate(text, live.crmName, values);
  // Previewing as a role: the words read as they will, not editable.
  if (!live.editing || live.previewRole) return <>{content}</>;
  // The Words panel shows each changed text's original.
  copyDefaults.set(id, children);
  const edited = text !== children;
  const stale = !live.pending[id] && staleOverride(live.overrides, id, children);
  const names = placeholderNames(children);
  const open = (event: MouseEvent<HTMLSpanElement>) => {
    // Text inside a button or link is edited; the button or link does nothing.
    event.preventDefault();
    event.stopPropagation();
    const anchor = event.currentTarget;
    live.open({
      id,
      defaultText: children,
      placeholders: placeholderNames(children),
      anchor,
      plural,
      append: appendOnOpen.get(event.nativeEvent),
      remove: layout?.editing && !plural && !anchor.closest(NOT_DELETABLE)
        ? (deleted) => layout.update((doc) => ({ ...doc, texts: { ...doc.texts, [id]: { ...doc.texts?.[id], deleted } } }))
        : undefined,
    });
  };
  const onClick = (event: MouseEvent<HTMLSpanElement>) => {
    // On the page a click selects; the editor opens on a double click.
    if (inPage(event.currentTarget)) return;
    open(event);
  };
  const onDoubleClick = (event: MouseEvent<HTMLSpanElement>) => {
    if (inPage(event.currentTarget)) open(event);
  };
  return (
    <span
      className={`live-copy${edited ? " live-copy-edited" : ""}${stale ? " live-copy-stale" : ""}${live.target?.id === id ? " live-copy-active" : ""}`}
      data-copy-id={id}
      title={stale ? `Update for new ${names.length ? names.map((name) => `{${name}}`).join(", ") : "plain text"}` : undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {content}
    </span>
  );
}

// Plurals are two keys, `<id>.one` and `<id>.other`, never string concatenation.
export function Plural({
  id,
  count,
  one,
  other,
  values,
}: {
  id: string;
  count: number;
  one: string;
  other: string;
  values?: Record<string, ReactNode>;
}) {
  const all = { count, ...values };
  const forms: PluralForms = { one: { id: `${id}.one`, defaultText: one }, other: { id: `${id}.other`, defaultText: other } };
  return count === 1 ? (
    <T id={`${id}.one`} values={all} plural={forms}>
      {one}
    </T>
  ) : (
    <T id={`${id}.other`} values={all} plural={forms}>
      {other}
    </T>
  );
}

// Defaults of the useCopy keys rendered so far, so a click on their input can
// open the editor (inputs carry data-copy-id, see LiveEditLayer).
export const copyDefaults = new Map<string, string>();

// Plain wording with its placeholders filled; one with no value stays as it is,
// so a wording read once with useCopy can be filled for each row of a list.
export const fillCopy = (text: string, values: Record<string, string | number>): string =>
  splitPlaceholders(text)
    .map((part) => ("text" in part ? part.text : part.name in values ? String(values[part.name]) : `{${part.name}}`))
    .join("");

// Visible text that can't be a child span, e.g. an input placeholder. Give the
// input data-copy-id={id} so the admin can click it to edit the text.
export function useCopy(id: string, defaultText: string, values?: Record<string, string | number>) {
  const live = useLiveEdit();
  copyDefaults.set(id, defaultText);
  return fillCopy(copyText(live, id, defaultText), { ...values, [CRM_NAME_PLACEHOLDER]: live.crmName });
}

// A display label a screen takes from a constant map, e.g. a status
// label. The key is `<id>.<value slug>`, so one map shares its keys on every
// screen: <LabelT id="labels.task-status" value={task.status}>{taskStatusLabels[task.status]}</LabelT>.
export function LabelT({ id, value, children }: { id: string; value: string; children: string }) {
  return <T id={`${id}.${copySlug(value)}`}>{children}</T>;
}

// Parts of one line joined with a separator, e.g. "Rental · Linen", where some
// parts are <T> or <LabelT> elements. Falsy parts are left out, like .filter(Boolean).
export function joined(parts: ReactNode[], separator = " · "): ReactNode {
  const shown = parts.filter(Boolean);
  const list = shown.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && gluedDots(separator)}
      {part}
    </Fragment>
  ));
  return shown.length > 1 && hasDot(separator) ? <FactText>{list}</FactText> : list;
}
