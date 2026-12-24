import { lazy, Suspense, useEffect, useState } from "react";
import { useUnsavedEdits } from "../unsavedEdits";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "react-router-dom";
import { Pencil } from "lucide-react";
import { placeholderNames } from "../../../shared/copy";
import type { OrphanAction, Orphans } from "../../../shared/live-edit-orphans";
import { Button } from "../../components/ui/button";
import {
  COPY_ORPHANS_QUERY_KEY,
  COPY_QUERY_KEY,
  copyApi,
  copyDefaults,
  EDIT_PAGE_SCOPE,
  layoutQueryKey,
  pendingCount,
  useLiveEdit,
} from "../copy";
import { ErrorText } from "../../components/shared";
import { guardPage } from "./edit-guard";
import { blocksEditorMove } from "./edit-navigation";
import { useEditor } from "./editor-context";
import { useEditorFits } from "./editor-width";

// The wording editor loads with the first text the Admin opens, so
// the app's first load stays under the chunk budget.
const CopyEditor = lazy(() => import("./copy-editor").then((module) => ({ default: module.CopyEditor })));

// The admin's live text editing chrome: the header pencil, Save and
// Cancel, the inline editor and the leave-page guard. Its own wording is not
// wrapped in <T>: in edit mode a click on it would open the editor instead of
// saving. The lint rule does not cover src/app.

// Header: the round pencil button for Admins, named and titled "Edit page"
// (an icon, not a text label). In edit mode the
// editor shell's top bar takes over the header, with Save changes ▾ and
// Cancel (editor-shell.tsx).
export function LiveEditControls() {
  const live = useLiveEdit();
  const fits = useEditorFits();
  // No page editing on a phone or tablet-width window (editor-width.ts).
  if (!live.canEdit || live.editing || !fits) return null;
  return (
    <button type="button" className="live-edit-toggle" aria-label="Edit Page" title="Edit Page" onClick={() => live.setEditing(true)}>
      <Pencil size={16} aria-hidden="true" />
    </button>
  );
}

// The editor, the input-placeholder click handler and the navigation guard.
export function LiveEditLayer() {
  const live = useLiveEdit();
  const { editing, open } = live;
  // Inputs with a useCopy placeholder: a click edits the placeholder. The body
  // class outlines them, drawers included.
  const previewing = Boolean(live.previewRole);
  useEffect(() => {
    if (!editing || previewing) return;
    document.body.classList.add("live-editing");
    // On the page a double click opens it (a click selects).
    const opener = (double: boolean) => (event: globalThis.MouseEvent) => {
      const element = (event.target as HTMLElement | null)?.closest?.(
        "input[data-copy-id], textarea[data-copy-id]",
      ) as HTMLElement | null;
      if (!element) return;
      const page = Boolean(element.closest(EDIT_PAGE_SCOPE)) && !element.closest("[role='dialog']");
      if (page !== double) return;
      const id = element.dataset.copyId ?? "";
      const defaultText = copyDefaults.get(id);
      if (defaultText === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      open({ id, defaultText, placeholders: placeholderNames(defaultText), anchor: element });
    };
    const click = opener(false);
    const dblclick = opener(true);
    document.addEventListener("click", click, true);
    document.addEventListener("dblclick", dblclick, true);
    // Nothing on the page acts while editing.
    const unguard = guardPage();
    return () => {
      document.body.classList.remove("live-editing");
      document.removeEventListener("click", click, true);
      document.removeEventListener("dblclick", dblclick, true);
      unguard();
    };
  }, [editing, previewing, open]);
  return (
    <>
      {live.editing && live.target && (
        <Suspense fallback={null}>
          <CopyEditor key={live.target.id} target={live.target} />
        </Suspense>
      )}
      {/* Mounted only in edit mode: useBlocker needs the app's data router. */}
      {live.editing && <EditMoveGuard />}
    </>
  );
}

// While editing, the page can't navigate. A move to another page
// that the editor's Page menu didn't make is stopped (and the top bar says
// how to move); Back and Forward and redirects go on, inside the editor.
// Changes stay staged across pages, so there is no "Save your text changes?"
// prompt; leaving the app with unsaved edits still asks (the browser's own).
function EditMoveGuard() {
  const live = useLiveEdit();
  const editor = useEditor();
  const dirty = pendingCount(live) > 0;
  // A new app version waits for these to be saved.
  useUnsavedEdits(dirty);
  const blocker = useBlocker((move) => blocksEditorMove(move));
  const announce = editor?.announce;
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    blocker.reset();
    announce?.("While editing, use the Page menu to open another page.", true);
  }, [blocker, announce]);
  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);
  return null;
}

// Saved edits that no longer match a screen: wording under a key no
// screen renders, and layout blocks or field cards a page no longer has. The
// Admin deletes each, or moves it to a key or id a screen has. In the editor
// panel's Deleted tab.
export function OrphanList() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: COPY_ORPHANS_QUERY_KEY, queryFn: copyApi.orphans, retry: false });
  const [error, setError] = useState("");
  const resolve = useMutation({
    mutationFn: copyApi.resolveOrphan,
    onSuccess: async (_result, action) => {
      setError("");
      await client.invalidateQueries({ queryKey: COPY_ORPHANS_QUERY_KEY });
      if (action.type === "copy") await client.invalidateQueries({ queryKey: COPY_QUERY_KEY });
      else await client.invalidateQueries({ queryKey: layoutQueryKey(action.pageKey) });
    },
    onError: (e) => setError((e as Error).message),
  });
  const orphans: Orphans | undefined = query.data;
  const count = orphans ? orphans.copy.length + orphans.blocks.length : 0;
  const act = (action: OrphanAction) => resolve.mutate(action);
  return (
    <section className="live-edit-orphans" aria-label="Saved Edits That No Longer Match a Screen">
      <h5>{`Saved edits that no longer match a screen (${count})`}</h5>
      {!count ? (
        <p className="muted">Every saved edit matches a screen.</p>
      ) : (
        <div className="live-edit-orphans-list">
          <ErrorText message={error} />
          <ul>
            {orphans!.copy.map((orphan) => (
              <OrphanRow
                key={`copy:${orphan.key}`}
                label={`"${orphan.text}"`}
                detail={orphan.key}
                moveLabel="New wording key"
                busy={resolve.isPending}
                onDelete={() => act({ action: "delete", type: "copy", key: orphan.key })}
                onMove={(to) => act({ action: "move", type: "copy", key: orphan.key, to })}
              />
            ))}
            {orphans!.blocks.map((orphan) => (
              <OrphanRow
                key={`block:${orphan.pageKey}/${orphan.id}`}
                label={orphan.kind === "fieldCard" ? `Field card ${orphan.id}` : `Block ${orphan.id}`}
                detail={orphan.pageKey}
                moveLabel="New block id"
                busy={resolve.isPending}
                onDelete={() => act({ action: "delete", type: "block", pageKey: orphan.pageKey, id: orphan.id })}
                onMove={(to) => act({ action: "move", type: "block", pageKey: orphan.pageKey, id: orphan.id, to })}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function OrphanRow({
  label,
  detail,
  moveLabel,
  busy,
  onDelete,
  onMove,
}: {
  label: string;
  detail: string;
  moveLabel: string;
  busy: boolean;
  onDelete: () => void;
  onMove: (to: string) => void;
}) {
  const [moving, setMoving] = useState(false);
  const [to, setTo] = useState("");
  return (
    <li>
      <span>
        <strong>{label}</strong> <small>{detail}</small>
      </span>
      {moving ? (
        <span className="live-edit-orphan-move">
          <input aria-label={moveLabel} value={to} placeholder="area.screen.element" onChange={(event) => setTo(event.target.value.trim())} />
          <Button disabled={!to || busy} onClick={() => onMove(to)}>
            Move
          </Button>
          <Button variant="ghost" onClick={() => setMoving(false)}>
            Cancel
          </Button>
        </span>
      ) : (
        <span className="live-edit-orphan-actions">
          <Button variant="outline" disabled={busy} onClick={() => setMoving(true)}>
            Move to Key
          </Button>
          <Button variant="destructive" disabled={busy} onClick={onDelete}>
            Delete
          </Button>
        </span>
      )}
    </li>
  );
}
