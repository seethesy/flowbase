import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { NoteDoc } from "../../../shared/notes";
import { formatBusinessDateTime } from "../../../shared/time";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { queryClient } from "../../app/queryClient";
import { Button, ErrorText, LoadingSkeleton, UnsavedLeaveGuard } from "../../components/shared";
import { RichTextEditor } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import type { RichTextDoc } from "../../components/rich-text/extensions";
import { ApiRequestError } from "../../services/core";
import { notesApi } from "../../services/notes";
import { VersionHistoryButton, type VersionHistorySource } from "./version-history";

// A notes doc as a page shows it. Someone the doc's edit roles let
// edit changes it in place: it saves every minute while changed, when the
// editor loses focus, and at once on Ctrl+S / Cmd+S (without the browser's
// save dialog). "Saved at …" or "Unsaved changes" says where it stands, and
// leaving with unsaved changes asks first. A save from an older version than
// the stored one is refused, and the person chooses Reload or Overwrite.
// Everyone else sees it read-only.

export const AUTOSAVE_MS = 60_000;

// A note's History. `current` reads the version the screen holds
// at the moment of the restore, so a save made just before (leaving the
// editor saves) isn't mistaken for someone else's.
export function noteHistorySource(id: string, current: () => { updatedAt: string }, onRestored: (doc: NoteDoc) => void, onReload: () => void): VersionHistorySource {
  return {
    what: "note",
    queryKey: ["notes", "history", id],
    load: (cursor) => notesApi.history(id, cursor),
    loadVersion: (versionId) => notesApi.version(id, versionId),
    restore: async (entry, force) => {
      const saved = await notesApi.restoreVersion(id, entry.id, { updatedAt: current().updatedAt, ...(force && { force: true }) });
      onRestored(saved);
      // Every Notes screen shows who edited it last.
      void queryClient.invalidateQueries({ queryKey: ["notes"] });
    },
    stale: "choice",
    onReload,
  };
}

export function NoteBody({ doc, onSaved, label, history = true }: {
  doc: NoteDoc;
  onSaved: (doc: NoteDoc) => void;
  label?: string;
  // A History button under the note; off where the page lists the
  // history itself (the note's own page).
  history?: boolean;
}) {
  const [draft, setDraft] = useState<RichTextDoc | null>(null);
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // Remounts the editor with the stored text after a reload.
  const [editorKey, setEditorKey] = useState(0);
  const latest = useRef({ doc, draft, saving, stale });
  latest.current = { doc, draft, saving, stale };
  const dirty = draft !== null;

  const save = useCallback(async (force = false) => {
    const { doc: current, draft: pending, saving: busy, stale: refused } = latest.current;
    if (!pending || busy || (refused && !force)) return;
    setSaving(true);
    setError("");
    try {
      const saved = await notesApi.save(current.id, { content: pending, updatedAt: current.updatedAt, ...(force && { force: true }) });
      // Keep typing that happened during the save.
      setDraft((now) => (now === pending ? null : now));
      setStale(false);
      setSavedAt(saved.updatedAt);
      onSaved(saved);
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === "STALE") setStale(true);
      else setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  }, [onSaved]);

  // The timer starts when the note becomes dirty and isn't reset by
  // re-renders (a refetch or live update elsewhere on the page), so a change
  // is saved a minute later at most.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setInterval(() => void saveRef.current(), AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [dirty]);

  const reload = async () => {
    const fresh = await notesApi.get(doc.id);
    setDraft(null);
    setStale(false);
    onSaved(fresh);
    setEditorKey((key) => key + 1);
  };

  const historyButton = history && (
    <VersionHistoryButton title={doc.title} canRestore={doc.canEdit}
      source={noteHistorySource(doc.id, () => latest.current.doc, (restored) => {
        setDraft(null);
        setStale(false);
        setSavedAt(restored.updatedAt);
        onSaved(restored);
        setEditorKey((key) => key + 1);
      }, () => void reload())} />
  );

  if (!doc.canEdit)
    return (
      <>
        <RichTextView doc={doc.content} className="note-doc-view" />
        {historyButton && <div className="note-doc-footer">{historyButton}</div>}
      </>
    );
  return (
    <div
      className="note-doc-editor"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void save();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) void save();
      }}
    >
      {dirty && <UnsavedLeaveGuard dirty message="This note has unsaved changes. Leave anyway?" />}
      <RichTextEditor key={editorKey} label={label ?? doc.title} value={doc.content} onChange={setDraft} />
      <div className="note-doc-footer">
        <p className="note-doc-status muted" role="status">
          {saving ? (
            <T id="notes.note-body.saving">Saving…</T>
          ) : dirty ? (
            <T id="notes.note-body.unsaved">Unsaved changes</T>
          ) : (
            <T id="notes.note-body.saved-at" values={{ at: formatBusinessDateTime(savedAt ?? doc.updatedAt) }}>{"Saved at {at}"}</T>
          )}
        </p>
        {historyButton}
      </div>
      {stale && (
        <div className="note-doc-stale" role="alert">
          <p><T id="notes.note-body.stale">Someone else saved this note since you opened it.</T></p>
          <Button variant="outline" onClick={() => void reload()}><T id="notes.note-body.reload">Reload theirs</T></Button>
          <Button variant="destructive" onClick={() => void save(true)}><T id="notes.note-body.overwrite">Overwrite with mine</T></Button>
        </div>
      )}
      <ErrorText message={error} />
    </div>
  );
}

// A doc with its title and a link to its full page. docTitle false:
// the link without the title, where the card around it already names the note.
export function NoteCardBody({ doc, onSaved, showTitle = true, docTitle = true }: { doc: NoteDoc; onSaved: (doc: NoteDoc) => void; showTitle?: boolean; docTitle?: boolean }) {
  return (
    <div className="note-doc">
      {showTitle && (
        <div className="note-doc-heading">
          {docTitle ? <h3>{doc.title}</h3> : <span />}
          <Link to={`/notes/${doc.id}`} className="muted"><T id="notes.note-card.open">Open</T></Link>
        </div>
      )}
      <NoteBody doc={doc} onSaved={onSaved} />
    </div>
  );
}

// A Note placed in live edit, in normal mode: its notes doc (made from the
// layout's text on first read). Until it loads, or if it can't, the text the
// layout holds shows, so nothing is lost.
export function PageNote({ pageKey, itemId, fallback, className, docTitle = true }: { pageKey: string; itemId: string; fallback: string; className: string; docTitle?: boolean }) {
  const note = useResource(["notes", "source", pageKey, itemId], () => notesApi.forSource(pageKey, itemId));
  if (!note.data) return <p className={className}>{fallback}</p>;
  return (
    <div className={className} data-note-id={note.data.id}>
      <NoteCardBody doc={note.data} onSaved={note.replace} docTitle={docTitle} />
    </div>
  );
}

// The Notes card: the pinned doc, on Staffing › Schedule,
// Marketing › Overview and Documents › Overview.
export function PinnedNotesCard() {
  const pinned = useResource(["notes", "pinned"], notesApi.pinned);
  if (pinned.error) return <ErrorText message={pinned.error} />;
  if (pinned.data === undefined) return <LoadingSkeleton />;
  if (!pinned.data)
    return <p className="muted"><T id="notes.pinned-card.none">No pinned note. Pin one from a Notes tab.</T></p>;
  return <NoteCardBody doc={pinned.data} onSaved={pinned.replace} />;
}
