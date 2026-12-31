/* eslint complexity: ["error", 80] -- albums, one album and its open item are states of one page. */
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useNavigate } from "../../app/use-navigate";
import { clsx } from "clsx";
import { CheckCircle2, Download, FolderInput, FolderPlus, Image, Image as ImageIcon, Play, Send, Trash2, Undo2, Upload, X } from "lucide-react";
import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { FilterItem, LayoutItem } from "../../app/live-edit/layout-row";
import { useFilterSet } from "../../components/filter-row";
import { Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { LoadMore, usePagedList, useWholeList } from "../../app/paging";
import { useResource } from "../../app/useResource";
import { TrailBackLink } from "../../app/navigation-trail";
import { Button, EmptyState, ErrorText, FilterBar, LoadingSkeleton, PageHeader, SelectionAction, SelectionBar, UploadDropZone } from "../../components/shared";
import { confirmDialog, Dialog } from "../../components/shared/dialog";
import { MoreMenu } from "../../components/shared/record-header";
import { RoundCheck } from "../../components/ui/round-check";
import { contentApi, downloadOriginal } from "../../services/content";
import { photosApi } from "../../services/photos";
import {
  albumStatusCount,
  albumTotals,
  contentStatusFilters,
  contentStatusLabels,
  contentUploadAction,
  formatSeconds,
  GENERAL_ALBUM,
  MAX_BULK_ITEMS,
  MEDIA_TYPES,
  parseAlbumId,
  SETUP_PHOTO_STAYS,
  type ContentAlbum,
  type ContentItem,
  type ContentStatus,
} from "../../../shared/content";
import { formatBusinessDate } from "../../../shared/time";
import { MediaViewer } from "../common/media-viewer";
import { useViewedItem } from "../common/viewed-item";
import { AlbumChoice, ContentUpload, NewAlbumForm, RenameAlbumForm, type MadeAlbum, type PickedFiles } from "./content-upload";
import { MarketingTabLinks } from "./marketing-tab-links";
import "./content-library.css";

// Marketing › Content: the content library. One card holds the status filters,
// their count and a tile per album (General first, then event albums newest
// first, then folders), every album under every filter; inside an album a grid
// of photos and videos with a status badge, multi-select with the selection bar
// (status, move, download), a lightbox that plays videos and downloads the
// original, and upload by drag and drop or button. The albums arrive in portions
// by themselves, and what needs them all (the totals, the album choices, the
// check for a taken name) waits for the last; an album's items load a page at a
// time. Everyone signed in opens it;
// contentUploadAction uploads and keeps the albums of no event (New album,
// Rename, Delete an empty one), marketing.write sets statuses, moves and deletes.

const UNDO_MS = 10_000;
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const marketingEyebrow = <T id="heading-overview.marketing.eyebrow">Marketing</T>;
const statusTone: Record<ContentStatus, string> = { new: "pill--warning", ready_to_post: "pill--success", posted: "pill--info" };

function StatusPill({ status }: { status: ContentStatus }) {
  return (
    <span className={clsx("pill content-status", statusTone[status])} data-status={status}>
      {status === "new" ? <T id="content.status.new">New</T>
        : status === "ready_to_post" ? <T id="content.status.ready">Ready to Post</T>
        : <T id="content.status.posted">Posted</T>}
    </span>
  );
}

const albumLabel = (album: ContentAlbum) => album.name;

// "5 new", "5 ready to post", "5 posted".
function StatusCount({ status, count }: { status: ContentStatus; count: number }) {
  if (status === "new") return <T id="content.album.new" values={{ count }}>{"{count} new"}</T>;
  if (status === "posted") return <T id="content.album.posted" values={{ count }}>{"{count} posted"}</T>;
  return <T id="content.album.ready" values={{ count }}>{"{count} ready to post"}</T>;
}

// What an album with nothing in the chosen status says, on its tile and inside it.
function NothingYet({ status }: { status: ContentStatus }) {
  if (status === "new") return <T id="content.empty.new">Nothing new yet</T>;
  if (status === "posted") return <T id="content.empty.posted">Nothing posted yet</T>;
  return <T id="content.empty.ready">Nothing ready to post yet</T>;
}

// "41 items", or "5 of 41 items" under a filter.
function ItemCount({ total, matching }: { total: number; matching?: number }) {
  return matching === undefined
    ? <Plural id="content.album.count" count={total} one="{count} item" other="{count} items" />
    : <Plural id="content.album.count-of" count={total} values={{ matching }} one="{matching} of {count} item" other="{matching} of {count} items" />;
}

// One album. It stays under every filter: with nothing in the chosen status
// its cover says so instead of showing a picture.
function AlbumTile({ album, status }: { album: ContentAlbum; status: ContentStatus | "" }) {
  const matching = albumStatusCount(album, status);
  const badge = status || "ready_to_post";
  const badgeCount = albumStatusCount(album, badge);
  return (
    <li className="content-album">
      <Link to={`/marketing?album=${encodeURIComponent(album.id)}${status ? `&status=${status}` : ""}`} className="content-album__open">
        {status && matching === 0 ? (
          <span className="content-album__cover content-album__cover--empty">
            <span className="content-album__icon" aria-hidden><ImageIcon size={18} /></span>
            <span><NothingYet status={status} /></span>
          </span>
        ) : (
          <span className="content-album__cover">
            {album.cover ? <img src={album.cover} alt="" loading="lazy" /> : <span className="content-album__icon" aria-hidden><ImageIcon size={18} /></span>}
            {badgeCount > 0 && <span className="content-album__badge"><StatusCount status={badge} count={badgeCount} /></span>}
          </span>
        )}
        <strong className="content-album__name">{albumLabel(album)}</strong>
        <span className="content-album__meta">
          {album.kind === "event" && album.date && <>{formatBusinessDate(album.date)}{" · "}</>}
          {album.count === 0 ? <T id="content.album.none">No items yet</T> : <ItemCount total={album.count} matching={status ? matching : undefined} />}
        </span>
      </Link>
    </li>
  );
}

export function ContentLibraryPage() {
  const { can } = usePermissions();
  const canManage = can("marketing.write");
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const albumId = params.get("album") ?? "";
  const statusParam = params.get("status") ?? "";
  const status: ContentStatus | "" = (contentStatusFilters as readonly string[]).includes(statusParam) ? (statusParam as ContentStatus) : "";
  const inAlbum = Boolean(albumId);
  const albums = useWholeList(["content-albums"], contentApi.albums);
  const everyAlbum = albums.complete ? albums.data ?? [] : [];
  // The open album's own name and numbers, which don't wait for the other albums.
  const opened = useResource(["content-album", albumId], () => contentApi.album(albumId), { enabled: inAlbum });
  const items = usePagedList(["content-items", albumId, status], (cursor) => contentApi.items(albumId, status, cursor), {
    enabled: inAlbum,
    ownRows: true,
    expiresAt: (list) => list.find((item) => item.urlsExpireAt)?.urlsExpireAt,
  });
  const album = opened.data ?? albums.data?.find((entry) => entry.id === albumId);
  const albumRef = parseAlbumId(albumId);
  const folderId = albumRef?.kind === "folder" ? albumRef.id : "";
  const [selected, setSelected] = useState<string[]>([]);
  const canUpload = can(contentUploadAction);
  // The upload form, with the files dropped on the page or chosen in New album
  // (which uploads them at once, into the album it made: `start`).
  const [upload, setUpload] = useState<{ picked: PickedFiles[]; start?: MadeAlbum } | null>(null);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [undo, setUndo] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lastPicked = useRef<string | null>(null);
  const gridRef = useRef<HTMLUListElement>(null);

  const shown = inAlbum ? items.data ?? [] : [];
  const chosen = new Set(selected);
  const pickedItems = shown.filter((item) => chosen.has(item.id));
  const picked = pickedItems.map((item) => item.id);
  const view = useViewedItem({ rows: shown, hasMore: items.hasMore, loadNext: items.loadNext });
  const current = view.current;
  // Select All while it loads the rest of the album; `stop` ends it.
  const [selecting, setSelecting] = useState(false);
  const selectingAll = useRef<{ stopped: boolean } | null>(null);
  const stopSelecting = () => {
    if (selectingAll.current) selectingAll.current.stopped = true;
    selectingAll.current = null;
    setSelecting(false);
  };
  const clearSelection = () => {
    stopSelecting();
    setSelected([]);
    setError("");
  };
  const working = busy || selecting;
  const reload = () => {
    albums.reload();
    if (!inAlbum) return;
    items.reload();
    opened.reload();
  };

  useEffect(() => {
    setSelected([]);
    lastPicked.current = null;
  }, [albumId]);
  // Another album or filter, or leaving the page, ends Select All.
  useEffect(() => stopSelecting, [albumId, status]);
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
  // Selects what the filter shows, loading the pages that aren't in yet. A page that
  // doesn't load ends it with the items so far selected; pressed again it goes on.
  const selectAll = async () => {
    stopSelecting();
    const all = { stopped: false };
    const added = new Set<string>();
    const add = (list: readonly ContentItem[]) => {
      // Only what is new: an item unticked meanwhile stays so.
      const next = list.map((item) => item.id).filter((id) => !added.has(id));
      next.forEach((id) => added.add(id));
      setSelected((now) => [...new Set([...now, ...next])]);
    };
    add(shown);
    if (!items.hasMore) return;
    selectingAll.current = all;
    setSelecting(true);
    setError("");
    try {
      for (let before = shown.length; ;) {
        const loaded = await items.loadNext();
        if (all.stopped) return;
        add(loaded);
        if (loaded.length <= before) return;
        before = loaded.length;
      }
    } catch {
      // The bar shows why the page didn't load (items.error).
    } finally {
      if (!all.stopped) stopSelecting();
    }
  };
  // Changes the items a request's worth at a time, each after the one before has
  // answered. A failure stops the rest; the lists then show what was changed.
  const inRequests = async (ids: string[], send: (ids: string[]) => Promise<unknown>) => {
    try {
      for (let from = 0; from < ids.length; from += MAX_BULK_ITEMS) await send(ids.slice(from, from + MAX_BULK_ITEMS));
    } finally {
      reload();
    }
  };
  const mark = (ids: string[], next: ContentStatus) => run(() => inRequests(ids, (some) => contentApi.setStatus({ ids: some, status: next })));
  const move = (moved: ContentItem[], target: string) =>
    run(async () => {
      if (moved.some((item) => item.recordType === "beo_area")) throw new Error(SETUP_PHOTO_STAYS);
      await inRequests(moved.map((item) => item.id), (some) => contentApi.move({ ids: some, album: target }));
      setMoving(false);
      setSelected([]);
      view.close();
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
          view.close();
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
  const removeAlbum = async (id: string, name: string) => {
    const ok = await confirmDialog({
      title: <T id="content.delete-album.title" values={{ name }}>{"Delete the album {name}?"}</T>,
      body: <T id="content.delete-album.body">It is empty, so no photos or videos are deleted.</T>,
      confirmLabel: <T id="content.delete-album.confirm">Delete Album</T>,
      tone: "danger",
    });
    if (!ok) return;
    await run(async () => {
      await photosApi.deleteFolder(id);
      navigate(`/marketing${status ? `?status=${status}` : ""}`, { replace: true });
      albums.reload();
    });
  };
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
  const title = album ? albumLabel(album) : <T id="content.page.title">Content</T>;
  const totals = albumTotals(everyAlbum, status);
  const allPicked = selecting || (!items.hasMore && picked.length === shown.length);

  const statusFilter = useFilterSet({ status: [status, (next: string) => setParam("status", next), ""] });
  const filters = (
    <FilterBar state={statusFilter} clear={false}>
      <FilterItem id="content.status" name="Status Filters" keys={["status"]} view>
        <div className="content-status-filters" role="group" aria-label="Status">
          <button type="button" className={clsx("pill content-filter tap-target", !status && "is-on")} aria-pressed={!status} onClick={() => setParam("status", "")}>
            <T id="content.filter.all">All</T>
          </button>
          {/* Where Marketing › Overview's "Content to review" card opens. */}
          <button type="button" className={clsx("pill content-filter tap-target", status === "new" && "is-on")} aria-pressed={status === "new"} onClick={() => setParam("status", "new")}>
            <T id="content.filter.new">New</T>
          </button>
          <button type="button" className={clsx("pill content-filter tap-target", status === "ready_to_post" && "is-on")} aria-pressed={status === "ready_to_post"} onClick={() => setParam("status", "ready_to_post")}>
            <T id="content.filter.ready">Ready to Post</T>
          </button>
          <button type="button" className={clsx("pill content-filter tap-target", status === "posted" && "is-on")} aria-pressed={status === "posted"} onClick={() => setParam("status", "posted")}>
            <T id="content.filter.posted">Posted</T>
          </button>
        </div>
      </FilterItem>
      {inAlbum && shown.length > 0 && (
        <LayoutItem id="content.select-all" name="Select All">
          <Button variant="outline" onClick={() => (allPicked ? clearSelection() : void selectAll())}>
            {allPicked ? <T id="content.select.none">Clear Selection</T> : <T id="content.select.all">Select All</T>}
          </Button>
        </LayoutItem>
      )}
      <LayoutItem id="content.count" name="Item Count">
        <span className="content-count">
          {inAlbum ? album && <ItemCount total={album.count} matching={status ? albumStatusCount(album, status) : undefined} /> : albums.complete && (
            <>
              {status ? <StatusCount status={status} count={totals.items} />
                : <Plural id="content.filter.count" count={totals.items} one="{count} item" other="{count} items" />}
              {" "}
              {status ? <Plural id="content.filter.in-albums-of" count={totals.of} values={{ matching: totals.albums }} one="in {matching} of {count} album" other="in {matching} of {count} albums" />
                : <Plural id="content.filter.in-albums" count={totals.of} one="in {count} album" other="in {count} albums" />}
            </>
          )}
        </span>
      </LayoutItem>
    </FilterBar>
  );

  const albumCards = (
    albums.loading && !albums.data ? <LoadingSkeleton /> : (
      <>
        <ul className="content-albums" aria-label="Albums">
          {(albums.data ?? []).map((entry) => <AlbumTile key={entry.id} album={entry} status={status} />)}
        </ul>
        <LoadMore list={albums} />
      </>
    )
  );

  const grid = (
    <>
      {canUpload && (
        <UploadDropZone className="content-drop" label="Upload Photos and Videos to This Album" multiple accept={MEDIA_TYPES.join(",")} disabled={busy || !albums.complete}
          prompt={<T id="content.drop.prompt">Drop photos or videos here, or choose files</T>}
          onFiles={(files) => files.length > 0 && setUpload({ picked: [{ files }] })}
          onFolder={({ name, files }) => setUpload({ picked: [{ files, folder: name }] })} />
      )}
      <SelectionBar count={picked.length} label="Selected Items" busy={working} error={error || items.error} home={gridRef}
        onClear={clearSelection} onDelete={canManage ? () => void remove(picked) : undefined}>
        {canManage && (
          <>
            <SelectionAction icon={CheckCircle2} disabled={working} onClick={() => void mark(picked, "ready_to_post")}><T id="content.bulk.ready">Mark Ready to Post</T></SelectionAction>
            <SelectionAction icon={Send} disabled={working} onClick={() => void mark(picked, "posted")}><T id="content.bulk.posted">Mark Posted</T></SelectionAction>
            <SelectionAction icon={Undo2} disabled={working} onClick={() => void mark(picked, "new")}><T id="content.bulk.new">Back to New</T></SelectionAction>
            <SelectionAction icon={FolderInput} disabled={working || !albums.complete} onClick={() => setMoving(true)}><T id="content.bulk.move">Move to Album</T></SelectionAction>
          </>
        )}
        <SelectionAction icon={Download} disabled={working} onClick={() => void download(pickedItems)}>
          <T id="content.bulk.download">Download</T>
        </SelectionAction>
      </SelectionBar>
      {items.loading && !items.data ? <LoadingSkeleton /> : shown.length === 0 ? (
        <EmptyState icon={Image} title={status ? <NothingYet status={status} /> : <T id="content.empty.title">No photos or videos yet.</T>}
          action={!status && canUpload ? { label: <T id="content.empty.upload">Upload</T>, onClick: () => setUpload({ picked: [] }), disabled: !albums.complete } : undefined} />
      ) : (
        <ul ref={gridRef} tabIndex={-1} className="content-grid" aria-label="Photos and Videos">
          {shown.map((item) => (
            <li key={item.id} className={clsx("content-tile", chosen.has(item.id) && "is-selected")} data-kind={item.kind}>
              <button type="button" className="content-tile__open" aria-label={`Open ${item.title}`} onClick={() => view.open(item.id)}>
                {item.urls ? <img src={item.urls.thumb} alt={item.title} loading="lazy" /> : <span className="content-tile__missing"><ImageIcon size={28} /></span>}
                {item.kind === "video" && (
                  <span className="content-tile__video"><Play size={12} aria-hidden />{item.seconds !== null ? formatSeconds(item.seconds) : <T id="content.tile.video">Video</T>}</span>
                )}
              </button>
              <RoundCheck className="content-tile__check" aria-label={`Select ${item.title}`} checked={chosen.has(item.id)}
                onClick={(event) => toggle(item.id, event)} onChange={() => undefined} />
              <StatusPill status={item.status} />
            </li>
          ))}
        </ul>
      )}
      <LoadMore list={items} />
    </>
  );

  return (
    <>
      {inAlbum && (
        <TrailBackLink to="/marketing">
          <T id="content.page.back">← Content</T>
        </TrailBackLink>
      )}
      <PageHeader pageKey="marketing.photos" title={title} eyebrow={marketingEyebrow} foldAll={false}>
        {/* The tab's note on Marketing › Notes, its designs on Overview. */}
        <LayoutItem id="marketing-tab.links" name="Notes and Designs Links"><MarketingTabLinks tab="content" /></LayoutItem>
        {canUpload && !inAlbum && (
          <Button variant="outline" disabled={!albums.complete} onClick={() => setCreating(true)}><FolderPlus size={16} /><T id="content.page.new-album">New Album</T></Button>
        )}
        {canUpload && <Button disabled={!albums.complete} onClick={() => setUpload({ picked: [] })}><Upload size={16} /><T id="content.page.upload">Upload</T></Button>}
        {canUpload && folderId && album && (
          <LayoutItem id="record-header.more" name="More">
            <MoreMenu items={[
              { id: "rename", text: "Rename Album", label: <T id="content.album.rename">Rename Album</T>, disabled: !albums.complete, onSelect: () => setRenaming(true) },
              {
                id: "delete", kind: "destructive", text: "Delete Album", label: <T id="content.album.delete">Delete Album</T>,
                disabled: album.count > 0, hint: "Only an empty album can be deleted.", onSelect: () => removeAlbum(folderId, album.name),
              },
            ]} />
          </LayoutItem>
        )}
      </PageHeader>
      {/* While items are picked the bar shows it, wherever the page is scrolled. */}
      <ErrorText message={picked.length ? "" : error} />
      <ErrorText message={albums.error} />
      {/* The albums' own Load More stands under them on Content. */}
      {inAlbum && albums.failed && <LoadMore list={albums} label={<T id="content.albums.retry">Load the Other Albums</T>} />}
      <ErrorText message={picked.length ? "" : items.error} />
      <PageGrid pageKey="marketing.photos">
        <Block id="gallery" name="Photos and Videos" h={20} fold={false} fit>
          <section className="panel content-card">
            {filters}
            {inAlbum ? grid : albumCards}
          </section>
        </Block>
      </PageGrid>

      <MediaViewer item={current ? { title: current.title, kind: current.kind, display: current.urls?.display ?? null, original: current.urls?.original ?? null } : null}
        first={view.first} arrowKeys={!moving} onStep={view.step} onClose={view.close}>
        {current && (
          <ItemDetails item={current} album={album} busy={busy} canMove={albums.complete} error={error || items.error}
            onMark={(next) => void mark([current.id], next)} onDownload={() => void download([current])}
            onMove={() => { stopSelecting(); setSelected([current.id]); setMoving(true); }} onDelete={() => void remove([current.id])} />
        )}
      </MediaViewer>

      {undo && (
        <div role="status" className="toast undo-toast">
          <span><Plural id="content.deleted" count={undo.length} one="{count} item deleted." other="{count} items deleted." /></span>
          <button type="button" className="undo-toast__undo" onClick={() => void restore(undo)}><Undo2 size={14} /><T id="content.undo">Undo</T></button>
          <button type="button" aria-label="Dismiss" className="undo-toast__close" onClick={() => setUndo(null)}><X size={14} /></button>
        </div>
      )}
      {upload && (
        <ContentUpload albums={everyAlbum} album={albumId || GENERAL_ALBUM} picked={upload.picked} start={upload.start}
          onClose={() => setUpload(null)} onSaved={reload} />
      )}
      {creating && (
        <NewAlbumForm albums={everyAlbum} onClose={() => setCreating(false)}
          onCreated={(made, picked) => {
            setCreating(false);
            albums.reload();
            if (picked.length) setUpload({ picked, start: made });
          }} />
      )}
      {renaming && folderId && album && (
        <RenameAlbumForm album={album} folderId={folderId} albums={everyAlbum} onClose={() => setRenaming(false)} onSaved={reload} />
      )}
      {moving && (
        <MoveDialog albums={everyAlbum} count={picked.length} busy={busy} error={error}
          onClose={() => setMoving(false)} onMove={(target) => void move(pickedItems, target)} />
      )}
    </>
  );
}

// Beside the open photo or video: its status, where it is from and what can be done with it.
function ItemDetails({ item, album, busy, canMove, error, onMark, onDownload, onMove, onDelete }: {
  item: ContentItem; album: ContentAlbum | undefined; busy: boolean; canMove: boolean; error?: string;
  onMark: (status: ContentStatus) => void; onDownload: () => void; onMove: () => void; onDelete: () => void;
}) {
  const canManage = usePermissions().can("marketing.write");
  return (
    <>
      <StatusPill status={item.status} />
      <p className="content-lightbox__meta">
        {item.eventTitle ?? (album && album.kind !== "general" ? albumLabel(album) : <T id="content.lightbox.general">General</T>)}
        <br />
        {item.uploaderName ? <T id="content.lightbox.uploaded-by" values={{ name: item.uploaderName, date: formatBusinessDate(item.date) }}>{"Uploaded by {name}, {date}"}</T> : formatBusinessDate(item.date)}
        {item.kind === "video" && item.seconds !== null && <><br /><T id="content.lightbox.length" values={{ length: formatSeconds(item.seconds) }}>{"Video · {length}"}</T></>}
        {item.statusChangedByName && item.statusChangedAt && (
          <><br /><T id="content.lightbox.status-by" values={{ status: contentStatusLabels[item.status], name: item.statusChangedByName }}>{"{status} by {name}"}</T></>
        )}
      </p>
      <div className="content-lightbox__actions">
        {canManage && item.status !== "ready_to_post" && (
          <Button disabled={busy} onClick={() => onMark("ready_to_post")}><CheckCircle2 size={14} /><T id="content.lightbox.ready">Mark Ready to Post</T></Button>
        )}
        {canManage && item.status !== "posted" && (
          <Button variant="outline" disabled={busy} onClick={() => onMark("posted")}><Send size={14} /><T id="content.lightbox.posted">Mark Posted</T></Button>
        )}
        {canManage && item.status !== "new" && (
          <Button variant="outline" disabled={busy} onClick={() => onMark("new")}><Undo2 size={14} /><T id="content.lightbox.new">Back to New</T></Button>
        )}
        <Button variant="outline" disabled={busy || !item.urls} onClick={onDownload}>
          <Download size={14} /><T id="content.lightbox.download">Download Original</T>
        </Button>
        {canManage && (
          <Button variant="outline" disabled={busy || !canMove} onClick={onMove}>
            <FolderInput size={14} /><T id="content.lightbox.move">Move to Album</T>
          </Button>
        )}
        {canManage && (
          <Button variant="destructive" disabled={busy} onClick={onDelete}><Trash2 size={14} /><T id="content.lightbox.delete">Delete</T></Button>
        )}
      </div>
      <ErrorText message={error} />
    </>
  );
}

// Move to album: the same choices as an upload.
function MoveDialog({ albums, count, busy, error, onClose, onMove }: {
  albums: ContentAlbum[]; count: number; busy: boolean; error: string; onClose: () => void; onMove: (album: string) => void;
}) {
  const [album, setAlbum] = useState(GENERAL_ALBUM);
  return (
    <Dialog open onClose={onClose} title={<T id="content.move.title">Move to Album</T>}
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
