import { lazy, Suspense, useEffect, useRef, useState } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Maximize, PenLine, Trash2, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button, ErrorText, FactDot } from "../../components/shared";
import { confirmDialog, Dialog, ignoreActionBar } from "../../components/shared/dialog";
import { UnsavedLeaveGuard } from "../../components/shared/record-edit";
import { MoreMenu } from "../../components/shared/record-header";
import { T } from "../../app/copy";
import { topDialog } from "../../app/shortcut-press";
import { useNavigate } from "../../app/use-navigate";
import { useResource } from "../../app/useResource";
import { photosApi } from "../../services/photos";
import type { Mark, PhotoMarkup } from "../../../shared/photo-markup";
import type { Photo } from "../../../shared/photos";
import { formatBusinessDate } from "../../../shared/time";
import { useStepKeys } from "../common/viewed-item";
import { PhotoDetails, type PhotoGallery } from "./photo-gallery";
import { labelTexts } from "./photo-labels";
import { MarkingTools, ShowOriginal, usePhotoMarking, type PhotoMarking } from "./photo-marking";
import { PhotoStage, usePhotoView, type PhotoView } from "./photo-stage";
import { drawingAt, drawingSize, percent, viewOfDrawing, type Size } from "./photo-zoom";
import "./photo-viewer.css";

// The large view of a gallery whose photos can be marked up (Inventory's and Bar
// Inventory's): one photo over the whole window, with zoom, and its markup drawn
// over it. Marking up happens in the same window.

const PhotoDrawing = lazy(() => import("./photo-drawing"));

export function PhotoViewer({ gallery }: { gallery: PhotoGallery }) {
  const { current, close } = gallery.view;
  // The thumbnail that opened it gets the keyboard back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (Boolean(current) !== wasOpen) {
    setWasOpen(Boolean(current));
    if (current) opener.current = document.activeElement as HTMLElement | null;
  }
  return (
    <RadixDialog.Root open={Boolean(current)} onOpenChange={(open) => !open && close()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="dialog-overlay" />
        {current && <ViewerWindow photo={current} gallery={gallery} onClosed={() => {
          if (opener.current?.isConnected) opener.current.focus();
        }} />}
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

function ViewerWindow({ photo, gallery, onClosed }: { photo: Photo; gallery: PhotoGallery; onClosed: () => void }) {
  const { view, photos, error } = gallery;
  const content = useRef<HTMLDivElement>(null);
  const zoom = usePhotoView(photo);
  const layer = useMarkup(photo);
  const [original, setOriginal] = useState(false);
  const [details, setDetails] = useState(false);
  const marking = usePhotoMarking({
    photo,
    onSaved: (saved, marks) => {
      layer.saved(saved, marks);
      view.keep(saved);
      photos.saved(saved);
      setOriginal(false);
    },
    onLoaded: gallery.reload,
  });
  const { start } = marking;
  // Another photo shows its markup again.
  const [shownId, setShownId] = useState(photo.id);
  if (shownId !== photo.id) {
    setShownId(photo.id);
    setOriginal(false);
  }
  const image = useMarkupImage(layer.markup?.marks, zoom.loaded ? zoom.size : undefined);
  // A dialog over the viewer (a question, the details) has the keys to itself.
  const onTop = () => topDialog() === content.current;
  useStepKeys(!start, (by) => onTop() && view.step(by));
  useZoomKeys(zoom, { onTop, arrows: !start });

  return (
    <RadixDialog.Content ref={content} className="photo-viewer" aria-describedby={undefined} data-marking={start ? "" : undefined}
      onKeyDown={(event) => {
        if (!start || event.target instanceof HTMLTextAreaElement || event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey) || event.shiftKey) return;
        event.preventDefault();
        marking.undo();
      }}
      onEscapeKeyDown={(event) => {
        if (!start) return;
        event.preventDefault();
        // In a label being typed, Escape finishes the label.
        if (!(event.target instanceof HTMLTextAreaElement)) void marking.cancel();
      }}
      onInteractOutside={(event) => (start ? event.preventDefault() : ignoreActionBar(event))}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        onClosed();
      }}>
      <ViewerHead photo={photo} marking={marking} />
      <PhotoStage photo={photo} zoom={zoom}
        markup={(!start || marking.loading) && image.src && <img className="photo-viewer__markup" src={image.src} hidden={start ? marking.original : original} draggable={false}
          alt={["Markup", labelTexts(layer.markup?.marks ?? []).join(", ")].filter(Boolean).join(": ")} />}>
        {start && zoom.size && zoom.room && (
          <div className={clsx("photo-viewer__drawing", marking.original && "is-hidden", marking.busy && "is-busy")}>
            {/* Until the tools are in, the photo shows its saved markup as a picture and the toolbar waits. */}
            <Suspense fallback={null}>
              <PhotoDrawing key={start.round} ref={marking.drawing} marks={start.marks} tool={marking.tool} ink={marking.ink} onChange={marking.setChanged}
                at={drawingAt(zoom.view, zoom.size, zoom.room)}
                onMove={(to) => drawingAt(zoom.look((_, size, room) => viewOfDrawing(to, size, room)), zoom.size!, zoom.room!)} />
            </Suspense>
          </div>
        )}
      </PhotoStage>
      {!start && photo.markedUpAt && (
        <div className="photo-viewer__note">
          <span><T id="photos.viewer.marked-up">Marked Up</T></span>
          <ShowOriginal on={original} onChange={setOriginal} />
        </div>
      )}
      <div className="photo-viewer__message">
        {marking.error && <ErrorText message={marking.error.message} />}
        {marking.error?.stale && (
          <Button variant="outline" disabled={marking.busy} onClick={() => void marking.loadCurrent()}><T id="photos.marking.load-current">Load Current Markup</T></Button>
        )}
        <ErrorText message={error || photos.error || layer.error || image.error} />
      </div>
      {start ? <MarkingTools marking={marking} /> : (
        <ViewerBar photo={photo} gallery={gallery} zoom={zoom} markup={image.src} onDetails={() => setDetails(true)}
          onMarkUp={zoom.loaded && layer.markup ? () => {
            view.keep(photo);
            marking.begin(layer.markup!);
          } : null} />
      )}
      {start && <UnsavedLeaveGuard dirty={marking.changed} message={<T id="photos.marking.leave">Leave without saving this markup?</T>} />}
      <Dialog open={details} onClose={() => setDetails(false)} title={<T id="photos.viewer.details-title">Edit Details</T>}>
        <PhotoDetails photo={photo} onSaved={(saved) => {
          view.keep(saved);
          photos.saved(saved);
          setDetails(false);
        }} />
      </Dialog>
    </RadixDialog.Content>
  );
}

function ViewerHead({ photo, marking }: { photo: Photo; marking: PhotoMarking }) {
  return (
    <>
      <div className="photo-viewer__head">
        <RadixDialog.Title className="photo-viewer__title">
          {marking.start ? <><T id="photos.marking.title">Marking Up</T><FactDot />{photo.title}</> : photo.title}
        </RadixDialog.Title>
        {!marking.start && (
          <span className="photo-viewer__facts"><FactDot />{formatBusinessDate(photo.date)}{photo.uploaderName && <><FactDot />{photo.uploaderName}</>}</span>
        )}
      </div>
      <div className="photo-viewer__end">
        {marking.start ? <>
          <Button variant="ghost" disabled={marking.busy} onClick={() => void marking.cancel()}><T id="photos.marking.cancel">Cancel</T></Button>
          <Button shortcut="save" disabled={!marking.ready} onClick={marking.save}>
            {marking.busy ? <T id="photos.marking.saving">Saving…</T> : <T id="photos.marking.save">Save Markup</T>}
          </Button>
        </> : (
          <RadixDialog.Close asChild><Button variant="ghost" aria-label="Close" title="Close"><X size={18} aria-hidden /></Button></RadixDialog.Close>
        )}
      </div>
    </>
  );
}

function ViewerBar({ photo, gallery, zoom, markup, onMarkUp, onDetails }: {
  photo: Photo;
  gallery: PhotoGallery;
  zoom: PhotoView;
  markup: string | null;
  // Null until the photo and its markup are in.
  onMarkUp: (() => void) | null;
  onDetails: () => void;
}) {
  const { view, total, canWrite, busy } = gallery;
  const navigate = useNavigate();
  const remove = async () => {
    const sure = await confirmDialog({
      title: <T id="photos.viewer.remove-title">Remove this photo?</T>,
      body: <T id="photos.viewer.remove-body">The photo is removed from this gallery and from Documents.</T>,
      confirmLabel: <T id="photos.viewer.remove">Remove</T>,
      tone: "danger",
    });
    if (sure) await gallery.remove([photo.id]);
  };
  return (
    <div className="photo-viewer__bar" role="group" aria-label="Photo Tools">
      <div className="photo-viewer__group">
        <Button variant="ghost" aria-label="Previous Photo" title="Previous Photo" disabled={view.first} onClick={() => view.step(-1)}><ChevronLeft size={18} aria-hidden /></Button>
        <span className="photo-viewer__count" role="status"><T id="photos.viewer.place" values={{ place: view.index + 1, count: total }}>{"{place} of {count}"}</T></span>
        <Button variant="ghost" aria-label="Next Photo" title="Next Photo" onClick={() => view.step(1)}><ChevronRight size={18} aria-hidden /></Button>
      </div>
      <div className="photo-viewer__group">
        <Button variant="ghost" aria-label="Zoom Out" title="Zoom Out" disabled={!zoom.zoomed} onClick={() => zoom.step(-1)}><ZoomOut size={18} aria-hidden /></Button>
        <span className="photo-viewer__zoom" role="status" aria-label="Zoom Level">{percent(zoom.view.zoom)}</span>
        <Button variant="ghost" aria-label="Zoom in" title="Zoom in" disabled={zoom.largest} onClick={() => zoom.step(1)}><ZoomIn size={18} aria-hidden /></Button>
        <Button variant="ghost" disabled={!zoom.zoomed} onClick={zoom.fit}><Maximize size={16} aria-hidden /><T id="photos.viewer.fit">Fit</T></Button>
      </div>
      <div className="photo-viewer__group">
        {canWrite && <Button variant="ghost" disabled={!onMarkUp} onClick={() => onMarkUp?.()}><PenLine size={16} aria-hidden /><T id="photos.viewer.mark-up">Mark Up</T></Button>}
        {canWrite && <Button variant="destructive-ghost" disabled={busy} onClick={() => void remove()}><Trash2 size={16} aria-hidden /><T id="photos.viewer.remove">Remove</T></Button>}
        <MoreMenu items={[
          { id: "documents", kind: "navigate", text: "Open in Documents", label: <T id="photos.viewer.open-in-documents">Open in Documents</T>,
            onSelect: () => navigate(`/documents?document=${photo.id}`) },
          { id: "download", text: "Download", disabled: busy || !photo.urls, label: <T id="photos.viewer.download">Download</T>, onSelect: () => gallery.downloadOne(photo) },
          photo.markedUpAt && { id: "download-markup", text: "Download With Markup", disabled: busy || !photo.urls || !markup,
            label: <T id="photos.viewer.download-markup">Download With Markup</T>, onSelect: () => gallery.downloadOne(photo, markup ?? undefined) },
          canWrite && { id: "details", text: "Edit Details", label: <T id="photos.viewer.edit-details">Edit Details</T>, onSelect: onDetails },
        ]} />
      </div>
    </div>
  );
}

// The saved markup of a photo, loaded while the photo is open. What was just saved
// here shows without asking for it again.
const NONE: PhotoMarkup = { marks: [], updatedAt: null };
function useMarkup(photo: Photo) {
  const { id, markedUpAt } = photo;
  const [own, setOwn] = useState<{ id: string; markup: PhotoMarkup } | null>(null);
  const mine = own?.id === id && own.markup.updatedAt === markedUpAt ? own.markup : null;
  const stored = useResource(["photo-markup", id, markedUpAt], () => photosApi.markup(id), { enabled: Boolean(markedUpAt) && !mine });
  return {
    markup: markedUpAt ? mine ?? stored.data ?? null : NONE,
    error: markedUpAt && !mine ? stored.error : "",
    saved: (photoNow: Photo, marks: Mark[]) => setOwn({ id: photoNow.id, markup: { marks, updatedAt: photoNow.markedUpAt } }),
  };
}

// The markup as an image over the photo, once the drawing library is in.
function useMarkupImage(marks: readonly Mark[] | undefined, size: Size | undefined) {
  const [drawn, setDrawn] = useState<{ marks: readonly Mark[]; src: string | null; error: string } | null>(null);
  const { width, height } = size ?? {};
  useEffect(() => {
    if (!marks?.length || !width || !height) return;
    let live = true;
    const pixels = { width, height };
    import("./photo-drawing-svg").then(({ markupImage }) => markupImage(marks, drawingSize(pixels), pixels)).then(
      (src) => live && setDrawn({ marks, src, error: "" }),
      () => live && setDrawn({ marks, src: null, error: "The markup of this photo couldn't be drawn. Close the photo and open it again." }),
    );
    return () => { live = false; };
  }, [marks, width, height]);
  const now = drawn && drawn.marks === marks ? drawn : null;
  return { src: now?.src ?? null, error: now?.error ?? "" };
}

// Zoom with + and -, fit with 0, move with Shift and an arrow. On the window, ahead
// of what has the keyboard, for the reason useStepKeys gives.
function useZoomKeys(zoom: PhotoView, { onTop, arrows }: { onTop: () => boolean; arrows: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("input, textarea, [role='combobox'], [role='listbox']")) return;
      if (!onTop() || (!arrows && event.key.startsWith("Arrow")) || !zoom.press(event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
}
