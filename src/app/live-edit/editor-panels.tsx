import { useEffect, useRef, useState } from "react";
import { Eye, Search } from "lucide-react";
import { placeholderNames } from "../../../shared/copy";
import { Button } from "../../components/ui/button";
import type { Slot } from "../../../shared/page-grid";
import { formatBusinessDateTime } from "../../../shared/time";
import { DeleteLayoutButton } from "./layout-deletion";
import { confirmDialog } from "../../components/shared/dialog";
import { copyDefaults, useLiveEdit } from "../copy";
import { OrphanList } from "./live-edit";
import { addName } from "./text-variants";
import { ADD_MIME, useEditor, type AddWhat, type GridHandle, type PageTools } from "./editor-context";

// The editor panel's Add and Deleted tabs,
// working through the page grid editor's PageTools. Loaded with the editor
// shell, only when an Admin edits. Edit chrome: its wording isn't wrapped in <T>.

// The page's own grid's tools; nested page grids (a card holding a page of its
// own) come after it.
function usePages(): PageTools[] {
  const editor = useEditor();
  const pages = (editor?.grids ?? []).flatMap((grid) => (grid.page ? [grid.page] : []));
  return [...pages.filter((page) => page.main), ...pages.filter((page) => !page.main)];
}

// ---- Add ------------------------------------------------------

// Organizers hold other things (content, a notes doc, a record's fields, a
// list's rows); content goes into an organizer, never loose on the page,
// except a Divider.
type Tile = { what: AddWhat; group: "Organizers" | "Content"; hint: string };
const tiles: Tile[] = [
  // Exactly four organizers, with no preset tiles: a
  // new organizer starts as Soft and its Style tab picks another preset.
  { what: { kind: "card" }, group: "Organizers", hint: "Headings, text, buttons and lists" },
  { what: { kind: "note" }, group: "Organizers", hint: "A notes doc people can edit" },
  { what: { kind: "fields" }, group: "Organizers", hint: "One record's fields as boxes" },
  { what: { kind: "table" }, group: "Organizers", hint: "A list's rows, columns set in its Content tab" },
  { what: { kind: "text", variant: "heading" }, group: "Content", hint: "A heading line" },
  { what: { kind: "text", variant: "text" }, group: "Content", hint: "A paragraph of words" },
  { what: { kind: "text", variant: "button" }, group: "Content", hint: "A label that opens a Flowbase page or a web link" },
  { what: { kind: "text", variant: "list" }, group: "Content", hint: "Bulleted or numbered lines" },
  { what: { kind: "text", variant: "divider" }, group: "Content", hint: "A line between rows, or across its cell" },
];
export const addPieces: readonly AddWhat[] = tiles.map((tile) => tile.what);
const addTabs = ["All", "Organizers", "Content"] as const;
export const isContent = (what: AddWhat) => what.kind === "text";

// Where a clicked tile goes: the selected organizer (an element in
// its grid, or the organizer itself), else the selected nested page grid (an
// Event tab's grid), else the page. Dragging places where dropped.
export type AddDestination = {
  key: string;
  label: string;
  organizer: boolean;
  refusal: (what: AddWhat) => string | undefined;
  startAdd: (what: AddWhat) => void;
  add: (what: AddWhat, target: Slot | "bottom") => void;
  placing: boolean;
};
export function addDestination(grids: readonly GridHandle[], selection: { key: string; gridKey?: string } | null | undefined, mainLabel: string): AddDestination | undefined {
  const pages = grids.flatMap((grid) => (grid.page ? [{ grid, page: grid.page }] : []));
  const main = pages.find((each) => each.page.main) ?? pages[0];
  const organizer = selection
    ? grids.find((grid) => grid.organizer && (grid.key === selection.gridKey || grid.organizer.ownerKey === selection.key))
    : undefined;
  if (organizer?.organizer) {
    const tools = organizer.organizer;
    return {
      key: organizer.key,
      label: tools.label,
      organizer: true,
      refusal: (what) => (isContent(what) ? tools.refusal(what) : "An organizer can't go inside another organizer. Press Esc to add to the page."),
      startAdd: tools.startAdd,
      add: tools.add,
      placing: tools.placing,
    };
  }
  const nested = selection ? pages.find((each) => !each.page.main && each.grid.key === selection.gridKey) : undefined;
  const page = nested ?? main;
  if (!page) return undefined;
  return {
    key: page.grid.key,
    label: page.page.main ? mainLabel : page.page.label,
    organizer: false,
    refusal: page.page.refusal,
    startAdd: page.page.startAdd,
    add: page.page.add,
    placing: page.page.placing,
  };
}
// The page's own name in "Adding to:" ("Event page").
export const pageLabel = (pageName: string) => (/page$/i.test(pageName.trim()) ? pageName.trim() : `${pageName.trim()} page`);

// Esc resets the Add destination to the page until something else is
// selected. Kept by the editor shell, so it lasts while the Add
// panel is behind the Inspector: the selection key Esc left, or null.
export function useAddToPage() {
  const editor = useEditor();
  const [toPage, setToPage] = useState<string | null>(null);
  const latest = useRef(editor?.selection?.key ?? "");
  latest.current = editor?.selection?.key ?? "";
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // After the canvas has handled Esc (it selects the parent).
      window.setTimeout(() => setToPage(latest.current), 0);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return toPage;
}

export function AddPanel({ pageName = "This page", toPage = null }: { pageName?: string; toPage?: string | null }) {
  const editor = useEditor();
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<(typeof addTabs)[number]>("All");
  const selection = editor?.selection;
  const reset = toPage !== null && toPage === (selection?.key ?? "");
  const destination = addDestination(editor?.grids ?? [], reset ? null : selection, pageLabel(pageName));
  if (!destination) return <p className="muted">This page has no grid to add to.</p>;
  const words = query.trim().toLowerCase();
  const shown = tiles.filter(
    (tile) => (tab === "All" || tile.group === tab) && (!words || `${addName(tile.what)} ${tile.hint}`.toLowerCase().includes(words)),
  );
  return (
    <div className="editor-add-panel">
      <label className="editor-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" aria-label="Search elements" placeholder="Search elements" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <p className="editor-add-to" role="status" aria-live="polite">
        Adding to: <strong>{destination.label}</strong>
      </p>
      <div className="editor-tabs" role="tablist" aria-label="Element kinds">
        {addTabs.map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <p className="muted editor-hint">
        {destination.placing
          ? "Pick an empty cell, or New row at bottom in the bar below."
          : "Drag onto an empty cell (an organizer's too) or between rows, or click and then pick a cell. Esc adds to the page."}
      </p>
      {shown.length === 0 ? (
        <p className="muted">Nothing matches.</p>
      ) : (
        (["Organizers", "Content"] as const).map((group) => {
          const list = shown.filter((tile) => tile.group === group);
          if (!list.length) return null;
          return (
            <section key={group} aria-label={group} className="editor-tile-group">
              <h4>{group}</h4>
              <ul className="editor-tiles" role="list">
                {list.map((tile) => {
                  const name = addName(tile.what);
                  const why = destination.refusal(tile.what);
                  const id = `add-why-${name.replace(/\W+/g, "-").toLowerCase()}`;
                  return (
                    <li key={name}>
                      <button
                        type="button"
                        className="editor-tile"
                        aria-label={name}
                        draggable
                        aria-disabled={why ? true : undefined}
                        aria-describedby={why ? id : undefined}
                        title={why ?? tile.hint}
                        onDragStart={(event) => {
                          event.dataTransfer.setData(ADD_MIME, JSON.stringify(tile.what));
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => (why ? editor?.announce(why, true) : destination.startAdd(tile.what))}
                      >
                        <strong>{name}</strong>
                        <small>{tile.hint}</small>
                      </button>
                      {why && (
                        <small id={id} className="editor-tile-why">
                          {why}
                        </small>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
      <p className="muted editor-hint">Buttons and filters belong to their page or table: select one on the page to change it.</p>
    </div>
  );
}

// ---- Deleted -----------------------------------------------------------------

export function DeletedPanel() {
  const pages = usePages();
  return (
    <div className="editor-deleted-panel">
      {!pages.length && <p className="muted">This page has no layout to restore.</p>}
      {pages.map((page) => (
        <section key={page.pageKey} aria-label={page.main ? "This page" : page.label}>
          {!page.main && <h4>{page.label}</h4>}
          <h5>{`Hidden (${page.hidden.length})`}</h5>
          {page.hidden.length === 0 ? (
            <p className="muted">Nothing is hidden.</p>
          ) : (
            <ul className="editor-deleted-list" aria-label={`Hidden on ${page.label.toLowerCase()}`}>
              {page.hidden.map((entry) => (
                <li key={entry.key}>
                  <span>
                    {entry.name}
                    <small>{entry.kind}</small>
                  </span>
                  <Button variant="ghost" aria-label={`Show ${entry.name}`} onClick={entry.show}>
                    <Eye size={14} aria-hidden="true" /> Show
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <h5>{`Deleted (${page.deleted.length})`}</h5>
          {page.deleted.length === 0 ? (
            <p className="muted">Nothing is deleted.</p>
          ) : (
            <ul className="editor-deleted-list" aria-label={`Deleted on ${page.label.toLowerCase()}`}>
              {page.deleted.map((entry) => (
                <li key={entry.key}>
                  <span>
                    {entry.name}
                    <small>{entry.by ? `${entry.kind} · Deleted by ${entry.by}, ${formatBusinessDateTime(entry.at)}` : `${entry.kind} · Hidden title bar`}</small>
                  </span>
                  <Button variant="ghost" aria-label={`Restore ${entry.name}`} onClick={entry.restore}>
                    Restore
                  </Button>
                  {entry.forever && <DeleteLayoutButton name={entry.name} permanent onDelete={entry.forever} />}
                </li>
              ))}
            </ul>
          )}
          <Button
            variant="outline"
            className="editor-reset"
            disabled={!page.canReset}
            onClick={async () => {
              // The app's one centered dialog.
              const ok = await confirmDialog({
                title: "Reset page layout?",
                body: "Reset this page to its default layout? Custom cards, text and colors go too. Permanently removed built-in items return.",
                confirmLabel: "Reset",
                cancelLabel: "Keep",
                tone: "danger",
              });
              if (ok) page.reset();
            }}
          >
            {page.main ? "Reset this page to the original…" : `Reset ${page.label} to the original…`}
          </Button>
        </section>
      ))}
      <ResetWording />
      <OrphanList />
    </div>
  );
}

// ---- Reset wording -----------------------------------------------------------
// The Words panel is gone; wording is edited on the page (double-click). Reset wording stages every changed text on this page back to its
// original after a confirm; Save makes it stick, Undo takes it back.

type PageText = { id: string; text: string };
// The page's wording now on screen, one entry per key.
function pageTexts(): PageText[] {
  const seen = new Set<string>();
  return [...document.querySelectorAll<HTMLElement>("#main-content [data-copy-id]")].flatMap((element) => {
    const id = element.dataset.copyId!;
    if (seen.has(id)) return [];
    seen.add(id);
    return [{ id, text: (element.textContent ?? "").trim() }];
  });
}

export function ResetWording() {
  const live = useLiveEdit();
  // The page's own text is read after it draws, and again as it changes.
  const [, redraw] = useState(0);
  useEffect(() => {
    const main = document.getElementById("main-content");
    if (!main || typeof MutationObserver === "undefined") return;
    let timer = 0;
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => redraw((n) => n + 1), 50);
    });
    observer.observe(main, { childList: true, subtree: true, characterData: true });
    redraw((n) => n + 1);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);
  const changed = pageTexts().filter((entry) => {
    if (copyDefaults.get(entry.id) === undefined) return false;
    const pending = live.pending[entry.id];
    return pending ? pending.text !== null : live.overrides[entry.id] !== undefined;
  });
  return (
    <section className="editor-reset-wording" aria-label="Wording">
      <h5>{`Changed wording (${changed.length})`}</h5>
      <p className="muted editor-hint">Double-click any words on the page to change them.</p>
      <Button
        variant="outline"
        className="editor-reset"
        disabled={!changed.length}
        onClick={async () => {
          const ok = await confirmDialog({
            title: "Reset wording?",
            body: `Put the ${changed.length === 1 ? "1 changed text" : `${changed.length} changed texts`} on this page back to the original? Save changes makes it stick.`,
            confirmLabel: "Reset wording",
            cancelLabel: "Keep",
            tone: "danger",
          });
          if (!ok) return;
          for (const entry of changed) {
            const original = copyDefaults.get(entry.id)!;
            live.stage(entry.id, null, original, placeholderNames(original));
          }
        }}
      >
        Reset wording…
      </Button>
    </section>
  );
}
