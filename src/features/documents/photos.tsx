import { Block, PageGrid } from "../../app/live-edit/page-grid";
import { useState } from "react";
import { Image, Plus } from "lucide-react";
import { Button, DetailDrawer, EmptyState, LoadingSkeleton, PageHeader, ErrorText, UploadDropZone } from "../../components/shared";
import { Plural, T } from "../../app/copy";
import { LoadMore } from "../../app/paging";
import { uploadPhoto } from "../../services/photos";
import { IMAGE_TYPES } from "../../../shared/attachments";
import { utcToBusinessTime } from "../../../shared/time";
import { DeletePhotos, PhotoGrid, PhotoLightbox, usePhotoGallery } from "./photo-gallery";

const today = () => utcToBusinessTime(new Date()).date;
const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

// Kitchen › Photos: the gallery as a page, with a form to upload several files
// at once. Inventory's and Bar Inventory's galleries are cards on their pages
// (photos-card.tsx), and Marketing's is the content library
// (src/features/home/content-library.tsx).
export function KitchenPhotosPage() {
  const gallery = usePhotoGallery("kitchen");
  const { photos, shown, canWrite, error, selection } = gallery;
  const [uploadOpen, setUploadOpen] = useState(false);
  return (
    <>
      <PageHeader pageKey="kitchen.photos" title={<T id="photos.kitchen.title">Kitchen Photos</T>} subtitle={<T id="photos.kitchen.subtitle">Photos for the kitchen team.</T>}>
        {canWrite && (
          <Button onClick={() => setUploadOpen(true)}>
            <Plus size={16} />
            <T id="photos.gallery.upload-photos">Upload Photos</T>
          </Button>
        )}
      </PageHeader>
      <ErrorText message={selection.picked.length ? "" : error} />
      <ErrorText message={photos.error} />
      <PageGrid pageKey="kitchen.photos">
        {/* The Filters block stays for saved layouts, empty: an empty fragment, not
            nothing, since a block with nothing in it draws the empty card. */}
        <Block id="filters" name="Photo Filters" h={4}><></></Block>
        <Block id="gallery" name="Photo Gallery" h={20}>
          {photos.loading && !photos.data ? (
            <LoadingSkeleton />
          ) : shown.length === 0 ? (
            <section className="panel">
              <EmptyState icon={Image}
                title={<T id="photos.gallery.no-photos">No photos yet</T>}
              />
            </section>
          ) : (
            <PhotoGrid gallery={gallery} />
          )}
          <LoadMore list={photos} />
        </Block>
      </PageGrid>
      <PhotoLightbox gallery={gallery} />
      <DeletePhotos gallery={gallery} />
      {uploadOpen && <PhotoUpload onClose={() => setUploadOpen(false)} onSaved={gallery.reload} />}
    </>
  );
}

// + Upload photos: several files at once, Type preset to Photo, each with a
// label and a date.
function PhotoUpload({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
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
        await uploadPhoto(file, { area: "kitchen", label: label.trim(), date });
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
      title={<T id="photos.upload.title">Upload Photos</T>}
      description={<T id="photos.upload.description">JPEG, PNG, WebP or HEIC, up to 25 MB each.</T>}
      footer={<>
        <Button variant="outline" onClick={onClose}><T id="photos.upload.cancel">Cancel</T></Button>
        <Button disabled={busy || !files.length} onClick={() => void save()}>
          <T id="photos.upload.upload">Upload</T>
        </Button>
      </>}
    >
      <ErrorText message={error} />
      <UploadDropZone label="Photos" multiple accept={IMAGE_TYPES.join(",")}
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
