import { useEffect, useRef, useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Download, ExternalLink, Image as ImageIcon, Trash2, X } from "lucide-react";
import { Button, ConfirmationDialog, ErrorText, SelectionAction, SelectionBar } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { T } from "../../app/copy";
import { usePagedList } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { drawOver, photosApi, saveBlob, zipPhotos } from "../../services/photos";
import { photoAreaActions, type GalleryArea, type Photo } from "../../../shared/photos";
import { formatBusinessDate } from "../../../shared/time";
import { useStepKeys, useViewedItem } from "../common/viewed-item";
import "./photos.css";

// What every photo gallery shares (Kitchen's Photos tab, the Photos card of
// Inventory and of Bar Inventory): the loaded photos with what can be done to
// them, the grid of thumbnails with multi-select and its selection bar, a photo's
// label and date, and the question before a delete. Kitchen's large view is here
// too; the card's, with zoom and markup, is photo-viewer.tsx.

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const jpegName = (photo: Photo, more = "") => `${photo.fileName.replace(/\.[^.]+$/, "")}${more}.jpg`;

export type PhotoGallery = ReturnType<typeof usePhotoGallery>;
export function usePhotoGallery(area: GalleryArea) {
  const { can } = usePermissions();
  const canWrite = can(photoAreaActions[area].write);
  const photos = usePagedList(["photos", area], (cursor) => photosApi.list(area, cursor), {
    ownRows: true,
    // Signed links expire; the loaded photos load again shortly before they do.
    expiresAt: (list) => list.find((photo) => photo.urlsExpireAt)?.urlsExpireAt,
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const grid = useRef<HTMLUListElement>(null);
  const shown = photos.data ?? [];
  const picked = selected.filter((id) => shown.some((photo) => photo.id === id));
  const view = useViewedItem({ rows: shown, hasMore: photos.hasMore, loadNext: photos.loadNext });
  const reload = () => photos.reload();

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
  const download = (ids: string[]) =>
    run(async () => saveBlob(await zipPhotos(shown.filter((photo) => ids.includes(photo.id))), "photos.zip"));
  // The photo as it is stored, or a copy with its markup drawn in.
  const downloadOne = (photo: Photo, markup?: string) =>
    run(async () => {
      if (!photo.urls) return;
      const response = await fetch(photo.urls.display);
      if (!response.ok) throw new Error(`The photo couldn't be downloaded (${response.status}).`);
      const original = await response.blob();
      if (markup) saveBlob(await drawOver(original, markup), jpegName(photo, " marked up"));
      else saveBlob(original, jpegName(photo));
    });
  const remove = (ids: string[]) =>
    run(async () => {
      const done: string[] = [];
      try {
        for (const id of ids) {
          await photosApi.archive(id);
          done.push(id);
        }
      } finally {
        if (done.length) {
          setSelected((now) => now.filter((id) => !done.includes(id)));
          view.close();
          reload();
        }
      }
    });
  // A delete asks first; the large view closes so the question is the only
  // dialog on screen.
  const askDelete = (ids: string[]) => {
    view.close();
    setConfirming(ids);
  };
  const toggle = (id: string) =>
    setSelected((now) => (now.includes(id) ? now.filter((entry) => entry !== id) : [...now, id]));

  return {
    photos, shown, canWrite, grid, view, busy, error, reload, download, downloadOne, remove, askDelete,
    // How many photos the whole gallery has, loaded or not.
    total: photos.pages?.at(-1)?.total ?? shown.length,
    selection: { ids: selected, picked, toggle, clear: () => setSelected([]) },
    deleting: { ids: confirming, cancel: () => setConfirming(null), confirm: (ids: string[]) => { setConfirming(null); return remove(ids); } },
  };
}

// A thumbnail's name, and the tag on one whose photo has markup.
export const openLabel = (photo: Photo) => `Open ${photo.title}${photo.markedUpAt ? ", Marked Up" : ""}`;
export const MarkedUp = () => <span className="photo-marked-up"><T id="photos.gallery.marked-up">Marked Up</T></span>;

// The thumbnails, each with a check. While photos are picked the bar shows an
// error, wherever the page is scrolled.
export function PhotoGrid({ gallery }: { gallery: PhotoGallery }) {
  const { shown, canWrite, grid, view, busy, error, selection, askDelete, download } = gallery;
  return (
    <>
      <SelectionBar count={selection.picked.length} label="Selected Photos" busy={busy} error={error} home={grid}
        onClear={selection.clear} onDelete={canWrite ? () => askDelete(selection.picked) : undefined}>
        <SelectionAction icon={Download} disabled={busy} onClick={() => void download(selection.picked)}>
          <T id="photos.gallery.download-zip">Download (.zip)</T>
        </SelectionAction>
      </SelectionBar>
      <ul ref={grid} tabIndex={-1} className="photo-grid" aria-label="Photos">
        {shown.map((photo) => (
          <li key={photo.id} className={clsx("photo-tile", selection.ids.includes(photo.id) && "is-selected")}>
            <button type="button" className="photo-tile__open" aria-label={openLabel(photo)} onClick={() => view.open(photo.id)}>
              {photo.urls ? (
                <img src={photo.urls.thumb} alt={photo.title} loading="lazy" />
              ) : (
                <span className="photo-tile__missing"><ImageIcon size={28} /></span>
              )}
              {photo.markedUpAt && <MarkedUp />}
            </button>
            <RoundCheck
              className="photo-tile__check"
              aria-label={`Select ${photo.title}`}
              checked={selection.ids.includes(photo.id)}
              onChange={() => selection.toggle(photo.id)}
            />
            <strong className="photo-tile__title">{photo.title}</strong>
            <span className="photo-tile__meta">{formatBusinessDate(photo.date)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function PhotoLightbox({ gallery }: { gallery: PhotoGallery }) {
  const { photos, canWrite, view, busy, error, reload, downloadOne, askDelete } = gallery;
  const current = view.current;
  useStepKeys(Boolean(current), view.step);
  return (
    <Dialog.Root open={Boolean(current)} onOpenChange={(open) => !open && view.close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        {current && (
          <Dialog.Content className="photo-lightbox" aria-describedby={undefined}>
            <div className="photo-lightbox__head">
              <div>
                <Dialog.Title className="photo-lightbox__title">{current.title}</Dialog.Title>
                <p className="photo-lightbox__meta">{formatBusinessDate(current.date)}</p>
              </div>
              <Dialog.Close asChild>
                <Button variant="ghost" aria-label="Close">
                  <X size={16} />
                </Button>
              </Dialog.Close>
            </div>
            <div className="photo-lightbox__stage">
              <Button variant="outline" aria-label="Previous Photo" disabled={view.first} onClick={() => view.step(-1)}>
                <ChevronLeft size={18} />
              </Button>
              {current.urls ? (
                <img src={current.urls.display} alt={current.title} />
              ) : (
                <p><T id="photos.lightbox.unavailable">This photo can't be shown right now.</T></p>
              )}
              <Button variant="outline" aria-label="Next Photo" onClick={() => view.step(1)}>
                <ChevronRight size={18} />
              </Button>
            </div>
            <div className="photo-lightbox__actions">
              <Button variant="outline" disabled={busy || !current.urls} onClick={() => void downloadOne(current)}>
                <Download size={14} />
                <T id="photos.lightbox.download">Download</T>
              </Button>
              <Button variant="outline" asChild>
                <Link to={`/documents?document=${current.id}`}>
                  <ExternalLink size={14} />
                  <T id="photos.lightbox.open-in-documents">Open in Documents</T>
                </Link>
              </Button>
              {canWrite && (
                <Button variant="destructive" disabled={busy} onClick={() => askDelete([current.id])}>
                  <Trash2 size={14} />
                  <T id="photos.lightbox.delete">Delete</T>
                </Button>
              )}
            </div>
            {canWrite && <PhotoDetails photo={current} onSaved={(photo) => { view.keep(photo); reload(); }} />}
            <ErrorText message={error || photos.error} />
          </Dialog.Content>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DeletePhotos({ gallery: { deleting } }: { gallery: PhotoGallery }) {
  const { ids } = deleting;
  if (!ids) return null;
  return (
    <ConfirmationDialog
      open
      onClose={deleting.cancel}
      onConfirm={() => deleting.confirm(ids)}
      title={
        ids.length === 1 ? (
          <T id="photos.delete.title-one">Delete this photo?</T>
        ) : (
          <T id="photos.delete.title-many" values={{ count: ids.length }}>{"Delete {count} photos?"}</T>
        )
      }
    >
      <T id="photos.delete.description">The photo is removed from this gallery and from Documents.</T>
    </ConfirmationDialog>
  );
}

// A photo's label and date, edited from the large view.
export function PhotoDetails({ photo, onSaved }: { photo: Photo; onSaved: (photo: Photo) => void }) {
  const [label, setLabel] = useState(photo.label);
  const [date, setDate] = useState(photo.date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setLabel(photo.label);
    setDate(photo.date);
  }, [photo.id, photo.label, photo.date]);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!date) return setError("Enter a date.");
    setBusy(true);
    setError("");
    try {
      onSaved(await photosApi.update(photo.id, { label: label.trim(), date }));
    } catch (cause) {
      setError(message(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="photo-details" onSubmit={(event) => void save(event)}>
      <label>
        <T id="photos.details.label">Label</T>
        <input value={label} maxLength={500} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <label>
        <T id="photos.details.date">Date</T>
        <input type="date" required value={date} onChange={(event) => setDate(event.target.value)} />
      </label>
      <Button shortcut="save" type="submit" disabled={busy}>
        <T id="photos.details.save">Save</T>
      </Button>
      <ErrorText message={error} />
    </form>
  );
}
