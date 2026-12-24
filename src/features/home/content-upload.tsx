import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image as ImageIcon, Video, X } from "lucide-react";
import { clsx } from "clsx";
import { Plural, T } from "../../app/copy";
import {
  AddField, created, FormDrawer, FormField, MissingBanner, OptionalGroup, RequiredGroup, RequiredStatus, UploadDropZone, useRequiredFields,
} from "../../components/shared";
import { confirmDialog } from "../../components/shared/dialog";
import { showToast } from "../../components/shared/toast";
import { Dropdown } from "../../components/ui/Dropdown";
import { uploadMedia } from "../../services/content";
import { ApiRequestError } from "../../services/core";
import { photosApi } from "../../services/photos";
import {
  albumIdOf,
  DUPLICATE_ALBUM,
  eventAlbumId,
  isVideoType,
  MAX_ALBUM_NAME,
  MEDIA_TYPES,
  mediaProblem,
  sameAlbumName,
  type ContentAlbum,
  type MediaProblem,
} from "../../../shared/content";
import type { FlowEvent } from "../../../shared/core-records";
import { EventPicker } from "../events/event-picker";

// Marketing › Content's forms: New album, Rename album, Upload (into an album,
// or a new album named after a chosen folder) and the album picker they share
// with Move to album.

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const isDuplicate = (cause: unknown) => cause instanceof ApiRequestError && cause.code === DUPLICATE_ALBUM;
const accept = MEDIA_TYPES.join(",");
const nameTaken = <T id="content.new-album.name-taken">An album with that name already exists.</T>;

// Files as they were chosen or dropped; `folder` is the folder they came in.
export type PickedFiles = { files: File[]; folder?: string };

export type MadeAlbum = { id: string; name: string };

// The picker's choice that stands for an album not made yet.
const NEW_FROM_FOLDER = "new";

// The album choices for uploads and moves: General, the event albums and the
// other albums, or any other event through the picker. With `folder`, first a
// new album of that name.
export function AlbumChoice({ albums, value, onChange, folder, disabled }: {
  albums: ContentAlbum[]; value: string; onChange: (album: string) => void; folder?: string; disabled?: boolean;
}) {
  const [other, setOther] = useState(false);
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const listed = value === NEW_FROM_FOLDER || albums.some((album) => album.id === value);
  const picksEvent = (other && value !== NEW_FROM_FOLDER) || !listed;
  return (
    <>
      <FormField label={<T id="content.upload.album">Album</T>}>
        <Dropdown aria-label="Album" disabled={disabled} value={picksEvent ? "other" : value}
          onValueChange={(next) => {
            if (next === "other") { setOther(true); if (event) onChange(eventAlbumId(event.id)); }
            else { setOther(false); onChange(next); }
          }}>
          {folder !== undefined && <option value={NEW_FROM_FOLDER}>{`New album from folder: ${folder}`}</option>}
          {albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}
          <option value="other">Another event…</option>
        </Dropdown>
      </FormField>
      {picksEvent && !disabled && (
        <EventPicker value={event} onChange={(next) => { setEvent(next); if (next) onChange(eventAlbumId(next.id)); }} />
      )}
    </>
  );
}

type UploadRow = {
  key: number;
  file: File;
  state: "waiting" | "uploading" | "done" | "failed";
  percent: number;
  reason?: MediaProblem | string;
};

let nextKey = 0;
// The rows for some chosen files. A folder's other files are only counted: it
// holds what it holds, where a file chosen by hand is told why it can't go.
function rowsOf({ files, folder }: PickedFiles): { rows: UploadRow[]; skipped: number } {
  const rows: UploadRow[] = [];
  let skipped = 0;
  for (const file of files) {
    const problem = mediaProblem(file);
    if (folder !== undefined && problem === "type") skipped += 1;
    else rows.push({ key: ++nextKey, file, state: problem ? "failed" : "waiting", percent: 0, reason: problem });
  }
  return { rows, skipped };
}

function RowState({ row }: { row: UploadRow }) {
  if (row.state === "waiting") return <T id="content.upload.state-queued">Waiting</T>;
  if (row.state === "uploading") return <T id="content.upload.state-percent" values={{ percent: row.percent }}>{"Uploading… {percent}%"}</T>;
  if (row.state === "done") return <T id="content.upload.state-done">Done</T>;
  if (row.reason === "size") return <T id="content.upload.too-large">Over 200 MB</T>;
  if (row.reason === "type") return <T id="content.upload.wrong-type">Not a photo or video</T>;
  return row.reason || <T id="content.upload.state-failed">Failed</T>;
}

const stopUploading = () => confirmDialog({
  title: <T id="content.upload.stop.title">Stop uploading?</T>,
  body: <T id="content.upload.stop.body">Files that are done stay in the album. The others are not uploaded.</T>,
  confirmLabel: <T id="content.upload.stop.confirm">Stop uploading</T>,
  cancelLabel: <T id="content.upload.stop.keep">Keep uploading</T>,
  tone: "danger",
});

// Upload: the album, the files and each one's progress. A failed file keeps its
// reason and Retry failed sends only those again. `start` uploads at once (New
// album with files in it).
export function ContentUpload({ albums, album: startAlbum, picked, start, onClose, onSaved }: {
  albums: ContentAlbum[]; album: string; picked: PickedFiles[]; start?: MadeAlbum; onClose: () => void; onSaved: () => void;
}) {
  const [initial] = useState(() => {
    const parts = picked.map(rowsOf);
    return {
      rows: parts.flatMap((part) => part.rows),
      skipped: parts.reduce((sum, part) => sum + part.skipped, 0),
      folder: start ? undefined : picked.findLast((entry) => entry.folder !== undefined)?.folder,
    };
  });
  const [rows, setRows] = useState(initial.rows);
  const [skipped, setSkipped] = useState(initial.skipped);
  const [folder, setFolder] = useState(initial.folder);
  const [album, setAlbum] = useState(initial.folder === undefined ? start?.id ?? startAlbum : NEW_FROM_FOLDER);
  // The album just made, which the page's list may not have yet.
  const [made, setMade] = useState(start ?? null);
  const [albumError, setAlbumError] = useState<ReactNode>(null);
  const [error, setError] = useState<ReactNode>("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const running = useRef<AbortController | null>(null);

  const done = rows.filter((row) => row.state === "done").length;
  const waiting = rows.some((row) => row.state === "waiting");
  const failed = rows.filter((row) => row.state === "failed").length;
  const retrying = tried && !waiting && failed > 0;

  const add = (next: PickedFiles) => {
    const added = rowsOf(next);
    setRows((now) => [...now, ...added.rows]);
    setSkipped((now) => now + added.skipped);
    setError(next.folder !== undefined && !added.rows.length ? <T id="content.upload.empty-folder">That folder has no photos or videos.</T> : "");
    // Once files are in an album the rest go there too.
    if (next.folder !== undefined && added.rows.length && !tried) {
      setFolder(next.folder);
      setAlbum(NEW_FROM_FOLDER);
      setAlbumError(null);
    }
  };

  const submit = async () => {
    if (busy) return;
    const queue = rows.filter((row) => row.state === "waiting" || (retrying && row.state === "failed"));
    if (!queue.length) {
      setError(<T id="content.upload.none">Choose at least one photo or video.</T>);
      return;
    }
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setError("");
    setAlbumError(null);
    const change = (key: number, next: Partial<UploadRow>) => setRows((now) => now.map((row) => (row.key === key ? { ...row, ...next } : row)));
    try {
      let target = album;
      let name: ReactNode = albums.find((entry) => entry.id === album)?.name ?? made?.name;
      if (album === NEW_FROM_FOLDER) {
        try {
          const folderAlbum = await photosApi.createFolder((folder ?? "").slice(0, MAX_ALBUM_NAME).trim());
          target = albumIdOf({ kind: "folder", id: folderAlbum.id });
          name = folderAlbum.name;
          setMade({ id: target, name: folderAlbum.name });
          setAlbum(target);
          onSaved();
        } catch (cause) {
          if (isDuplicate(cause)) setAlbumError(nameTaken);
          else setError(message(cause));
          return;
        }
      }
      setTried(true);
      let problems = rows.filter((row) => row.state === "failed" && !queue.includes(row)).length;
      for (const row of queue) {
        if (controller.signal.aborted) return;
        const problem = mediaProblem(row.file);
        if (problem) {
          problems += 1;
          change(row.key, { state: "failed", reason: problem });
          continue;
        }
        change(row.key, { state: "uploading", percent: 0, reason: undefined });
        try {
          await uploadMedia(row.file, target, { signal: controller.signal, onPercent: (percent) => change(row.key, { percent }) });
          change(row.key, { state: "done" });
        } catch (cause) {
          if (controller.signal.aborted) return;
          problems += 1;
          change(row.key, { state: "failed", reason: message(cause) });
        }
      }
      if (problems) {
        setError(<Plural id="content.upload.failed" count={problems} one="{count} file couldn't be uploaded." other="{count} files couldn't be uploaded." />);
        return;
      }
      showToast({
        lead: <Plural id="content.upload.uploaded" count={rows.length} one="{count} file uploaded" other="{count} files uploaded" />,
        text: <>{name}{skipped > 0 && <>{name && " · "}<Skipped count={skipped} /></>}</>,
        check: true,
      });
      onClose();
    } finally {
      running.current = null;
      setBusy(false);
      onSaved();
    }
  };

  const startNow = Boolean(start);
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    // On the next tick, so a mount React undoes at once starts nothing.
    const timer = startNow ? window.setTimeout(() => void submitRef.current(), 0) : undefined;
    return () => {
      window.clearTimeout(timer);
      running.current?.abort();
    };
  }, [startNow]);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const close = async () => {
    if (running.current && !(await stopUploading())) return;
    onClose();
  };
  const choices: ContentAlbum[] = made && !albums.some((entry) => entry.id === made.id)
    ? [...albums, { id: made.id, kind: "folder", name: made.name, eventId: null, date: null, count: 0, videoCount: 0, readyCount: 0, postedCount: 0, cover: null }]
    : albums;

  return (
    <FormDrawer onClose={() => void close()} onSubmit={submit} error={error} saving={busy} saveDisabled={tried && !waiting && failed === 0} unsaved={!busy && waiting}
      title={<T id="content.upload.title">Upload photos and videos</T>}
      description={<T id="content.upload.description">JPEG, PNG, WebP, HEIC, MP4, MOV or WebM, up to 200 MB each. Originals are kept at full size.</T>}
      footerNote={
        <span className="content-upload__summary" role="status">
          {rows.length > 0 && <><T id="content.upload.progress" values={{ done, total: rows.length }}>{"{done} of {total} uploaded"}</T>{" · "}</>}
          {skipped > 0 && <><Skipped count={skipped} />{" · "}</>}
          <T id="content.upload.start-new">new files start as New</T>
        </span>
      }
      saveLabel={retrying ? <T id="content.upload.retry">Retry failed</T> : <T id="content.upload.upload">Upload</T>}
      cancelLabel={tried ? <T id="content.upload.close">Close</T> : <T id="content.upload.cancel">Cancel</T>}>
      <div>
        <AlbumChoice albums={choices} value={album} folder={made ? undefined : folder} disabled={busy || tried}
          onChange={(next) => { setAlbum(next); setAlbumError(null); }} />
        {albumError && <p className="add-field__error" role="alert">{albumError}</p>}
      </div>
      <UploadDropZone label="Photos and videos" multiple accept={accept} disabled={busy}
        prompt={<T id="content.upload.choose">Choose or drop photos and videos</T>}
        onFiles={(files) => add({ files })} onFolder={({ name, files }) => add({ files, folder: name })} />
      {rows.length > 0 && (
        <ul className="content-upload__files" aria-label="Files to upload">
          {rows.map((row) => (
            <li key={row.key} data-state={row.state}>
              {isVideoType(row.file.type) ? <Video size={16} aria-hidden /> : <ImageIcon size={16} aria-hidden />}
              <span className="content-upload__name">{row.file.name}</span>
              <span className={clsx("content-upload__state", row.state === "done" && "pill pill--success", row.state === "failed" && "pill pill--error")}><RowState row={row} /></span>
              {!busy && row.state !== "done" && (
                <button type="button" className="content-upload__remove" aria-label={`Remove ${row.file.name}`}
                  onClick={() => { setError(""); setRows((now) => now.filter((entry) => entry.key !== row.key)); }}><X size={12} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
    </FormDrawer>
  );
}

function Skipped({ count }: { count: number }) {
  return <Plural id="content.upload.skipped" count={count} one="{count} other file skipped" other="{count} other files skipped" />;
}

// New album: its name, and photos and videos to put in it right away. An album
// made here belongs to no event; an event has its own.
export function NewAlbumForm({ albums, onClose, onCreated }: {
  albums: ContentAlbum[]; onClose: () => void; onCreated: (album: MadeAlbum, picked: PickedFiles[]) => void;
}) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<PickedFiles[]>([]);
  const [taken, setTaken] = useState(false);
  const [error, setError] = useState("");
  const required = useRequiredFields({ name: Boolean(name.trim()) });
  const nameMissing = required.shows("name");
  const count = picked.reduce((sum, entry) => sum + rowsOf(entry).rows.length, 0);
  const focusName = () => document.getElementById("new-album-name")?.focus();
  const refuse = () => { setTaken(true); focusName(); };
  const save = async () => {
    if (!required.attempt()) return focusName();
    if (albums.some((album) => sameAlbumName(album.name, name))) return refuse();
    setError("");
    try {
      const folder = await photosApi.createFolder(name.trim());
      const id = albumIdOf({ kind: "folder", id: folder.id });
      return created({
        lead: <T id="content.new-album.created">Album created</T>,
        name: folder.name,
        id,
        // With files the upload form is what comes next, and says what was added.
        quiet: count > 0,
        done: () => onCreated({ id, name: folder.name }, count > 0 ? picked : []),
      });
    } catch (cause) {
      if (isDuplicate(cause)) refuse();
      else setError(message(cause));
    }
  };
  return (
    <FormDrawer add onClose={onClose} onSubmit={save} error={error} unsaved={picked.length > 0}
      title={<T id="content.new-album.title">New album</T>}
      footerNote={<RequiredStatus missing={required.missing.length} tried={required.tried} />}
      saveLabel={<T id="content.new-album.create">Create album</T>} cancelLabel={<T id="content.new-album.cancel">Cancel</T>}>
      <RequiredGroup>
        <AddField label={<T id="content.new-album.name">Album name</T>} htmlFor="new-album-name" required errorId="new-album-name-error"
          error={nameMissing ? <T id="content.new-album.name-missing">Enter a name for the album.</T> : taken ? nameTaken : undefined}>
          <input id="new-album-name" value={name} maxLength={MAX_ALBUM_NAME} autoFocus aria-required="true"
            onChange={(event) => { setName(event.target.value); setTaken(false); }}
            aria-invalid={nameMissing || taken || undefined} aria-describedby={nameMissing || taken ? "new-album-name-error" : undefined} />
        </AddField>
      </RequiredGroup>
      {required.tried && <MissingBanner count={required.missing.length}>
        <T id="content.new-album.banner">Fill in Album name to create the album.</T>
      </MissingBanner>}
      <OptionalGroup>
        <AddField label={<T id="content.new-album.files">Photos and videos</T>}>
          <UploadDropZone label="Photos and videos" multiple accept={accept}
            prompt={<T id="content.upload.choose">Choose or drop photos and videos</T>}
            onFiles={(files) => files.length > 0 && setPicked((now) => [...now, { files }])}
            onFolder={({ name: folder, files }) => {
              setPicked((now) => [...now, { files, folder }]);
              if (!name.trim()) setName(folder.slice(0, MAX_ALBUM_NAME));
            }} />
          {picked.length > 0 && (
            <p className="content-upload__chosen" role="status">
              <span><Plural id="content.new-album.chosen" count={count} one="{count} file to upload" other="{count} files to upload" /></span>
              <button type="button" className="content-upload__remove" aria-label="Remove the chosen files" onClick={() => setPicked([])}><X size={12} /></button>
            </p>
          )}
        </AddField>
      </OptionalGroup>
    </FormDrawer>
  );
}

// Rename album (an album of no event; an event's follows the event's name).
export function RenameAlbumForm({ album, folderId, albums, onClose, onSaved }: {
  album: ContentAlbum; folderId: string; albums: ContentAlbum[]; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(album.name);
  const [problem, setProblem] = useState<ReactNode>(null);
  const [error, setError] = useState("");
  const save = async () => {
    if (!name.trim()) return setProblem(<T id="content.new-album.name-missing">Enter a name for the album.</T>);
    if (albums.some((other) => other.id !== album.id && sameAlbumName(other.name, name))) return setProblem(nameTaken);
    setError("");
    try {
      await photosApi.renameFolder(folderId, name.trim());
      onSaved();
      onClose();
    } catch (cause) {
      if (isDuplicate(cause)) setProblem(nameTaken);
      else setError(message(cause));
    }
  };
  return (
    <FormDrawer onClose={onClose} onSubmit={save} error={error}
      title={<T id="content.rename-album.title">Rename album</T>}
      saveLabel={<T id="content.rename-album.save">Save name</T>} cancelLabel={<T id="content.rename-album.cancel">Cancel</T>}>
      <AddField label={<T id="content.new-album.name">Album name</T>} htmlFor="rename-album-name" errorId="rename-album-name-error" error={problem}>
        <input id="rename-album-name" value={name} maxLength={MAX_ALBUM_NAME} autoFocus
          onChange={(event) => { setName(event.target.value); setProblem(null); }}
          aria-invalid={problem ? true : undefined} aria-describedby={problem ? "rename-album-name-error" : undefined} />
      </AddField>
    </FormDrawer>
  );
}
