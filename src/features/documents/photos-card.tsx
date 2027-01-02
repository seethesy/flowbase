import { useId, useRef, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { clsx } from "clsx";
import { ChevronDown, ChevronUp, Image as ImageIcon, Upload } from "lucide-react";
import { useWidth } from "../../components/reports/plot";
import { Button, ErrorText, FactDot, Section } from "../../components/shared";
import { useCardFold } from "../../components/shared/card-fold";
import { usePhone } from "../../components/shared/use-phone";
import { T } from "../../app/copy";
import { LayoutItem } from "../../app/live-edit/layout-row";
import { LoadMore } from "../../app/paging";
import { usePermissions } from "../../app/permissions";
import { useNavigate } from "../../app/use-navigate";
import { uploadPhoto } from "../../services/photos";
import { checkPhoto, IMAGE_TYPES } from "../../../shared/attachments";
import type { GalleryArea } from "../../../shared/photos";
import { UploadQueue, useFileDrop, useUploadQueue } from "../common/upload-queue";
import { DeletePhotos, MarkedUp, openLabel, PhotoGrid, usePhotoGallery, type PhotoGallery } from "./photo-gallery";
import { PhotoViewer } from "./photo-viewer";
import "./photos-card.css";

// The Photos card at the top of Inventory and of Bar Inventory, each with its own
// gallery. Closed it is one row, as tall with no photos or with none loaded yet
// as with many, so the table under it never moves: the newest photos that fit
// and how many more there are. Show All opens the whole gallery in place. Photos
// are added with Add Photos or by dropping them on the card.

type CardArea = Exclude<GalleryArea, "kitchen">;
// Where the card sits, which is also where a person's choice to leave it open
// is remembered.
const pages: Record<CardArea, string> = { inventory: "inventory.list", bar: "inventory.bar" };

export function PhotosCard({ area }: { area: CardArea }) {
  const gallery = usePhotoGallery(area);
  const { photos, shown, total, canWrite, error, selection } = gallery;
  const [open, setOpen] = useCardOpen(pages[area]);
  const [body, width] = useWidth();
  const bodyId = useId();
  const input = useRef<HTMLInputElement>(null);
  const uploads = useUploadQueue({
    check: checkPhoto,
    send: (file) => uploadPhoto(file, { area }),
    onAdded: gallery.reload,
  });
  const { dragging, drop } = useFileDrop(canWrite, uploads.add);
  const empty = photos.data !== undefined && !shown.length;

  return (
    <div className={clsx("photos-card", dragging && "is-dragging")} {...drop}>
      <Section collapsible={false} title={<T id="photos.card.title">Photos</T>}
        titleAside={photos.data && <span className="photos-card__count"><FactDot />{total}</span>}
        action={<>
          {canWrite && <LayoutItem id="photos-card.add" name="Add Photos">
            <Button variant="outline" onClick={() => input.current?.click()}><Upload size={14} aria-hidden /><T id="photos.card.add">Add Photos</T></Button>
          </LayoutItem>}
          {!empty && <LayoutItem id="photos-card.show" name="Show All">
            <Button variant="ghost" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
              {open ? <T id="photos.card.show-less">Show Less</T> : <T id="photos.card.show-all">Show All</T>}
              {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
            </Button>
          </LayoutItem>}
        </>}>
        <LayoutItem id="photos-card.photos" name="Photos">
          <ErrorText message={selection.picked.length ? "" : error} />
          <UploadQueue uploads={uploads} label="Photos Being Added" />
          <div ref={body} id={bodyId}>
            {open && shown.length ? <><PhotoGrid gallery={gallery} /><ErrorText message={photos.error} /><LoadMore list={photos} /></>
              : <Strip gallery={gallery} width={width} onMore={() => setOpen(true)}
                message={photos.error ? <ErrorText message={photos.error} />
                  : empty && <p className="muted">{canWrite
                    ? <T id="photos.card.empty">No photos yet. Add photos of shelves, storage and counts.</T>
                    : <T id="photos.card.none">No photos yet.</T>}</p>} />}
          </div>
        </LayoutItem>
      </Section>
      {canWrite && <input ref={input} type="file" hidden multiple accept={IMAGE_TYPES.join(",")} aria-label="Photos to Add"
        onChange={(event) => {
          uploads.add([...(event.target.files ?? [])]);
          event.target.value = "";
        }} />}
      <PhotoViewer gallery={gallery} />
      <DeletePhotos gallery={gallery} />
    </div>
  );
}

// A thumbnail's width on a wide screen and the gap beside it (photos-card.css).
// On a phone four places share the row, whatever its width.
const PLACE = 70;
const GAP = 8;
const PHONE_PLACES = 4;

// The closed card's row. Its places stand from the start, filled as the photos
// load; `message` takes the row when there is none to show.
function Strip({ gallery: { photos, shown, total, view }, width, message, onMore }: {
  gallery: PhotoGallery;
  width: number;
  message: ReactNode;
  onMore: () => void;
}) {
  const phone = usePhone();
  const places = phone ? PHONE_PLACES : Math.max(2, Math.floor((width + GAP) / (PLACE + GAP)));
  if (message) return <div className="photos-card__strip is-message">{message}</div>;
  if (!photos.data) return (
    <div className="photos-card__strip" aria-busy="true">
      {Array.from({ length: places }, (_, index) => <span key={index} className="photos-card__place" />)}
    </div>
  );
  const newest = shown.slice(0, total > places ? places - 1 : places);
  const more = total - newest.length;
  return (
    <ul className="photos-card__strip" aria-label="Newest Photos">
      {newest.map((photo) => (
        <li key={photo.id} className="photos-card__place">
          <button type="button" className="photos-card__open" aria-label={openLabel(photo)} title={photo.title} onClick={() => view.open(photo.id)}>
            {photo.urls ? <img src={photo.urls.thumb} alt="" /> : <ImageIcon size={20} aria-hidden />}
            {photo.markedUpAt && <MarkedUp />}
          </button>
        </li>
      ))}
      {more > 0 && (
        <li className="photos-card__place">
          <button type="button" className="photos-card__more" onClick={onMore}>
            <T id="photos.card.more" values={{ count: more }}>{"+{count} more"}</T>
          </button>
        </li>
      )}
    </ul>
  );
}

// Whether the card is open: as the person left it on this page, closed at first.
// An address that ends in #photos opens it without changing that, until they
// choose.
function useCardOpen(pageKey: string): [boolean, (open: boolean) => void] {
  const { actor } = usePermissions();
  const { hash, search, state } = useLocation();
  const navigate = useNavigate();
  const [folded, , setFolded] = useCardFold({ userId: actor?.userId ?? null, pageKey, cardKey: "photos", defaultOpen: false });
  const addressed = hash === "#photos";
  return [addressed || !folded, (open) => {
    setFolded(!open);
    if (addressed) navigate({ search, hash: "" }, { replace: true, state });
  }];
}
