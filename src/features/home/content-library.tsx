import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { Link, useSearchParams } from "react-router-dom";
import { clsx } from "clsx";
import { CheckCircle2, ChevronLeft, ChevronRight, Download, FolderInput, Image as ImageIcon, Play, Plus, Send, Trash2, Undo2, X } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { Button, EmptyState, ErrorText, FilterBar, FormDrawer, FormField, LoadingSkeleton, PageHeader, UploadDropZone } from "../../components/shared";
import { Dialog } from "../../components/shared/dialog";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { contentApi, downloadOriginal, uploadMedia } from "../../services/content";
import {
  checkMediaFile,
  albumStatusCount,
  contentStatusFilters,
  contentStatusLabels,
  eventAlbumId,
  filterByStatus,
  formatSeconds,
  GENERAL_ALBUM,
  MEDIA_TYPES,
  type ContentAlbum,
  type ContentItem,
  type ContentStatus,
} from "../../../shared/content";
import { formatBusinessDate } from "../../../shared/time";
import type { FlowEvent } from "../../../shared/core-records";
import { EventPicker } from "../events/event-picker";
import { AreaNotesCard } from "./heading-overview";
import { CanvaDesignsCard } from "./marketing-cards";
import "./content-library.css";

// Marketing › Content (FLOW-789): the content library. One card per album
// (General first, then event albums newest first, then folders); inside an
// album a grid of photos and videos with a status badge, multi-select with a
// bar (status, move, download), a lightbox that plays videos and downloads the
// original, and upload by drag and drop or button. Everyone signed in opens
// it; only marketing.write sets statuses, moves and deletes.

const UNDO_MS = 10_000;
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;
const statusTone: Record<ContentStatus, string> = { new: "pill--warning", ready_to_post: "pill--success", posted: "pill--info" };

function StatusPill({ status }: { status: ContentStatus }) {
  return (
    <span className={clsx("pill content-status", statusTone[status])} data-status={status}>
      {status === "new" ? <T id="content.status.new">New</T>
        : status === "ready_to_post" ? <T id="content.status.ready">Ready to post</T>
        : <T id="content.status.posted">Posted</T>}
    </span>
  );
}

const albumLabel = (album: ContentAlbum) => album.name;

export function ContentLibraryPage() {
  const { can } = usePermissions();
  const canManage = can("marketing.write");
  const canReadMarketing = can("marketing.read");
  const [params, setParams] = useSearchParams();
  const albumId = params.get("album") ?? "";
  const statusParam = params.get("status") ?? "";
  const status: ContentStatus | "" = (contentStatusFilters as readonly string[]).includes(statusParam) ? (statusParam as ContentStatus) : "";
  const albums = useResource(["content-albums"], () => contentApi.albums());
  const items = useResource(["content-items", albumId], () => contentApi.items(albumId), {
    enabled: Boolean(albumId),
    expiresAt: (list) => list.find((item) => item.urlsExpireAt)?.urlsExpireAt ?? undefined,
  });
  const album = albums.data?.find((entry) => entry.id === albumId);
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [undo, setUndo] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Files dropped on the album open the upload form with them listed.
  const [pendingFiles, setPendingFiles] = useState<File[] | null>(null);
  const lastPicked = useRef<string | null>(null);

  const shown = useMemo(() => filterByStatus(items.data ?? [], status), [items.data, status]);
  const picked = selected.filter((id) => shown.some((item) => item.id === id));
  const index = shown.findIndex((item) => item.id === openId);
  const current = index >= 0 ? shown[index] : undefined;
  const reload = () => {
    items.reload();
    albums.reload();
  };

  useEffect(() => {
    setSelected([]);
    lastPicked.current = null;
  }, [albumId]);
  useEffect(() => {
    if (pendingFiles) setUploadOpen(true);
  }, [pendingFiles]);
  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };
  const mark = (ids: string[], next: ContentStatus) =>
    run(async () => {
      await contentApi.setStatus({ ids, status: next });
      reload();
    });
  const move = (ids: string[], target: string) =>
    run(async () => {
      await contentApi.move({ ids, album: target });
      setMoving(false);
      setSelected([]);
      setOpenId(null);
      reload();
    });
  const download = (list: ContentItem[]) =>
    run(async () => {
      for (const item of list) if (item.urls) await downloadOriginal(item.urls.original, item.fileName);
    });
  const remove = (ids: string[]) =>
    run(async () => {
      const done: string[] = [];
      try {
        for (const id of ids) {
          await contentApi.archive(id);
          done.push(id);
        }
      } finally {
        if (done.length) {
          setSelected((now) => now.filter((id) => !done.includes(id)));
          setOpenId(null);
          setUndo(done);
          reload();
        }
      }
    });
  const restore = (ids: string[]) =>
    run(async () => {
      setUndo(null);
      for (const id of ids) await contentApi.restore(id);
      reload();
    });
  // A click toggles one item; shift-click selects the range from the last one.
  const toggle = (id: string, event?: MouseEvent) => {
    const from = lastPicked.current;
    lastPicked.current = id;
    if (event?.shiftKey && from && from !== id) {
      const a = shown.findIndex((item) => item.id === from);
      const b = shown.findIndex((item) => item.id === id);
      if (a >= 0 && b >= 0) {
        const range = shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id);
        setSelected((now) => [...new Set([...now, ...range])]);
        return;
      }
    }
    setSelected((now) => (now.includes(id) ? now.filter((entry) => entry !== id) : [...now, id]));
  };
  const step = (by: 1 | -1) => {
    if (shown.length) setOpenId(shown[(index + by + shown.length) % shown.length].id);
  };
  // Arrow keys move between items while the lightbox is open. On the window,
  // not the dialog: a button that turns disabled while busy (Download, Mark)
  // drops focus to the body, and the keys must keep working.
  useEffect(() => {
    if (!current || moving) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest("input, textarea, video, [role='combobox'], [role='listbox']")) return;
      if (event.key === "ArrowRight") { event.preventDefault(); step(1); }
      else if (event.key === "ArrowLeft") { event.preventDefault(); step(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const title = album ? albumLabel(album) : <T id="content.page.title">Content</T>;
  const inAlbum = Boolean(albumId);
  const total = inAlbum ? shown.length : (albums.data ?? []).reduce((sum, entry) => sum + entry.count, 0);

  const filters = (
    <FilterBar>
      <LayoutItem id="content.status" name="Status filters">
        <div className="content-status-filters" role="group" aria-label="Status">
          <button type="button" className={clsx("pill content-filter", !status && "is-on")} aria-pressed={!status} onClick={() => setParam("status", "")}>
            <T id="content.filter.all">All</T>
          </button>
          {/* FLOW-851: where Marketing › Overview's "Content to review" card opens. */}
          <button type="button" className={clsx("pill content-filter", status === "new" && "is-on")} aria-pressed={status === "new"} onClick={() => setParam("status", "new")}>
            <T id="content.filter.new">New</T>
          </button>
          <button type="button" className={clsx("pill content-filter", status === "ready_to_post" && "is-on")} aria-pressed={status === "ready_to_post"} onClick={() => setParam("status", "ready_to_post")}>
            <T id="content.filter.ready">Ready to post</T>
          </button>
          <button type="button" className={clsx("pill content-filter", status === "posted" && "is-on")} aria-pressed={status === "posted"} onClick={() => setParam("status", "posted")}>
            <T id="content.filter.posted">Posted</T>
          </button>
        </div>
      </LayoutItem>
      {inAlbum && shown.length > 0 && (
        <LayoutItem id="content.select-all" name="Select all">
          <Button variant="outline" onClick={() => setSelected(picked.length === shown.length ? [] : shown.map((item) => item.id))}>
            {picked.length === shown.length ? <T id="content.select.none">Clear selection</T> : <T id="content.select.all">Select all</T>}
          </Button>
        </LayoutItem>
      )}
      <LayoutItem id="content.count" name="Item count">
        <span className="content-count">
          <Plural id="content.filter.count" count={total} one="{count} item" other="{count} items" />
        </span>
      </LayoutItem>
    </FilterBar>
  );

  const albumCards = (
    albums.loading && !albums.data ? <LoadingSkeleton /> : (
      <ul className="content-albums" aria-label="Albums">
        {(albums.data ?? [])
          .filter((entry) => !status || albumStatusCount(entry, status) > 0)
          .map((entry) => (
            <li key={entry.id} className="content-album">
              <Link to={`/marketing?album=${encodeURIComponent(entry.id)}${status ? `&status=${status}` : ""}`} className="content-album__open">
                <span className="content-album__cover">
                  {entry.cover ? <img src={entry.cover} alt="" loading="lazy" /> : <ImageIcon size={28} aria-hidden />}
                </span>
                <strong className="content-album__name">{albumLabel(entry)}</strong>
                <span className="content-album__meta">
                  {entry.kind === "event" && entry.date ? formatBusinessDate(entry.date)
                    : entry.kind === "general" ? <T id="content.album.general-meta">Not tied to an event</T>
                    : <T id="content.album.folder-meta">Folder</T>}
                  {" · "}
                  <Plural id="content.album.count" count={entry.count} one="{count} item" other="{count} items" />
                  {entry.videoCount > 0 && <>{" · "}<Plural id="content.album.videos" count={entry.videoCount} one="{count} video" other="{count} videos" /></>}
                </span>
                {entry.readyCount > 0 && (
                  <span className="pill pill--success content-album__ready">
                    <T id="content.album.ready" values={{ count: entry.readyCount }}>{"{count} ready to post"}</T>
                  </span>
                )}
              </Link>
            </li>
          ))}
      </ul>
    )
  );

  const grid = (
    <>
      <UploadDropZone className="content-drop" label="Upload photos and videos to this album" multiple accept={MEDIA_TYPES.join(",")} disabled={busy}
        prompt={<T id="content.drop.prompt">Drop photos or videos here, or choose files</T>}
        onFiles={(files) => files.length > 0 && setPendingFiles(files)} />
      {picked.length > 0 && (
        <div className="bulk-bar content-bulk" role="region" aria-label="Selected items">
          <strong><Plural id="content.selected" count={picked.length} one="{count} selected" other="{count} selected" /></strong>
          {canManage && (
            <>
              <Button disabled={busy} onClick={() => void mark(picked, "ready_to_post")}><CheckCircle2 size={14} /><T id="content.bulk.ready">Mark ready to post</T></Button>
              <Button variant="outline" disabled={busy} onClick={() => void mark(picked, "posted")}><Send size={14} /><T id="content.bulk.posted">Mark posted</T></Button>
              <Button variant="outline" disabled={busy} onClick={() => void mark(picked, "new")}><Undo2 size={14} /><T id="content.bulk.new">Back to new</T></Button>
              <Button variant="outline" disabled={busy} onClick={() => setMoving(true)}><FolderInput size={14} /><T id="content.bulk.move">Move to album</T></Button>
            </>
          )}
          <Button variant="outline" disabled={busy} onClick={() => void download(shown.filter((item) => picked.includes(item.id)))}>
            <Download size={14} /><T id="content.bulk.download">Download</T>
          </Button>
          {canManage && (
            <Button variant="destructive" disabled={busy} onClick={() => void remove(picked)}><Trash2 size={14} /><T id="content.bulk.delete">Delete</T></Button>
          )}
          <Button variant="ghost" aria-label="Clear selection" onClick={() => setSelected([])}><X size={14} /></Button>
        </div>
      )}
      {items.loading && !items.data ? <LoadingSkeleton /> : shown.length === 0 ? (
        <section className="panel">
          <EmptyState title={<T id="content.empty.title">No photos or videos yet.</T>}
            description={<T id="content.empty.description">Drop files here or press Upload.</T>} />
        </section>
      ) : (
        <ul className="content-grid" aria-label="Photos and videos">
          {shown.map((item) => (
            <li key={item.id} className={clsx("content-tile", selected.includes(item.id) && "is-selected")} data-kind={item.kind}>
              <button type="button" className="content-tile__open" aria-label={`Open ${item.title}`} onClick={() => setOpenId(item.id)}>
                {item.urls ? <img src={item.urls.thumb} alt={item.title} loading="lazy" /> : <span className="content-tile__missing"><ImageIcon size={28} /></span>}
                {item.kind === "video" && (
                  <span className="content-tile__video"><Play size={12} aria-hidden />{item.seconds !== null ? formatSeconds(item.seconds) : <T id="content.tile.video">Video</T>}</span>
                )}
              </button>
              <RoundCheck className="content-tile__check" aria-label={`Select ${item.title}`} checked={selected.includes(item.id)}
                onClick={(event) => toggle(item.id, event)} onChange={() => undefined} />
              <StatusPill status={item.status} />
            </li>
          ))}
        </ul>
      )}
    </>
  );

  return (
    <>
      {inAlbum && (
        <TrailBackLink to="/marketing">
          <T id="content.page.back">← Content</T>
        </TrailBackLink>
      )}
      <PageHeader pageKey="marketing.photos" title={title} eyebrow={marketingEyebrow}>
        <Button onClick={() => setUploadOpen(true)}><Plus size={16} /><T id="content.page.upload">Upload</T></Button>
      </PageHeader>
      <ErrorText message={error} />
      <ErrorText message={albums.error} />
      <ErrorText message={items.error} />
      <PageGrid pageKey="marketing.photos">
        <Block id="filters" name="Status filters" h={4}>{filters}</Block>
        <Block id="gallery" name="Photos and videos" h={20}>{inAlbum ? grid : (
          <>
            {albumCards}
            <p className="content-albums__hint">
              <T id="content.albums.hint">Every event gets an album of its own; photos uploaded on an event page land in it. Anything not tied to an event goes to General, which is always first.</T>
            </p>
          </>
        )}</Block>
        {canReadMarketing && <Block id="notes" name="Notes" h={12}><AreaNotesCard noteKey="marketing.content" /></Block>}
        {canReadMarketing && <Block id="canva-designs" name="Canva designs" h={8}><CanvaDesignsCard tab="content" /></Block>}
      </PageGrid>

      <RadixDialog.Root open={Boolean(current)} onOpenChange={(open) => !open && setOpenId(null)}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="dialog-overlay" />
          {current && (
            <RadixDialog.Content className="content-lightbox" aria-describedby={undefined}>
              <div className="content-lightbox__stage">
                <Button variant="outline" aria-label="Previous item" onClick={() => step(-1)}><ChevronLeft size={18} /></Button>
                {!current.urls ? <p><T id="content.lightbox.unavailable">This file can't be shown right now.</T></p>
                  : current.kind === "video" ? <video controls playsInline preload="metadata" poster={current.urls.display} src={current.urls.original} aria-label={current.title} />
                  : <img src={current.urls.display} alt={current.title} />}
                <Button variant="outline" aria-label="Next item" onClick={() => step(1)}><ChevronRight size={18} /></Button>
              </div>
              <aside className="content-lightbox__side">
                <div className="content-lightbox__head">
                  <RadixDialog.Title className="content-lightbox__title">{current.title}</RadixDialog.Title>
                  <RadixDialog.Close asChild><Button variant="ghost" aria-label="Close"><X size={16} /></Button></RadixDialog.Close>
                </div>
                <StatusPill status={current.status} />
                <p className="content-lightbox__meta">
                  {current.eventTitle ?? (album && album.kind !== "general" ? albumLabel(album) : <T id="content.lightbox.general">General</T>)}
                  <br />
                  {current.uploaderName ? <T id="content.lightbox.uploaded-by" values={{ name: current.uploaderName, date: formatBusinessDate(current.date) }}>{"Uploaded by {name}, {date}"}</T> : formatBusinessDate(current.date)}
                  {current.kind === "video" && current.seconds !== null && <><br /><T id="content.lightbox.length" values={{ length: formatSeconds(current.seconds) }}>{"Video · {length}"}</T></>}
                  {current.statusChangedByName && current.statusChangedAt && (
                    <><br /><T id="content.lightbox.status-by" values={{ status: contentStatusLabels[current.status], name: current.statusChangedByName }}>{"{status} by {name}"}</T></>
                  )}
                </p>
                <div className="content-lightbox__actions">
                  {canManage && current.status !== "ready_to_post" && (
                    <Button disabled={busy} onClick={() => void mark([current.id], "ready_to_post")}><CheckCircle2 size={14} /><T id="content.lightbox.ready">Mark ready to post</T></Button>
                  )}
                  {canManage && current.status !== "posted" && (
                    <Button variant="outline" disabled={busy} onClick={() => void mark([current.id], "posted")}><Send size={14} /><T id="content.lightbox.posted">Mark posted</T></Button>
                  )}
                  {canManage && current.status !== "new" && (
                    <Button variant="outline" disabled={busy} onClick={() => void mark([current.id], "new")}><Undo2 size={14} /><T id="content.lightbox.new">Back to new</T></Button>
                  )}
                  <Button variant="outline" disabled={busy || !current.urls} onClick={() => void download([current])}>
                    <Download size={14} /><T id="content.lightbox.download">Download original</T>
                  </Button>
                  {canManage && (
                    <Button variant="outline" disabled={busy} onClick={() => { setSelected([current.id]); setMoving(true); }}>
                      <FolderInput size={14} /><T id="content.lightbox.move">Move to album</T>
                    </Button>
                  )}
                  {canManage && (
                    <Button variant="destructive" disabled={busy} onClick={() => void remove([current.id])}><Trash2 size={14} /><T id="content.lightbox.delete">Delete</T></Button>
                  )}
                </div>
                <ErrorText message={error} />
              </aside>
            </RadixDialog.Content>
          )}
        </RadixDialog.Portal>
      </RadixDialog.Root>

      {undo && (
        <div role="status" className="toast undo-toast">
          <span><Plural id="content.deleted" count={undo.length} one="{count} item deleted." other="{count} items deleted." /></span>
          <button type="button" className="undo-toast__undo" onClick={() => void restore(undo)}><Undo2 size={14} /><T id="content.undo">Undo</T></button>
          <button type="button" aria-label="Dismiss" className="undo-toast__close" onClick={() => setUndo(null)}><X size={14} /></button>
        </div>
      )}
      {uploadOpen && (
        <ContentUpload albums={albums.data ?? []} album={albumId || GENERAL_ALBUM} files={pendingFiles ?? []}
          onClose={() => { setUploadOpen(false); setPendingFiles(null); }} onSaved={reload} />
      )}
      {moving && (
        <MoveDialog albums={albums.data ?? []} count={picked.length} busy={busy} error={error}
          onClose={() => setMoving(false)} onMove={(target) => void move(picked, target)} />
      )}
    </>
  );
}

// The album choices for uploads and moves: General, the folders and the event
// albums that exist, or any other event through the picker.
function AlbumChoice({ albums, value, onChange }: { albums: ContentAlbum[]; value: string; onChange: (album: string) => void }) {
  const [other, setOther] = useState(false);
  const [event, setEvent] = useState<FlowEvent | null>(null);
  const listed = albums.some((album) => album.id === value);
  return (
    <>
      <FormField label={<T id="content.upload.album">Album</T>}>
        <Dropdown aria-label="Album" value={other || !listed ? "other" : value}
          onValueChange={(next) => {
            if (next === "other") { setOther(true); if (event) onChange(eventAlbumId(event.id)); }
            else { setOther(false); onChange(next); }
          }}>
          {albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}
          <option value="other">Another event…</option>
        </Dropdown>
      </FormField>
      {(other || !listed) && (
        <EventPicker value={event} onChange={(next) => { setEvent(next); if (next) onChange(eventAlbumId(next.id)); }} />
      )}
    </>
  );
}

type FileState = { file: File; state: "queued" | "preparing" | "uploading" | "finishing" | "done" | "failed"; error?: string };

// Upload: picks the album, takes several files, refuses any over 200 MB with
// a clear message and shows each file's progress.
function ContentUpload({ albums, album: start, files: startFiles, onClose, onSaved }: {
  albums: ContentAlbum[]; album: string; files: File[]; onClose: () => void; onSaved: () => void;
}) {
  const [album, setAlbum] = useState(start);
  const [files, setFiles] = useState<FileState[]>(() => startFiles.map((file) => ({ file, state: "queued" })));
  const [refused, setRefused] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const add = (picked: File[]) => {
    const problems = picked.map((file) => ({ file, problem: checkMediaFile(file) })).filter((entry) => entry.problem);
    setRefused(problems.map((entry) => `${entry.file.name}: ${entry.problem}`).join(" "));
    setFiles((now) => [...now, ...picked.filter((file) => !checkMediaFile(file)).map((file) => ({ file, state: "queued" as const }))]);
  };
  const submit = async () => {
    if (!files.some((entry) => entry.state === "queued" || entry.state === "failed")) {
      setError("Choose at least one photo or video.");
      return;
    }
    setBusy(true);
    setError("");
    let failed = 0;
    for (const [i, entry] of files.entries()) {
      if (entry.state === "done") continue;
      const set = (state: FileState["state"], problem?: string) =>
        setFiles((now) => now.map((item, j) => (j === i ? { ...item, state, error: problem } : item)));
      try {
        await uploadMedia(entry.file, album, (step) => set(step));
        set("done");
      } catch (cause) {
        failed += 1;
        set("failed", message(cause));
      }
    }
    setBusy(false);
    onSaved();
    if (failed) setError(`${failed} ${failed === 1 ? "file" : "files"} couldn't be uploaded. Fix the problem and press Upload again.`);
    else onClose();
  };
  return (
    <FormDrawer onClose={onClose} onSubmit={submit} error={error} saving={busy}
      title={<T id="content.upload.title">Upload photos and videos</T>}
      description={<T id="content.upload.description">JPEG, PNG, WebP, HEIC, MP4, MOV or WebM, up to 200 MB each. Originals are kept at full size.</T>}
      saveLabel={<T id="content.upload.upload">Upload</T>} cancelLabel={<T id="content.upload.cancel">Cancel</T>}>
      <AlbumChoice albums={albums} value={album} onChange={setAlbum} />
      <UploadDropZone label="Photos and videos" multiple accept={MEDIA_TYPES.join(",")} disabled={busy}
        prompt={<T id="content.upload.choose">Choose or drop photos and videos</T>} onFiles={add} />
      {refused && <p role="alert" className="error-message">{refused}</p>}
      {files.length > 0 && (
        <ul className="content-upload__files" aria-label="Files to upload">
          {files.map((entry, i) => (
            <li key={`${entry.file.name}-${i}`} data-state={entry.state}>
              <span className="content-upload__name">{entry.file.name}</span>
              <span className="content-upload__state">
                {entry.state === "queued" ? <T id="content.upload.state-queued">Waiting</T>
                  : entry.state === "done" ? <T id="content.upload.state-done">Done</T>
                  : entry.state === "failed" ? entry.error ?? <T id="content.upload.state-failed">Failed</T>
                  : <T id="content.upload.state-uploading">Uploading…</T>}
              </span>
              {!busy && entry.state !== "done" && (
                <button type="button" className="content-upload__remove" aria-label={`Remove ${entry.file.name}`}
                  onClick={() => setFiles((now) => now.filter((_, j) => j !== i))}><X size={12} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
    </FormDrawer>
  );
}

// Move to album: the same choices as an upload.
function MoveDialog({ albums, count, busy, error, onClose, onMove }: {
  albums: ContentAlbum[]; count: number; busy: boolean; error: string; onClose: () => void; onMove: (album: string) => void;
}) {
  const [album, setAlbum] = useState(GENERAL_ALBUM);
  return (
    <Dialog open onClose={onClose} title={<T id="content.move.title">Move to album</T>}
      description={<Plural id="content.move.description" count={count} one="Move {count} item to another album." other="Move {count} items to another album." />}
      actions={<>
        <Button variant="outline" onClick={onClose}><T id="content.move.cancel">Cancel</T></Button>
        <Button disabled={busy} onClick={() => onMove(album)}><T id="content.move.move">Move</T></Button>
      </>}>
      <AlbumChoice albums={albums} value={album} onChange={setAlbum} />
      <ErrorText message={error} />
    </Dialog>
  );
}
