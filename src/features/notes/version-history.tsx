import { useState, type ReactNode } from "react";
import type { QueryKey } from "@tanstack/react-query";
import { History } from "lucide-react";
import { formatBusinessDateTime } from "../../../shared/time";
import { sittingTime, type VersionContent, type VersionEntry } from "../../../shared/version-history";
import { T } from "../../app/copy";
import { LoadMore, usePagedList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { Button, ErrorText, LoadingSkeleton } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { RichTextView } from "../../components/rich-text/RichTextView";
import type { RichTextDoc } from "../../components/rich-text/extensions";
import { isRichTextEmpty } from "../../../shared/rich-text-plain";
import { ApiRequestError } from "../../services/core";
import type { Page } from "../../services/core";

// Version history of a note or an event's notes: saved
// versions grouped into sittings, newest first, 20 a page. View shows a
// version read-only in a centered card; Restore (edit roles only) saves it as a
// new save, so the text it replaces stays in the list.

export type VersionHistorySource = {
  // "note": a notes doc's body with its renames, pins and deletes; "event":
  // an event's notes.
  what: "note" | "event";
  queryKey: QueryKey;
  load: (cursor?: string) => Promise<Page<VersionEntry>>;
  loadVersion: (versionId: string) => Promise<VersionContent>;
  // Only for people who may edit; resolves once saved. `force` saves over a
  // newer save (the note's Overwrite with mine).
  restore?: (entry: VersionEntry, force: boolean) => Promise<void>;
  // A restore refused because someone saved meanwhile: "choice" offers Reload
  // theirs / Overwrite with mine (a note), "reload" loads the current version
  // and says so (the event page's own handling).
  stale: "choice" | "reload";
  onReload: () => void;
};

const someone = (entry: VersionEntry) =>
  entry.actorName || (entry.actorId ? <T id="notes.history.someone">Someone</T> : <T id="notes.history.flowbase">Flowbase</T>);

function Summary({ entry, what }: { entry: VersionEntry; what: VersionHistorySource["what"] }) {
  switch (entry.kind) {
    case "create":
      return what === "event" ? <T id="notes.history.kind.create-event">Added with the event</T> : <T id="notes.history.kind.create">Created the note</T>;
    case "edit":
      return what === "event" ? <T id="notes.history.kind.edit-event">Edited the notes</T> : <T id="notes.history.kind.edit">Edited the body</T>;
    case "restore":
      return entry.restoredFrom
        ? <T id="notes.history.kind.restore" values={{ at: formatBusinessDateTime(entry.restoredFrom) }}>{"Restored a version from {at}"}</T>
        : <T id="notes.history.kind.restore-any">Restored a version</T>;
    case "rename":
      return <T id="notes.history.kind.rename" values={{ title: entry.title ?? "" }}>{"Renamed to {title}"}</T>;
    case "pin":
      return <T id="notes.history.kind.pin">Pinned</T>;
    case "unpin":
      return <T id="notes.history.kind.unpin">Unpinned</T>;
    case "archive":
      return <T id="notes.history.kind.archive">Deleted</T>;
    case "unarchive":
      return <T id="notes.history.kind.unarchive">Brought back from Deleted</T>;
    case "access":
      return <T id="notes.history.kind.access">Changed who can edit</T>;
    default:
      return <T id="notes.history.kind.change">Changed the note's settings</T>;
  }
}

// One version, read-only, as the note or card renders it.
function VersionView({ source, entry, onClose, footer }: { source: VersionHistorySource; entry: VersionEntry; onClose: () => void; footer?: ReactNode }) {
  const version = useResource([...source.queryKey, "version", entry.id], () => source.loadVersion(entry.id));
  const content = version.data?.content as RichTextDoc | null | undefined;
  return (
    <Dialog open onClose={onClose} size="lg" className="version-view"
      title={<T id="notes.history.view.title" values={{ at: sittingTime(entry) }}>{"Version from {at}"}</T>}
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

export function VersionHistoryList({ source, canRestore }: { source: VersionHistorySource; canRestore: boolean }) {
  const list = usePagedList(source.queryKey, source.load);
  const [viewing, setViewing] = useState<VersionEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The restore a newer save refused, waiting for Reload or Overwrite.
  const [stale, setStale] = useState<VersionEntry | null>(null);
  // The newest version is the text the note shows now: nothing to restore.
  const current = list.data?.find((entry) => entry.hasVersion)?.id;
  const restore = async (entry: VersionEntry, force = false) => {
    if (!source.restore) return;
    setBusy(true);
    setError("");
    try {
      await source.restore(entry, force);
      setStale(null);
      setViewing(null);
      list.reload();
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.code === "STALE") {
        if (source.stale === "choice") setStale(entry);
        else {
          source.onReload();
          list.reload();
          setError("This event changed since you opened it, so the version wasn't restored. The page now shows the current version: restore it again if you still want it.");
        }
      } else setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const restoreButton = (entry: VersionEntry) =>
    canRestore && source.restore && entry.hasVersion && entry.id !== current ? (
      <Button variant="outline" disabled={busy} onClick={() => void restore(entry)}>
        <T id="notes.history.restore">Restore</T>
      </Button>
    ) : null;
  if (list.error) return <ErrorText message={list.error} />;
  if (!list.data) return <LoadingSkeleton />;
  return (
    <div className="version-history">
      {stale && (
        <div className="note-doc-stale" role="alert">
          <p><T id="notes.note-body.stale">Someone else saved this note since you opened it.</T></p>
          <Button variant="outline" onClick={() => { setStale(null); source.onReload(); list.reload(); }}>
            <T id="notes.note-body.reload">Reload theirs</T>
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void restore(stale, true)}>
            <T id="notes.note-body.overwrite">Overwrite with mine</T>
          </Button>
        </div>
      )}
      <ErrorText message={error} />
      {list.data.length ? (
        <ul className="version-history__list" aria-label="Versions">
          {list.data.map((entry) => (
            <li key={entry.id} className="version-history__entry">
              <div className="version-history__text">
                <strong><Summary entry={entry} what={source.what} /></strong>
                {entry.id === current && <span className="status-pill"><T id="notes.history.current">Current</T></span>}
                <small className="muted">
                  {someone(entry)} · {sittingTime(entry)}
                  {entry.saves > 1 && <T id="notes.history.saves" values={{ count: entry.saves }}>{" · {count} saves"}</T>}
                </small>
              </div>
              {entry.hasVersion && (
                <div className="version-history__actions">
                  <Button variant="ghost" onClick={() => setViewing(entry)}><T id="notes.history.view">View</T></Button>
                  {restoreButton(entry)}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted"><T id="notes.history.empty">No saved versions yet.</T></p>
      )}
      <LoadMore list={list} label={<T id="notes.history.older">Show older versions</T>} />
      {viewing && <VersionView source={source} entry={viewing} onClose={() => setViewing(null)} footer={restoreButton(viewing)} />}
    </div>
  );
}

// A History button that opens the list in a centered card (a Note on a page,
// the pinned Notes card, a Notes tab row, the event Notes card).
export function VersionHistoryButton({ source, canRestore, title, label = <T id="notes.history.open">History</T> }: {
  source: VersionHistorySource;
  canRestore: boolean;
  title: ReactNode;
  label?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" className="version-history__open" onClick={() => setOpen(true)}>
        <History size={14} aria-hidden /> {label}
      </Button>
      {open && (
        <Dialog open onClose={() => setOpen(false)} size="md"
          title={<T id="notes.history.title" values={{ title }}>{"History: {title}"}</T>}
          actions={<Button variant="outline" onClick={() => setOpen(false)}><T id="notes.history.close">Close</T></Button>}>
          <VersionHistoryList source={source} canRestore={canRestore} />
        </Dialog>
      )}
    </>
  );
}
