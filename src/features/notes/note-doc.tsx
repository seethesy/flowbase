import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { NoteDoc } from "../../../shared/notes";
import { noteSavedAt } from "../../../shared/version-history";
import { T } from "../../app/copy";
import { useResource } from "../../app/useResource";
import { ErrorText, LoadingSkeleton, UnsavedLeaveGuard } from "../../components/shared";
import { leaveUnsaved } from "../../components/shared/record-edit";
import { RichTextEditor, type RichTextControl } from "../../components/rich-text/RichTextEditor";
import { RichTextView } from "../../components/rich-text/RichTextView";
import { notesApi } from "../../services/notes";
import { useOpenNote, type OpenNote } from "./use-open-note";
import { StaleWarning, VersionHistoryButton } from "./version-history";
import "./notes.css";

// A note as every screen shows it. Whoever may change it edits it in place: it
// saves by itself (use-open-note.ts), the footer says where that stands and
// opens its History, and leaving with a change saves it first, asking only when
// the save didn't go through. Everyone else reads it.

const noteControls: readonly RichTextControl[] = ["bold", "italic", "underline", "bulletList", "orderedList", "link"];

const unsavedMessage = <T id="notes.note-body.leave">This note has unsaved changes. Leave anyway?</T>;
// Before another note takes this one's place on the same screen.
export const mayLeaveNote = async (flush: (() => Promise<boolean>) | null) => !flush || (await flush()) || leaveUnsaved(unsavedMessage);

const selectTitle = (input: HTMLInputElement | null | undefined) => {
  input?.focus();
  input?.select();
};
// A menu's Rename: the title inside `box`, ready to be typed over.
export const renameIn = (box: HTMLElement | null) => selectTitle(box?.querySelector<HTMLInputElement>("[data-note-title]"));

// The title, edited where it stands: Enter or leaving the box saves it, Escape
// puts the saved one back. `selected`: a new note's, ready to be typed over.
export function NoteTitle({ note, className, selected = false }: { note: OpenNote; className?: string; selected?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef({ draft, note });
  pending.current = { draft, note };
  useEffect(() => {
    if (selected) selectTitle(input.current);
  }, [selected]);
  const save = useCallback(async () => {
    const { draft: typed, note: open } = pending.current;
    const title = typed?.trim();
    pending.current.draft = null;
    if (title && title !== open.doc.title) {
      setError("");
      try {
        await open.rename(title);
      } catch (cause) {
        setError((cause as Error).message);
      }
    }
    setDraft((now) => (now === typed ? null : now));
  }, []);
  // A title typed just before the note goes off the screen is kept.
  useEffect(() => () => void save(), [save]);
  return (
    <>
      <input ref={input} className={className ?? "note-title"} aria-label="Note Title" data-note-title="" data-typing={draft === null ? undefined : ""} value={draft ?? note.doc.title} maxLength={200}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key !== "Escape" || draft === null) return;
          // Only the typing is dropped; what is around the note stays open.
          event.stopPropagation();
          setDraft(null);
        }} />
      <ErrorText message={error} />
    </>
  );
}

function SaveStatus({ note }: { note: OpenNote }) {
  return (
    <p className="note-doc-status muted" role="status">
      {note.state === "saving" ? <T id="notes.note-body.saving">Saving…</T>
        : note.state === "saved" ? <T id="notes.note-body.saved-at" values={{ at: noteSavedAt(note.doc.updatedAt) }}>{"Saved at {at}"}</T>
        : <T id="notes.note-body.not-saved">Couldn't save.</T>}
      {note.state === "failed" && (
        <button type="button" className="note-doc-retry" onClick={() => void note.flush()}><T id="notes.note-body.retry">Retry</T></button>
      )}
    </p>
  );
}

// The note's text and its footer.
export function NoteText({ note }: { note: OpenNote }) {
  const { doc } = note;
  const history = (
    <VersionHistoryButton note={doc} flush={note.flush} version={note.version} onRestored={note.show} onReload={note.reload} />
  );
  if (!doc.canEdit)
    return (
      <>
        <RichTextView doc={doc.content} className="note-doc-view" />
        <div className="note-doc-footer note-doc-footer--read">{history}</div>
      </>
    );
  return (
    <div className="note-doc-editor">
      {note.typed && <UnsavedLeaveGuard dirty={note.state !== "saved"} message={unsavedMessage} save={note.flush} />}
      <div className="note-doc-text"
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            void note.flush();
          }
        }}
        onFocus={() => note.onFocus(true)}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          note.onFocus(false);
          void note.flush();
        }}>
        <RichTextEditor key={note.textKey} label={doc.title} value={note.text()} onChange={note.type} controls={noteControls} />
      </div>
      <div className="note-doc-footer">
        <SaveStatus note={note} />
        {history}
      </div>
      {note.state === "stale" && <StaleWarning onReload={() => void note.reload()} onOverwrite={() => void note.overwrite()} />}
    </div>
  );
}

// A note in someone else's card (the pinned card, a Note on a page): its title
// and a link to its own page. docTitle false: the link without the title, where
// the card around it already names the note.
function NoteCardBody({ doc, onSaved, docTitle = true }: { doc: NoteDoc; onSaved: (doc: NoteDoc) => void; docTitle?: boolean }) {
  const note = useOpenNote(doc, onSaved);
  return (
    <div className="note-doc">
      <div className="note-doc-heading">
        {docTitle ? <h3>{doc.title}</h3> : <span />}
        <Link to={`/notes/${doc.id}`} className="muted tap-target"><T id="notes.note-card.open">Open</T></Link>
      </div>
      <NoteText note={note} />
    </div>
  );
}

// A Note placed in live edit, in normal mode: its notes doc (made from the
// layout's text on first read). Until it loads, or if it can't, the text the
// layout holds shows, so nothing is lost.
export function PageNote({ pageKey, itemId, fallback, className, docTitle = true }: { pageKey: string; itemId: string; fallback: string; className: string; docTitle?: boolean }) {
  const note = useResource(["notes", "source", pageKey, itemId], () => notesApi.forSource(pageKey, itemId));
  if (!note.data) return <p className={className} data-note-loading={note.error ? undefined : ""}>{fallback}</p>;
  return (
    <div className={className} data-note-id={note.data.id}>
      <NoteCardBody key={note.data.id} doc={note.data} onSaved={note.replace} docTitle={docTitle} />
    </div>
  );
}

// The Notes card on Staffing › Schedule, Marketing › Overview and Documents ›
// Overview: the pinned Company note.
export function PinnedNotesCard() {
  const pinned = useResource(["notes", "pinned"], notesApi.pinned);
  if (pinned.error) return <ErrorText message={pinned.error} />;
  if (pinned.data === undefined) return <LoadingSkeleton />;
  if (!pinned.data)
    return <p className="muted"><T id="notes.pinned-card.none">No pinned note. Pin one from a Notes tab.</T></p>;
  return <NoteCardBody key={pinned.data.id} doc={pinned.data} onSaved={pinned.replace} />;
}
