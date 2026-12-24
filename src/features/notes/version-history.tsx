import { useState, type ReactNode } from "react";
import { History } from "lucide-react";
import { sittingTime, versionTime, type VersionEntry } from "../../../shared/version-history";
import { Plural, T } from "../../app/copy";
import { LoadMore, usePagedList } from "../../app/paging";
import { queryClient } from "../../app/queryClient";
import { useResource } from "../../app/useResource";
import { Button, DetailDrawer, ErrorText, LoadingSkeleton } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { usePhone } from "../../components/shared/use-phone";
import { RichTextView } from "../../components/rich-text/RichTextView";
import type { RichTextDoc } from "../../components/rich-text/extensions";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import type { NoteDoc } from "../../../shared/notes";
import { ApiRequestError } from "../../services/core";
import { notesApi } from "../../services/notes";
import "./notes.css";

// A note's History: its saved versions grouped into sittings, newest first, 20
// a page. View shows a version read-only in a centered card; Restore (only for
// whoever may edit the note) saves it as a new save, so the text it replaces
// stays in the list. A personal note's is its author's alone, as the note is.

export type NoteHistory = {
  note: { id: string; title: string; canEdit: boolean };
  // Saves what is still typed, so the list and a restore start from it.
  flush: () => Promise<unknown>;
  // The version the screen holds, which a restore is made from.
  version: () => string;
  onRestored: (doc: NoteDoc) => void;
  // Shows the stored note after a restore someone else's save refused.
  onReload: () => Promise<void>;
};

const someone = (entry: VersionEntry) =>
  entry.actorName || (entry.actorId ? <T id="notes.history.someone">Someone</T> : <T id="notes.history.flowbase">{"{crmName}"}</T>);

// What the entry was: the note's creation, a restore, or a sitting's saves.
function Summary({ entry }: { entry: VersionEntry }) {
  if (entry.kind === "create") return <T id="notes.history.kind.create">Created the note</T>;
  if (entry.kind === "restore" && entry.restoredFrom)
    return <T id="notes.history.kind.restore" values={{ at: versionTime(entry.restoredFrom) }}>{"Restored a version from {at}"}</T>;
  return <Plural id="notes.history.save-count" count={entry.saves} one="{count} save" other="{count} saves" />;
}

// One version, read-only, as the note renders it.
function VersionView({ noteId, entry, onClose, footer }: { noteId: string; entry: VersionEntry; onClose: () => void; footer?: ReactNode }) {
  const version = useResource(["notes", "history", noteId, "version", entry.id], () => notesApi.version(noteId, entry.id));
  const content = version.data?.content as RichTextDoc | null | undefined;
  return (
    <Dialog open onClose={onClose} size="lg" className="version-view"
      title={<T id="notes.history.view.title" values={{ at: sittingTime(entry) }}>{"Version From {at}"}</T>}
      description={<T id="notes.history.view.by" values={{ name: someone(entry) }}>{"Saved by {name}"}</T>}
      actions={<>
        {footer}
        <Button variant="outline" onClick={onClose}><T id="notes.history.view.close">Close</T></Button>
      </>}>
      <ErrorText message={version.error} />
      {!version.data && !version.error && <LoadingSkeleton />}
      {version.data && (isRichTextEmpty(content)
        ? <p className="muted"><T id="notes.history.view.empty">This version was empty.</T></p>
        : <RichTextView doc={content as RichTextDoc} className="note-doc-view" />)}
    </Dialog>
  );
}

function VersionHistoryList({ note, version, onRestored, onReload }: NoteHistory) {
  const list = usePagedList(["notes", "history", note.id], (cursor) => notesApi.history(note.id, cursor));
  const [viewing, setViewing] = useState<VersionEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The restore a newer save refused, waiting for Reload or Overwrite.
  const [stale, setStale] = useState<VersionEntry | null>(null);
  // The newest version is the text the note shows now: nothing to restore.
  const current = list.data?.[0]?.id;
  const restore = async (entry: VersionEntry, force = false) => {
    setBusy(true);
    setError("");
    try {
      onRestored(await notesApi.restoreVersion(note.id, entry.id, { updatedAt: version(), ...(force && { force: true }) }));
      setStale(null);
      setViewing(null);
      list.reload();
      // Every notes list shows who changed it last.
      void queryClient.invalidateQueries({ queryKey: ["notes", "place"] });
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === "STALE") setStale(entry);
      else setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const restoreButton = (entry: VersionEntry) =>
    note.canEdit && entry.id !== current ? (
      <Button variant="outline" disabled={busy} onClick={() => void restore(entry)}>
        <T id="notes.history.restore">Restore</T>
      </Button>
    ) : null;
  if (list.error) return <ErrorText message={list.error} />;
  if (!list.data) return <LoadingSkeleton />;
  return (
    <div className="version-history">
      {stale && (
        <StaleWarning busy={busy} onOverwrite={() => void restore(stale, true)}
          onReload={() => void onReload().then(() => { setStale(null); list.reload(); })} />
      )}
      <ErrorText message={error} />
      {list.data.length ? (
        <ul className="version-history__list" aria-label="Versions">
          {list.data.map((entry) => (
            <li key={entry.id} className="version-history__entry">
              <div className="version-history__text">
                <strong>{someone(entry)}</strong>
                {entry.id === current && <span className="pill pill--success"><T id="notes.history.current">Current</T></span>}
                <small className="muted">{sittingTime(entry)} · <Summary entry={entry} /></small>
              </div>
              <div className="version-history__actions">
                <Button variant="outline" onClick={() => setViewing(entry)}><T id="notes.history.view">View</T></Button>
                {restoreButton(entry)}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted"><T id="notes.history.empty">No saved versions yet.</T></p>
      )}
      <LoadMore list={list} label={<T id="notes.history.older">Show Older Versions</T>} />
      {viewing && <VersionView noteId={note.id} entry={viewing} onClose={() => setViewing(null)} footer={restoreButton(viewing)} />}
    </div>
  );
}

// Someone else saved the note first: nothing is overwritten without a choice.
export function StaleWarning({ busy = false, onReload, onOverwrite }: { busy?: boolean; onReload: () => void; onOverwrite: () => void }) {
  return (
    <div className="note-doc-stale" role="alert">
      <p><T id="notes.note-body.stale">Someone else saved this note since you opened it.</T></p>
      <Button variant="outline" onClick={onReload}><T id="notes.note-body.reload">Reload Theirs</T></Button>
      <Button variant="destructive" disabled={busy} onClick={onOverwrite}><T id="notes.note-body.overwrite">Overwrite With Mine</T></Button>
    </div>
  );
}

// The History button of a note, in its footer or a Notes tab's row: a centered
// card, or the whole screen on a phone.
export function VersionHistoryButton(history: NoteHistory) {
  const [open, setOpen] = useState(false);
  const phone = usePhone();
  const { note } = history;
  const close = () => setOpen(false);
  const title = <T id="notes.history.title" values={{ title: note.title }}>{"History · {title}"}</T>;
  return (
    <>
      <Button variant="ghost" className="version-history__open" onClick={() => void history.flush().then(() => setOpen(true))}>
        <History size={14} aria-hidden /> <T id="notes.history.open">History</T>
      </Button>
      {open && (phone ? (
        <DetailDrawer open sheet="full" onClose={close} title={title}>
          <div className="version-history-sheet"><VersionHistoryList {...history} /></div>
        </DetailDrawer>
      ) : (
        <Dialog open onClose={close} size="md" title={title}
          actions={<Button variant="outline" onClick={close}><T id="notes.history.close">Close</T></Button>}>
          <VersionHistoryList {...history} />
        </Dialog>
      ))}
    </>
  );
}
