import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "react-router-dom";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Download, ExternalLink, Image, Image as ImageIcon, Plus, Trash2, X } from "lucide-react";
import { Button, ConfirmationDialog, DetailDrawer, EmptyState, LoadingSkeleton, PageHeader, ErrorText, UploadDropZone } from "../../components/shared";
import { RoundCheck } from "../../components/ui/round-check";
import { Plural, T } from "../../app/copy";
import { usePermissions } from "../../app/permissions";
import { useResource } from "../../app/useResource";
import { photosApi, saveBlob, uploadPhoto, zipPhotos } from "../../services/photos";
import { photoAreaActions, stepIndex, type Photo, type PhotoArea } from "../../../shared/photos";
import { formatBusinessDate, utcToBusinessTime } from "../../../shared/time";
import "./photos.css";

const today = () => utcToBusinessTime(new Date()).date;
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const dateText = formatBusinessDate;
const jpegName = (photo: Photo) => `${photo.fileName.replace(/\.[^.]+$/, "")}.jpg`;

// The Kitchen and Inventory photo galleries: a grid of thumbnails,
// multi-select with a bulk bar, a lightbox with a label and date per photo,
// multi-file upload, and a confirmation for every delete. Marketing's gallery
// is the content library (src/features/home/content-library.tsx).
type GalleryArea = Exclude<PhotoArea, "marketing">;

function PhotoGallery({ area, title, subtitle }: { area: GalleryArea; title: ReactNode; subtitle: ReactNode }) {
  const { can } = usePermissions();
  const canWrite = can(photoAreaActions[area].write);
  const photos = useResource(["photos", area], () => photosApi.list(area), {
    // Signed links expire; the list reloads shortly before they do.
    expiresAt: (list) => list.find((photo) => photo.urlsExpireAt)?.urlsExpireAt ?? undefined,
  });
  const [selected, setSelected] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = photos.data ?? [];
  const picked = selected.filter((id) => shown.some((photo) => photo.id === id));
  const index = shown.findIndex((photo) => photo.id === openId);
  const current = index >= 0 ? shown[index] : undefined;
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
  const downloadOne = (photo: Photo) =>
    run(async () => {
      if (!photo.urls) return;
      const response = await fetch(photo.urls.display);
      if (!response.ok) throw new Error(`The photo couldn't be downloaded (${response.status}).`);
      saveBlob(await response.blob(), jpegName(photo));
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
          setOpenId(null);
          reload();
        }
      }
    });
  // Kitchen and Inventory ask first; the lightbox closes so the
  // question is the only dialog on screen.
  const askDelete = (ids: string[]) => {
    setOpenId(null);
    setConfirming(ids);
  };
  const toggle = (id: string) =>
    setSelected((now) => (now.includes(id) ? now.filter((entry) => entry !== id) : [...now, id]));
  const move = (step: 1 | -1) => {
    if (shown.length) setOpenId(shown[stepIndex(index, shown.length, step)].id);
  };
  const onLightboxKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea, [role='combobox'], [role='listbox']")) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      move(-1);
    }
  };

  return (
    <>
      <PageHeader pageKey={`${area}.photos`} title={title} subtitle={subtitle}>
        {canWrite && (
          <Button onClick={() => setUploadOpen(true)}>
            <Plus size={16} />
            <T id="photos.gallery.upload-photos">Upload photos</T>
          </Button>
        )}
      </PageHeader>
      <ErrorText message={error} />
      <ErrorText message={photos.error} />
      <GalleryBlocks area={area} gallery={<>
          {picked.length > 0 && (
            <div className="bulk-bar" role="region" aria-label="Selected photos">
              <strong>
                <Plural id="photos.gallery.selected" count={picked.length} one="{count} selected" other="{count} selected" />
              </strong>
              <Button variant="outline" disabled={busy} onClick={() => void download(picked)}>
                <Download size={14} />
                <T id="photos.gallery.download-zip">Download (.zip)</T>
              </Button>
              {canWrite && (
                <Button variant="destructive" disabled={busy} onClick={() => askDelete(picked)}>
                  <Trash2 size={14} />
                  <T id="photos.gallery.delete">Delete</T>
                </Button>
              )}
              <Button variant="ghost" onClick={() => setSelected([])}>
                <X size={14} />
                <T id="photos.gallery.clear">Clear</T>
              </Button>
            </div>
          )}
          {photos.loading && !photos.data ? (
            <LoadingSkeleton />
          ) : shown.length === 0 ? (
            <section className="panel">
              <EmptyState icon={Image}
                title={<T id="photos.gallery.no-photos">No photos yet</T>}
              />
            </section>
          ) : (
            <ul className="photo-grid" aria-label="Photos">
              {shown.map((photo) => (
                <li key={photo.id} className={clsx("photo-tile", selected.includes(photo.id) && "is-selected")}>
                  <button type="button" className="photo-tile__open" aria-label={`Open ${photo.title}`} onClick={() => setOpenId(photo.id)}>
                    {photo.urls ? (
                      <img src={photo.urls.thumb} alt={photo.title} loading="lazy" />
                    ) : (
                      <span className="photo-tile__missing"><ImageIcon size={28} /></span>
                    )}
                  </button>
                  <RoundCheck
                    className="photo-tile__check"
                    aria-label={`Select ${photo.title}`}
                    checked={selected.includes(photo.id)}
                    onChange={() => toggle(photo.id)}
                  />
                  <strong className="photo-tile__title">{photo.title}</strong>
                  <span className="photo-tile__meta">{dateText(photo.date)}</span>
                </li>
              ))}
            </ul>
          )}
      </>} />
      <Dialog.Root open={Boolean(current)} onOpenChange={(open) => !open && setOpenId(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          {current && (
            <Dialog.Content className="photo-lightbox" aria-describedby={undefined} onKeyDown={onLightboxKey}>
              <div className="photo-lightbox__head">
                <div>
                  <Dialog.Title className="photo-lightbox__title">{current.title}</Dialog.Title>
                  <p className="photo-lightbox__meta">{dateText(current.date)}</p>
                </div>
                <Dialog.Close asChild>
                  <Button variant="ghost" aria-label="Close">
                    <X size={16} />
                  </Button>
                </Dialog.Close>
              </div>
              <div className="photo-lightbox__stage">
                <Button variant="outline" aria-label="Previous photo" onClick={() => move(-1)}>
                  <ChevronLeft size={18} />
                </Button>
                {current.urls ? (
                  <img src={current.urls.display} alt={current.title} />
                ) : (
                  <p><T id="photos.lightbox.unavailable">This photo can't be shown right now.</T></p>
                )}
                <Button variant="outline" aria-label="Next photo" onClick={() => move(1)}>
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
              {canWrite && <PhotoDetails photo={current} onSaved={reload} />}
              <ErrorText message={error} />
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
      {confirming && (
        <ConfirmationDialog
          open
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            const ids = confirming;
            setConfirming(null);
            await remove(ids);
          }}
          title={
            confirming.length === 1 ? (
              <T id="photos.delete.title-one">Delete this photo?</T>
            ) : (
              <T id="photos.delete.title-many" values={{ count: confirming.length }}>{"Delete {count} photos?"}</T>
            )
          }
        >
          <T id="photos.delete.description">The photo is removed from this gallery and from Documents.</T>
        </ConfirmationDialog>
      )}
      {uploadOpen && <PhotoUpload area={area} onClose={() => setUploadOpen(false)} onSaved={reload} />}
    </>
  );
}

// A Kitchen or Inventory photo's label and date, edited from the lightbox.
function PhotoDetails({ photo, onSaved }: { photo: Photo; onSaved: () => void }) {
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
      await photosApi.update(photo.id, { label: label.trim(), date });
      onSaved();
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

// + Upload photos: several files at once, Type preset to Photo, each with a
// label and a date.
function PhotoUpload({ area, onClose, onSaved }: { area: GalleryArea; onClose: () => void; onSaved: () => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [label, setLabel] = useState("");
  const [date, setDate] = useState(today);
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const save = async () => {
    if (!files.length) return setError("Choose at least one photo.");
    if (!date) return setError("Enter a date.");
    setBusy(true);
    setError("");
    setDone(0);
    try {
      for (const [index, file] of files.entries()) {
        await uploadPhoto(file, { area, label: label.trim(), date });
        setDone(index + 1);
      }
      onSaved();
      onClose();
    } catch (cause) {
      setError(message(cause));
      onSaved();
    } finally {
      setBusy(false);
    }
  };
  return (
    <DetailDrawer
      card="md"
      open
      onClose={onClose}
      title={<T id="photos.upload.title">Upload photos</T>}
      description={<T id="photos.upload.description">JPEG, PNG, WebP or HEIC, up to 25 MB each.</T>}
      footer={<>
        <Button variant="outline" onClick={onClose}><T id="photos.upload.cancel">Cancel</T></Button>
        <Button disabled={busy || !files.length} onClick={() => void save()}>
          <T id="photos.upload.upload">Upload</T>
        </Button>
      </>}
    >
      <ErrorText message={error} />
      <UploadDropZone label="Photos" multiple accept="image/jpeg,image/png,image/webp,image/heic"
        prompt={<T id="photos.upload.choose">Choose or drop photos</T>} onFiles={setFiles} />
      {files.length > 0 && (
        <p>
          <Plural id="photos.upload.chosen" count={files.length} one="{count} photo chosen" other="{count} photos chosen" />
        </p>
      )}
      <p className="photo-upload__type">
        <T id="photos.upload.type-photo">Type: Photo</T>
      </p>
      <label>
        <T id="photos.upload.label">Label</T>
        <input value={label} maxLength={500} onChange={(change) => setLabel(change.target.value)} />
      </label>
      <label>
        <T id="photos.upload.date">Date</T>
        <input type="date" required value={date} onChange={(change) => setDate(change.target.value)} />
      </label>
      {busy && (
        <p role="status">
          <T id="photos.upload.progress" values={{ done, total: files.length }}>{"Uploading {done} of {total}…"}</T>
        </p>
      )}
    </DetailDrawer>
  );
}

// Each gallery's page layout; the Filters block stays for saved
// layouts, empty since the Marketing filters moved to the content library.
function GalleryBlocks({ area, gallery }: { area: GalleryArea; gallery: ReactNode }) {
  // An empty fragment, not nothing: a block with nothing in it draws the empty card.
  const noFilterCard = <></>;
  if (area === "kitchen") return <PageGrid pageKey="kitchen.photos"><Block id="filters" name="Photo filters" h={4}>{noFilterCard}</Block><Block id="gallery" name="Photo gallery" h={20}>{gallery}</Block></PageGrid>;
  return <PageGrid pageKey="inventory.photos"><Block id="filters" name="Photo filters" h={4}>{noFilterCard}</Block><Block id="gallery" name="Photo gallery" h={20}>{gallery}</Block></PageGrid>;
}

export function KitchenPhotosPage() {
  return (
    <PhotoGallery
      area="kitchen"
      title={<T id="photos.kitchen.title">Kitchen photos</T>}
      subtitle={<T id="photos.kitchen.subtitle">Photos for the kitchen team.</T>}
    />
  );
}

export function InventoryPhotosPage() {
  return (
    <PhotoGallery
      area="inventory"
      title={<T id="photos.inventory.title">Inventory photos</T>}
      subtitle={<T id="photos.inventory.subtitle">Photos for the inventory team.</T>}
    />
  );
}
