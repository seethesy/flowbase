import { useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import { Download, File as FileIcon, FileSpreadsheet, FileText, Image as ImageIcon, LayoutGrid, List, MoreHorizontal, Play, Trash2, Upload, Video, X } from "lucide-react";
import { DOCUMENT_TYPES, sizeText } from "../../../shared/attachments";
import {
  checkEventContent,
  contentTypeName,
  eventAlbumId,
  formatSeconds,
  MEDIA_TYPES,
  newestContentFirst,
  type EventContent,
  type EventContentItem,
} from "../../../shared/content";
import { formatBusinessDate } from "../../../shared/time";
import { T, useCopy } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { LoadMore, usePagedList } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { Button, ErrorText, LinesPlaceholder, Section, showToast, UploadDropZone } from "../../components/shared";
import { promptDialog } from "../../components/shared/dialog";
import { TableScroll } from "../../components/shared/table-scroll";
import { Dropdown } from "../../components/ui/Dropdown";
import { SegmentedControl } from "../../components/ui/segmented-control";
import { uploadAttachment } from "../../services/attachments";
import { contentApi, uploadMedia } from "../../services/content";
import { MediaViewer } from "../common/media-viewer";
import { FILE_UNAVAILABLE, linkExpired, openFreshLink, saveLink } from "../common/signed-links";
import { useUploadError } from "../common/upload-error";
import { useViewedItem } from "../common/viewed-item";
import "./event-content.css";

// An event's Content and Files card: the photos and videos of its album in
// Marketing › Content and the event's other files, as a gallery or a list.
// Files are added by dropping them anywhere on the card or with Upload; the
// API says what this person may add, rename and delete.

type View = "gallery" | "list";
const viewKey = (userId: string | undefined) => `flowbase.event-content.view.${userId ?? "anonymous"}`;
// Browser storage can be missing or blocked; the gallery is the fallback.
const readView = (userId: string | undefined): View => {
  try { return localStorage.getItem(viewKey(userId)) === "list" ? "list" : "gallery"; }
  catch { return "gallery"; }
};
const writeView = (userId: string | undefined, view: View) => {
  try { localStorage.setItem(viewKey(userId), view); } catch { /* not remembered */ }
};

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

type Adding = { key: number; name: string; state: "waiting" | "uploading" | "failed"; error?: string };
let nextKey = 0;

export const useEventContent = (eventId: string) =>
  usePagedList(["event-content", eventId], (cursor) => contentApi.eventContent(eventId, cursor), {
    ownRows: true,
    expiresAt: (items) => items.find((item) => item.urlsExpireAt)?.urlsExpireAt,
  });
const mediaOf = (items: readonly EventContentItem[]) => items.filter((item) => item.kind !== "file");

export function EventContentCard({ eventId }: { eventId: string }) {
  const { actor } = usePermissions();
  const content = useEventContent(eventId);
  const [view, setView] = useState<View>(() => readView(actor?.userId));
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const uploads = useUploads(eventId, content.pages?.[0], () => content.reload());
  const input = useRef<HTMLInputElement>(null);
  const viewLabel = useCopy("events.content.view", "Show Files As");
  const galleryLabel = useCopy("events.content.gallery", "Gallery");
  const listLabel = useCopy("events.content.list", "List");

  // Each page holds the newest of the photos and videos and of the other files
  // that were left, so the loaded pages are put in one order here.
  const items = [...(content.data ?? [])].sort(newestContentFirst);
  const { mayAddFiles = false, mayAddMedia: mayAdd = false } = content.pages?.[0] ?? {};
  const accept = [...MEDIA_TYPES, ...(mayAddFiles ? DOCUMENT_TYPES : [])].join(",");
  const viewer = useViewedItem({
    rows: mediaOf(items),
    hasMore: Boolean(content.pages?.at(-1)?.moreMedia),
    loadNext: async () => mediaOf([...(await content.loadNext())].sort(newestContentFirst)),
  });
  const current = viewer.current;

  const run = async (work: () => Promise<unknown>) => {
    setError("");
    try {
      await work();
    } catch (cause) {
      setError(message(cause));
    }
  };
  // The item's links, fetched again when they ran out while the page stayed open.
  const linksOf = async (item: EventContentItem) => {
    if (!linkExpired(item)) return item.urls;
    const fresh = (await content.refresh()).find((one) => one.id === item.id);
    return fresh && !linkExpired(fresh) ? fresh.urls : null;
  };
  const actions: ItemActions = {
    view: (item) => viewer.open(item.id),
    file: (event, item) => {
      if (!linkExpired(item)) return;
      event.preventDefault();
      void run(() => openFreshLink(async () => (await linksOf(item))?.original));
    },
    download: (item) => run(async () => {
      const urls = await linksOf(item);
      if (!urls) throw new Error(FILE_UNAVAILABLE);
      saveLink(urls.download, item.fileName);
    }),
    rename: (item) => run(async () => {
      const name = await promptDialog({
        title: <T id="events.content.rename-title">Rename File</T>,
        confirmLabel: <T id="events.content.rename-save">Save</T>,
        input: { label: <T id="events.content.rename-name">Name</T>, ariaLabel: "Name", maxLength: 200, required: true, line: true, value: item.name },
      });
      if (!name || name === item.name) return;
      content.saved(await contentApi.renameEventItem(eventId, item.id, name));
    }),
    remove: (item) => run(async () => {
      await contentApi.archiveEventItem(eventId, item.id);
      viewer.close();
      content.reload();
      showToast({
        lead: <T id="events.content.deleted">Deleted</T>,
        text: item.name,
        undo: () => void run(async () => {
          await contentApi.restoreEventItem(eventId, item.id);
          content.reload();
        }),
      });
    }),
  };

  // The whole card takes a drop; the drop area handles one made on it.
  const carriesFiles = (event: DragEvent) => mayAdd && event.dataTransfer.types.includes("Files");
  const drop = {
    onDragOver: (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      setDragging(false);
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      uploads.add([...event.dataTransfer.files]);
    },
  };

  return (
    <div className={clsx("event-content", dragging && "is-dragging")} {...drop}>
      <Section title={<T id="events.content.title">Content and Files</T>} action={<>
        <LayoutItem id="event-content.view" name="Gallery or List">
          <SegmentedControl quiet label={viewLabel} value={view} onChange={(next) => { setView(next); writeView(actor?.userId, next); }}
            options={[{ value: "gallery", label: galleryLabel, icon: <LayoutGrid size={14} /> }, { value: "list", label: listLabel, icon: <List size={14} /> }]} />
        </LayoutItem>
        {mayAdd && <LayoutItem id="event-content.upload" name="Upload">
          <Button onClick={() => input.current?.click()}><Upload size={14} aria-hidden /><T id="events.content.upload">Upload</T></Button>
        </LayoutItem>}
      </>}>
        <ErrorText message={content.error || error} />
        {mayAdd && <LayoutItem id="event-content.drop" name="Drop Area">
          <AddFiles files={mayAddFiles} accept={accept} uploads={uploads} />
        </LayoutItem>}
        {(content.data || !content.error) && <LayoutItem id="event-content.items" name="Files, Photos and Videos">
          {!content.data ? <LinesPlaceholder />
            : !items.length ? <p className="muted event-content__empty">
              {!mayAdd ? <T id="events.content.none">No files, photos or videos yet.</T>
                : mayAddFiles ? <T id="events.content.empty">No files, photos or videos yet. Add photos, videos, PDFs, Word and Excel files.</T>
                : <T id="events.content.empty-media">No files, photos or videos yet. Add photos and videos.</T>}
            </p>
            : view === "gallery" ? <Gallery items={items} actions={actions} />
            : <FileTable items={items} actions={actions} />}
          <LoadMore list={content} />
        </LayoutItem>}
        <LayoutItem id="event-content.album" name="Album Link">
          <p className="event-content__album">
            <Link className="card-link" to={`/marketing?album=${encodeURIComponent(eventAlbumId(eventId))}`}><T id="events.content.album">Open the Album in Marketing</T></Link>
          </p>
        </LayoutItem>
      </Section>
      {mayAdd && <input ref={input} type="file" hidden multiple accept={accept} aria-label="Upload Files"
        onChange={(event) => {
          uploads.add([...(event.target.files ?? [])]);
          event.target.value = "";
        }} />}
      <MediaViewer item={current ? { title: current.name, kind: current.kind === "video" ? "video" : "photo", display: current.urls?.display ?? null, original: current.urls?.original ?? null } : null}
        first={viewer.first} onStep={viewer.step} onClose={viewer.close}>
        {current && <>
          <p className="content-lightbox__meta">
            <Details item={current} />
            <br />
            {current.addedBy ? <T id="events.content.added-by" values={{ name: current.addedBy, date: formatBusinessDate(current.addedAt) }}>{"Added by {name}, {date}"}</T> : formatBusinessDate(current.addedAt)}
          </p>
          <div className="content-lightbox__actions">
            <Button variant="outline" disabled={!current.urls} onClick={() => void actions.download(current)}><Download size={14} aria-hidden /><T id="events.content.download">Download</T></Button>
            {current.mayDelete && <Button variant="destructive" onClick={() => void actions.remove(current)}><Trash2 size={14} aria-hidden /><T id="events.content.delete">Delete</T></Button>}
          </div>
          <ErrorText message={error || content.error} />
        </>}
      </MediaViewer>
    </div>
  );
}

// The files being added: each is checked at once, then sent one after another,
// and one that fails says why without stopping the rest.
function useUploads(eventId: string, may: Pick<EventContent, "mayAddFiles"> | undefined, onAdded: () => void) {
  const [adding, setAdding] = useState<Adding[]>([]);
  const line = useRef<Promise<void>>(Promise.resolve());
  const uploadError = useUploadError();
  const set = (key: number, change: Partial<Adding>) =>
    setAdding((now) => now.map((one) => (one.key === key ? { ...one, ...change } : one)));
  const dismiss = (key: number) => setAdding((now) => now.filter((one) => one.key !== key));
  const send = async (file: File, key: number) => {
    set(key, { state: "uploading" });
    try {
      if (MEDIA_TYPES.includes(file.type)) await uploadMedia(file, eventAlbumId(eventId));
      else await uploadAttachment(file, { recordType: "event", recordId: eventId });
      dismiss(key);
      onAdded();
    } catch (cause) {
      set(key, { state: "failed", error: uploadError(cause) });
    }
  };
  const add = (files: File[]) => {
    if (!may) return;
    const entries = files.map((file) => ({ file, key: ++nextKey, problem: checkEventContent(file, may) }));
    setAdding((now) => [...now, ...entries.map(({ file, key, problem }): Adding =>
      ({ key, name: file.name, state: problem ? "failed" : "waiting", error: problem }))]);
    for (const { file, key, problem } of entries) if (!problem) line.current = line.current.then(() => send(file, key));
  };
  return { adding, add, dismiss };
}

function AddFiles({ files, accept, uploads }: { files: boolean; accept: string; uploads: ReturnType<typeof useUploads> }) {
  return (
    <>
      <UploadDropZone className="event-content__drop" label="Add Files to This Event" multiple accept={accept} onFiles={uploads.add}
        prompt={<>
          {files ? <T id="events.content.drop">Drop files, photos or videos here, or</T> : <T id="events.content.drop-media">Drop photos or videos here, or</T>}
          {" "}<strong><T id="events.content.choose">choose files</T></strong>
        </>}
        hint={files
          ? <T id="events.content.limits">Photos and videos up to 200 MB each; PDFs, Word and Excel files up to 25 MB each.</T>
          : <T id="events.content.limits-media">Photos and videos up to 200 MB each.</T>} />
      {uploads.adding.length > 0 && (
        <ul className="event-content__adding" aria-label="Files Being Added">
          {uploads.adding.map((one) => (
            <li key={one.key} data-state={one.state}>
              <span className="event-content__adding-name">{one.name}</span>
              <span className="event-content__adding-state" role={one.state === "failed" ? "alert" : undefined}>
                {one.state === "waiting" ? <T id="events.content.waiting">Waiting</T>
                  : one.state === "uploading" ? <T id="events.content.uploading">Uploading…</T>
                  : one.error}
              </span>
              {one.state === "uploading" && <progress aria-label={`Uploading ${one.name}`} />}
              {one.state === "failed" && (
                <Button variant="ghost" size="icon" aria-label={`Dismiss ${one.name}`} onClick={() => uploads.dismiss(one.key)}><X size={14} /></Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type ItemActions = {
  // A photo or video, in the app's viewer.
  view: (item: EventContentItem) => void;
  // A click on any other file's link.
  file: (event: MouseEvent, item: EventContentItem) => void;
  download: (item: EventContentItem) => Promise<void>;
  rename: (item: EventContentItem) => Promise<void>;
  remove: (item: EventContentItem) => Promise<void>;
};
type ItemsProps = { items: EventContentItem[]; actions: ItemActions };

// "Photo · 2.4 MB".
function Details({ item }: { item: EventContentItem }) {
  return <><TypeName item={item} />{" · "}{sizeText(item.size)}</>;
}

const typeNames: Record<ReturnType<typeof contentTypeName>, ReactNode> = {
  Photo: <T id="events.content.type-photo">Photo</T>,
  Video: <T id="events.content.type-video">Video</T>,
  PDF: <T id="events.content.type-pdf">PDF</T>,
  Word: <T id="events.content.type-word">Word</T>,
  Excel: <T id="events.content.type-excel">Excel</T>,
  Image: <T id="events.content.type-image">Image</T>,
  File: <T id="events.content.type-file">File</T>,
};
const TypeName = ({ item }: { item: EventContentItem }) => <>{typeNames[contentTypeName(item)]}</>;

function TypeIcon({ item, size }: { item: EventContentItem; size: number }) {
  const type = contentTypeName(item);
  const Icon = type === "Photo" || type === "Image" ? ImageIcon : type === "Video" ? Video
    : type === "Excel" ? FileSpreadsheet : type === "File" ? FileIcon : FileText;
  return <Icon size={size} aria-hidden />;
}

// What a click on the item opens: the viewer for a photo or video, a new tab
// for any other file. With no file storage there is nothing to open.
function OpenItem({ item, actions, className, children }: { item: EventContentItem; actions: ItemActions; className: string; children: ReactNode }) {
  const label = `Open ${item.name}`;
  if (item.kind !== "file") return <button type="button" className={className} aria-label={label} onClick={() => actions.view(item)}>{children}</button>;
  if (!item.urls) return <span className={className}>{children}</span>;
  return <a className={className} href={item.urls.original} target="_blank" rel="noreferrer" aria-label={label} onClick={(event) => actions.file(event, item)}>{children}</a>;
}

function ItemMenu({ item, actions }: { item: EventContentItem; actions: ItemActions }) {
  const options = [
    ...(item.mayRename ? [{ value: "rename", label: <T id="events.content.rename">Rename</T>, text: "Rename" }] : []),
    ...(item.urls ? [{ value: "download", label: <T id="events.content.download">Download</T>, text: "Download" }] : []),
    ...(item.mayDelete ? [{ value: "delete", label: <T id="events.content.delete">Delete</T>, text: "Delete", danger: true }] : []),
  ];
  if (!options.length) return null;
  return (
    <Dropdown variant="button" className="event-content__menu" aria-label={`Actions for ${item.name}`} value="" summary={<MoreHorizontal size={16} aria-hidden />}
      options={options}
      onValueChange={(choice) => void (choice === "rename" ? actions.rename(item) : choice === "delete" ? actions.remove(item) : actions.download(item))} />
  );
}

function Gallery({ items, actions }: ItemsProps) {
  return (
    <ul className="event-content__gallery" aria-label="Files, Photos and Videos">
      {items.map((item) => (
        <li key={item.id} data-kind={item.kind}>
          <OpenItem item={item} actions={actions} className="event-content__picture">
            {item.urls?.thumb ? <img src={item.urls.thumb} alt="" loading="lazy" /> : <TypeIcon item={item} size={24} />}
            {item.kind === "video" && (
              <span className="event-content__play"><Play size={12} aria-hidden />{item.seconds !== null && formatSeconds(item.seconds)}</span>
            )}
          </OpenItem>
          <div className="event-content__caption">
            <div>
              <span className="event-content__name" title={item.name}>{item.name}</span>
              <small><Details item={item} /></small>
            </div>
            <ItemMenu item={item} actions={actions} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function FileTable({ items, actions }: ItemsProps) {
  return (
    <TableScroll className="event-content__table">
      <table aria-label="Files, Photos and Videos">
        <thead><tr>
          <th><T id="events.content.column-name">Name</T></th>
          <th><T id="events.content.column-type">Type</T></th>
          <th><T id="events.content.column-size">Size</T></th>
          <th><T id="events.content.column-added-by">Added By</T></th>
          <th><T id="events.content.column-added">Added</T></th>
          <th><span className="sr-only"><T id="events.content.column-actions">Actions</T></span></th>
        </tr></thead>
        <tbody>{items.map((item) => (
          <tr key={item.id}>
            <td><OpenItem item={item} actions={actions} className="event-content__open"><TypeIcon item={item} size={16} /><span title={item.name}>{item.name}</span></OpenItem></td>
            <td><TypeName item={item} /></td>
            <td>{sizeText(item.size)}</td>
            <td>{item.addedBy ?? "—"}</td>
            <td>{formatBusinessDate(item.addedAt)}</td>
            <td><ItemMenu item={item} actions={actions} /></td>
          </tr>
        ))}</tbody>
      </table>
    </TableScroll>
  );
}
